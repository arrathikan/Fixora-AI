"""OpenRouter's alpha OpenAI-compatible realtime transport for Gemini Live Duplex."""

import asyncio
import base64
import binascii
import json
import logging
import unicodedata
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from time import monotonic
from urllib.parse import urlencode

from websockets.asyncio.client import connect
from websockets.exceptions import InvalidStatus, WebSocketException

from app.core.config import Settings
from app.live.protocol import AI_AUDIO_OUTPUT, AUDIO_INPUT, MediaPacket
from app.live.safety import approved, instructions, normalize

ENDPOINT = "wss://openrouter.ai/api/alpha/realtime"
MAX_TURN_BYTES = 8 * 24_000 * 2
MAX_TRANSCRIPT = 1000
OUTPUT_CHUNK_BYTES = 4800
MAX_PROVIDER_FRAME = 1024 * 1024
# The websocket library can log handshake headers and message bodies at DEBUG.
PRIVATE_LOGGER = logging.Logger("fixora.provider.private", level=logging.CRITICAL + 1)


class ProviderFailure(Exception):
    def __init__(self, code: str) -> None:
        self.code = code


def error_code(error: object) -> str:
    code = error.get("code") if isinstance(error, dict) else None
    if code in ("budget_exhausted", "rate_limited", "session_limit_reached", "reservation_expired"):
        return "provider_quota"
    if code in ("access_revoked", "authorization_unavailable"):
        return "provider_authentication"
    if code in ("model_not_found", "unsupported_model", "model_unavailable"):
        return "unsupported_model"
    if code in ("max_session_duration", "idle_timeout"):
        return "provider_timeout"
    return "provider_error"


def valid_id(value: object) -> bool:
    return isinstance(value, str) and 1 <= len(value) <= 256


@dataclass
class Turn:
    response_id: str
    started: float = field(default_factory=monotonic)
    identity: tuple[str, int, int] | None = None
    audio: bytearray = field(default_factory=bytearray)
    transcript: str | None = None
    audio_done: bool = False
    invalid: bool = False

    def identify(self, event: dict) -> bool:
        identity = (event.get("item_id"), event.get("output_index"), event.get("content_index"))
        if (
            not valid_id(identity[0])
            or type(identity[1]) is not int
            or not 0 <= identity[1] <= 32
            or type(identity[2]) is not int
            or not 0 <= identity[2] <= 32
        ):
            self.invalid = True
            return False
        if self.identity is None:
            self.identity = identity
        if self.identity != identity:
            self.invalid = True
        return not self.invalid


class OpenRouterLive:
    """Own one provider socket, one checked response, and at most one playback task."""

    def __init__(
        self,
        settings: Settings,
        context: dict,
        control: Callable[[dict], Awaitable[None]],
        audio: Callable[[bytes, int], Awaitable[None]],
        usage: Callable[[tuple[int, int, int]], Awaitable[None]],
        initial_usage: tuple[int, int, int],
        connector=connect,
    ):
        self.settings = settings
        self.context = context
        self.control = control
        self.audio = audio
        self.usage = usage
        self.totals = list(initial_usage)
        self.connector = connector
        self.socket = None
        self.reader: asyncio.Task | None = None
        self.playback: asyncio.Task | None = None
        self.turn: Turn | None = None
        self.ready = False
        self.closed = False
        self.input_item = None
        self.input_text = ""
        self.input_finished = False
        self.input_ids: set[str] = set()
        self.response_ids: set[str] = set()
        self.send_lock = asyncio.Lock()

    async def start(self) -> None:
        key = self.settings.openrouter_api_key
        if not key or not key.get_secret_value().strip():
            raise ProviderFailure("missing_api_key")
        timeout = self.settings.gemini_live_connect_timeout_seconds
        try:
            async with asyncio.timeout(timeout):
                self.socket = await self.connector(
                    ENDPOINT + "?" + urlencode({"model": self.settings.gemini_live_model}),
                    additional_headers={"Authorization": "Bearer " + key.get_secret_value()},
                    open_timeout=timeout,
                    close_timeout=2,
                    max_size=MAX_PROVIDER_FRAME,
                    max_queue=4,
                    proxy=None,
                    logger=PRIVATE_LOGGER,
                )
                audio_config = {"input": {"format": {"type": "audio/pcm", "rate": 16000}}}
                if self.settings.gemini_live_voice is not None:
                    audio_config["output"] = {"voice": self.settings.gemini_live_voice}
                await self.send(
                    {
                        "type": "session.update",
                        "session": {
                            "type": "realtime",
                            "instructions": instructions(self.context),
                            "output_modalities": ["audio"],
                            "audio": audio_config,
                            "reasoning": {"effort": "low"},
                            "tool_choice": "none",
                        },
                    }
                )
                while True:
                    event = await self.receive()
                    if event.get("type") == "session.updated":
                        return
                    if event.get("type") == "error":
                        raise ProviderFailure(error_code(event.get("error") or {}))
        except InvalidStatus as exc:
            code = exc.response.status_code
            if code in (401, 403):
                raise ProviderFailure("provider_authentication") from None
            if code in (402, 429):
                raise ProviderFailure("provider_quota") from None
            if code == 404:
                raise ProviderFailure("unsupported_model") from None
            raise ProviderFailure("provider_unavailable") from None
        except TimeoutError:
            raise ProviderFailure("provider_timeout") from None
        except (WebSocketException, OSError, ValueError, TypeError):
            raise ProviderFailure("provider_unavailable") from None

    async def activate(self) -> None:
        # Called only after the gateway has delivered ai_ready.
        self.ready = True
        self.reader = asyncio.create_task(self.read())

    async def send(self, event: dict) -> None:
        async with self.send_lock, asyncio.timeout(3):
            socket = self.socket
            if socket is None:
                raise ProviderFailure("provider_disconnected")
            await socket.send(json.dumps(event, ensure_ascii=False))

    async def receive(self) -> dict:
        socket = self.socket
        if socket is None:
            raise ProviderFailure("provider_disconnected")
        raw = await socket.recv()
        if not isinstance(raw, str) or len(raw) > MAX_PROVIDER_FRAME:
            raise ProviderFailure("provider_protocol")
        try:
            event = json.loads(raw)
        except (ValueError, RecursionError):
            raise ProviderFailure("provider_protocol") from None
        if not isinstance(event, dict):
            raise ProviderFailure("provider_protocol")
        return event

    async def consume(self, packet: MediaPacket) -> bool:
        if not self.ready:
            return False
        payload = base64.b64encode(packet.payload).decode("ascii")
        try:
            if packet.kind == AUDIO_INPUT:
                await self.send({"type": "input_audio_buffer.append", "audio": payload})
            else:
                await self.send({"type": "input_video_buffer.append", "video": payload})
        except (TimeoutError, WebSocketException, OSError, ProviderFailure):
            await self.fail("provider_disconnected")
            return False
        return self.ready

    async def stop_playback(self) -> bool:
        task, self.playback = self.playback, None
        if task is None or task is asyncio.current_task():
            return False
        active = not task.done()
        if active:
            task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        return active

    async def interrupt(self) -> None:
        had_turn = self.turn is not None
        self.turn = None
        if await self.stop_playback() or had_turn:
            await self.control({"type": "ai_interrupted"})

    async def close(self) -> None:
        self.closed = True
        self.ready = False
        reader, self.reader = self.reader, None
        if reader is not None and reader is not asyncio.current_task():
            reader.cancel()
            await asyncio.gather(reader, return_exceptions=True)
        self.turn = None
        await self.stop_playback()
        socket, self.socket = self.socket, None
        if socket is not None:
            try:
                async with asyncio.timeout(3):
                    await socket.close()
            except (TimeoutError, WebSocketException, OSError):
                pass

    async def fail(self, code: str) -> None:
        if self.closed:
            return
        await self.close()
        await self.control({"type": "provider_error", "code": code})
        await self.control({"type": "ai_session_ended", "reason": code})

    async def read(self) -> None:
        try:
            while self.ready:
                timeout = None
                if self.turn is not None:
                    timeout = max(
                        0,
                        self.settings.gemini_live_response_timeout_seconds
                        - (monotonic() - self.turn.started),
                    )
                try:
                    async with asyncio.timeout(timeout):
                        event = await self.receive()
                except TimeoutError:
                    raise ProviderFailure("provider_timeout") from None
                await self.handle(event)
        except asyncio.CancelledError:
            raise
        except ProviderFailure as exc:
            await self.fail(exc.code)
        except (WebSocketException, OSError, TimeoutError):
            await self.fail("provider_disconnected")
        except Exception:
            # Never surface raw errors, session IDs, or upstream payloads.
            await self.fail("provider_error")

    async def input_transcription(self, event: dict, *, final: bool) -> None:
        item = event.get("item_id")
        if not isinstance(item, str) or not 1 <= len(item) <= 256:
            return
        if item != self.input_item:
            if item in self.input_ids or len(self.input_ids) >= 512:
                return
            # Do not join new utterances into an incomplete earlier transcript.
            if self.input_text and not self.input_finished:
                await self.control({"type": "input_transcription", "text": "", "final": True})
            self.input_ids.add(item)
            self.input_item = item
            self.input_text = ""
            self.input_finished = False
        if self.input_finished:
            return
        if final:
            text = event.get("transcript")
            if not isinstance(text, str) or not text.startswith(self.input_text):
                return
            text = text[len(self.input_text) :]
        else:
            text = event.get("delta")
        if (
            not isinstance(text, str)
            or len(self.input_text) + len(text) > MAX_TRANSCRIPT
            or any(unicodedata.category(char) in {"Cc", "Cs"} for char in text)
        ):
            return
        self.input_text += text
        self.input_finished = final
        await self.control({"type": "input_transcription", "text": text, "final": final})

    async def handle(self, event: dict) -> None:
        name = event.get("type")
        if name == "error":
            raise ProviderFailure(error_code(event.get("error") or {}))
        if name == "input_audio_buffer.speech_started":
            await self.interrupt()
            await self.control({"type": "ai_status", "state": "listening"})
        elif name == "input_audio_buffer.speech_stopped":
            await self.control({"type": "ai_status", "state": "processing"})
        elif name == "conversation.item.input_audio_transcription.delta":
            await self.input_transcription(event, final=False)
        elif name == "conversation.item.input_audio_transcription.completed":
            await self.input_transcription(event, final=True)
        elif name == "response.created":
            await self.interrupt()
            response = event.get("response")
            if isinstance(response, dict) and valid_id(response.get("id")):
                self.turn = Turn(response["id"])
                await self.control({"type": "ai_status", "state": "processing"})
        elif name == "response.done":
            await self.finish(event)
        elif name in {
            "response.output_audio.delta",
            "response.output_audio.done",
            "response.output_audio_transcript.done",
            "response.output_audio_transcript.delta",
        }:
            self.collect(event)
        elif name == "response.function_call_arguments.done":
            if self.turn is not None:
                self.turn.invalid = True

    def collect(self, event: dict) -> None:
        turn = self.turn
        if turn is None or event.get("response_id") != turn.response_id:
            return
        if not turn.identify(event):
            return
        name = event["type"]
        if name == "response.output_audio.delta":
            if turn.audio_done:
                turn.invalid = True
                return
            try:
                raw = base64.b64decode(event.get("delta", ""), validate=True)
            except (binascii.Error, ValueError, TypeError):
                turn.invalid = True
                return
            if not raw or len(raw) % 2 or len(turn.audio) + len(raw) > MAX_TURN_BYTES:
                turn.invalid = True
                turn.audio.clear()
                return
            turn.audio.extend(raw)
        elif name == "response.output_audio.done":
            turn.audio_done = True
        elif name == "response.output_audio_transcript.done":
            value = event.get("transcript")
            if (
                turn.transcript is not None
                or not isinstance(value, str)
                or len(value) > MAX_TRANSCRIPT
            ):
                turn.invalid = True
                return
            turn.transcript = value

    async def finish(self, event: dict) -> None:
        response = event.get("response")
        if not isinstance(response, dict):
            return
        response_id = response.get("id")
        if not valid_id(response_id) or response_id in self.response_ids:
            return
        if len(self.response_ids) >= 512:
            raise ProviderFailure("provider_quota")
        self.response_ids.add(response_id)
        # Interrupted responses may still have chargeable usage.
        await self.report_usage(response.get("usage"))
        turn = self.turn
        if turn is None or response_id != turn.response_id:
            return
        self.turn = None
        if not self.ready:
            return
        if response.get("status") != "completed":
            await self.control({"type": "ai_interrupted"})
            return
        if (
            turn.invalid
            or not turn.audio_done
            or turn.transcript is None
            or not turn.audio
            or not approved(turn.transcript, self.context.get("language"))
        ):
            await self.control({"type": "provider_error", "code": "safety_blocked"})
            await self.control({"type": "turn_completed"})
            await self.control({"type": "ai_status", "state": "listening"})
            return
        await self.stop_playback()
        self.playback = asyncio.create_task(self.play(turn))

    async def report_usage(self, usage: dict | None) -> None:
        if not isinstance(usage, dict):
            return
        values = tuple(usage.get(key) for key in ("input_tokens", "output_tokens", "total_tokens"))
        if any(type(value) is not int or not 0 <= value <= 10_000_000 for value in values):
            raise ProviderFailure("provider_protocol")
        counts = (values[0], values[1], max(values[2], sum(values[:2])))
        await self.usage(counts)
        self.totals = [old + new for old, new in zip(self.totals, counts, strict=True)]
        await self.control(
            {
                "type": "usage_update",
                "input_tokens": self.totals[0],
                "output_tokens": self.totals[1],
                "total_tokens": self.totals[2],
            }
        )
        if self.totals[2] >= self.settings.gemini_live_max_total_tokens:
            raise ProviderFailure("provider_quota")

    async def play(self, turn: Turn) -> None:
        try:
            await self.control({"type": "ai_status", "state": "speaking"})
            await self.control(
                {"type": "output_transcription", "text": normalize(turn.transcript), "final": True}
            )
            for offset in range(0, len(turn.audio), OUTPUT_CHUNK_BYTES):
                chunk = bytes(turn.audio[offset : offset + OUTPUT_CHUNK_BYTES])
                # The transport requires at least 20ms. Pad only the final short frame.
                chunk += bytes(max(0, 960 - len(chunk)))
                if not self.ready:
                    return
                await self.audio(chunk, AI_AUDIO_OUTPUT)
                await asyncio.sleep(len(chunk) / 48_000)
            await self.control({"type": "turn_completed"})
            await self.control({"type": "ai_status", "state": "listening"})
        except asyncio.CancelledError:
            raise
        except Exception:
            # The gateway detects this failed playback and promptly closes the provider.
            self.ready = False
