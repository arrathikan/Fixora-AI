"""An authenticated, bounded, binary WebSocket media transport."""

import asyncio
from collections import deque
from contextlib import suppress
from dataclasses import dataclass, field
from datetime import UTC, datetime
from time import monotonic, time
from uuid import UUID, uuid4

from fastapi import HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import Settings
from app.core.logging import logger
from app.db.session import Database
from app.knowledge.live import ConversationEvidence
from app.live.adapter import (
    DevelopmentMediaAdapter,
    LiveAIProvider,
    MediaAdapter,
    TransportOnlyAdapter,
)
from app.live.openrouter import OpenRouterLive, ProviderFailure
from app.live.protocol import (
    AUDIO_INPUT,
    MAX_CAPTURE_AGE_MS,
    MediaBudget,
    MediaPacket,
    ProtocolError,
    control,
    encode_audio_output,
    parse_packet,
)
from app.live.runtime import ConnectionState, LiveRuntime
from app.live.tickets import TicketGrant
from app.models.live import TERMINAL_STATUSES
from app.schemas.live import SessionInfo
from app.services.live import (
    claim_connection,
    open_ai_context,
    record_ai_usage,
    release_connection,
    socket_state,
)

AUTH_TIMEOUT = 5
SEND_TIMEOUT = 3
STATE_CHECK_INTERVAL = 1
MAX_AUDIO_QUEUE = 8
MAX_PROTOCOL_ERRORS = 5
MAX_FRAME_AGE_MS = 3000
IMAGE_BURST_FRAMES = 1.1


class CloseSocket(Exception):
    def __init__(self, code: int) -> None:
        self.code = code


@dataclass
class QueuedPacket:
    packet: MediaPacket
    discontinuity: bool = False
    received_at: float = field(default_factory=monotonic)


class MediaBuffer:
    """A short audio FIFO and a latest-frame mailbox. Never queue a second image."""

    def __init__(self) -> None:
        self.audio: deque[QueuedPacket] = deque()
        self.image: QueuedPacket | None = None
        self.ready = asyncio.Event()

    def put(self, item: QueuedPacket) -> QueuedPacket | None:
        dropped = None
        if item.packet.kind == AUDIO_INPUT:
            if len(self.audio) == MAX_AUDIO_QUEUE:
                return item
            self.audio.append(item)
        else:
            dropped, self.image = self.image, item
        self.ready.set()
        return dropped

    async def get(self) -> QueuedPacket:
        while not self.audio and self.image is None:
            self.ready.clear()
            await self.ready.wait()
        if self.audio:
            return self.audio.popleft()
        item, self.image = self.image, None
        assert item is not None
        return item

    def clear(self) -> list[QueuedPacket]:
        items = list(self.audio)
        self.audio.clear()
        if self.image is not None:
            items.append(self.image)
            self.image = None
        return items

    def size(self) -> int:
        return len(self.audio) + (self.image is not None)


def origin_allowed(socket: WebSocket, grant: TicketGrant, settings: Settings) -> bool:
    origins = socket.headers.getlist("origin")
    if len(origins) > 1:
        return False
    origin = origins[0] if origins else None
    if grant.platform == "web":
        return origin in settings.cors_origins
    endpoint_origin = f"{'https' if socket.url.scheme == 'wss' else 'http'}://{socket.url.netloc}"
    return origin is None or origin == endpoint_origin


class LiveSocket:
    def __init__(
        self,
        socket: WebSocket,
        database: Database,
        grant: TicketGrant,
        connection_id: UUID,
        info: SessionInfo,
        state: ConnectionState,
        settings: Settings,
        reconnecting: bool,
        runtime: LiveRuntime,
    ) -> None:
        self.socket = socket
        self.database = database
        self.grant = grant
        self.connection_id = connection_id
        self.info = info
        self.state = state
        self.settings = settings
        self.reconnecting = reconnecting
        self.runtime = runtime
        self.provider: LiveAIProvider | None = None
        self.evidence = ConversationEvidence(self)
        self.provider_start: asyncio.Task | None = None
        self.provider_attempted = False
        self.provider_slot = False
        self.provider_context_reset = reconnecting
        self.camera = False
        self.microphone = False
        self.buffer = MediaBuffer()
        self.adapter: MediaAdapter = (
            DevelopmentMediaAdapter() if settings.env != "production" else TransportOnlyAdapter()
        )
        self.send_lock = asyncio.Lock()
        self.audio_budget = MediaBudget(9600, 32000)
        # Allow 100 ms of scheduling/network jitter while preserving the
        # sustained one-frame-per-second rate and a single whole-frame burst.
        self.image_budget = MediaBudget(IMAGE_BURST_FRAMES, 1)
        self.message_budget = MediaBudget(120, 80)
        self.last_sequences: dict[int, int] = {}
        self.audio_gap = False
        self.next_check = monotonic()
        self.started = monotonic()
        self.last_heartbeat = self.started
        self.last_fixture = -100.0
        self.output_sequence = 0
        self.protocol_errors = 0
        self.audio_chunks = 0
        self.image_frames = 0
        self.received_bytes = 0
        self.dropped_audio = 0
        self.dropped_frames = 0
        self.queue_peak = 0
        self.latency_samples = 0
        self.latency_sum_ms = 0.0

    async def send(self, message: dict, *, active_only: bool = False) -> bool:
        async with self.send_lock:
            if active_only and not self.authorized_active():
                return False
            async with asyncio.timeout(SEND_TIMEOUT):
                await self.socket.send_json({"v": 1, **message})
            return True

    async def status(self, event: str) -> None:
        await self.send(
            {"type": event, "session_id": str(self.grant.session_id), "status": self.state.status}
        )

    async def error(self, code: str) -> None:
        self.protocol_errors += 1
        await self.send({"type": "error", "code": code})
        if self.protocol_errors >= MAX_PROTOCOL_ERRORS:
            raise CloseSocket(1008)

    async def ack(self, item: QueuedPacket, *, dropped: bool) -> None:
        if dropped:
            if item.packet.kind == AUDIO_INPUT:
                self.dropped_audio += 1
                self.audio_gap = True
            else:
                self.dropped_frames += 1
        await self.send(
            {
                "type": "media_acknowledgement",
                "media": item.packet.media,
                "sequence": item.packet.sequence,
                "dropped": dropped,
                "discontinuity": item.packet.kind == AUDIO_INPUT
                and (dropped or item.discontinuity),
            }
        )

    def enabled(self, packet: MediaPacket) -> bool:
        return self.authorized_active() and (
            self.microphone if packet.kind == AUDIO_INPUT else self.camera
        )

    async def discard(self) -> None:
        for item in self.buffer.clear():
            await self.ack(item, dropped=True)
        await self.adapter.cancel()

    def authorized_active(self) -> bool:
        return (
            self.state.status == "active"
            and not self.state.pause_pending
            and datetime.now(UTC) < self.grant.authorization_expires_at
        )

    def estimate(self, totals: list[int]) -> float:
        seconds = max(0, (datetime.now(UTC) - self.info.started_at).total_seconds())
        extra = max(0, totals[2] - totals[0] - totals[1])
        input_rate = self.settings.gemini_live_text_input_usd_per_million
        output_rate = self.settings.gemini_live_text_output_usd_per_million
        return (
            seconds / 60 * self.settings.gemini_live_video_usd_per_minute
            + (
                totals[0] * input_rate
                + totals[1] * output_rate
                + extra * max(input_rate, output_rate)
            )
            / 1_000_000
        )

    def start_provider(self) -> None:
        if not self.info.ai_consent or self.provider_attempted or not self.authorized_active():
            return
        self.provider_attempted = True
        self.provider_start = asyncio.create_task(self.connect_provider())

    def release_provider_slot(self) -> None:
        if self.provider_slot:
            self.provider_slot = False
            self.runtime.release_ai()

    async def provider_control(self, message: dict) -> None:
        if message.get("type") == "ai_session_ended":
            await self.evidence.close()
            self.release_provider_slot()
        if (
            self.settings.knowledge_live_enabled
            and self.info.ai_consent
            and self.authorized_active()
        ):
            if (
                message.get("type") == "input_transcription"
                and message.get("final")
                and self.provider
                and getattr(self.provider, "input_finished", False)
            ):
                self.evidence.submit(getattr(self.provider, "input_text", ""))
            elif message.get("type") == "ai_interrupted":
                self.evidence.cancel()
        if self.authorized_active():
            if message.get("type") == "usage_update":
                estimate = self.estimate(
                    [message[key] for key in ("input_tokens", "output_tokens", "total_tokens")]
                )
                message = {**message, "estimated_cost_usd": round(estimate, 6)}
                await self.send(message, active_only=True)
                if estimate >= self.settings.gemini_live_max_estimated_session_usd:
                    raise ProviderFailure("spending_limit")
                return
            await self.send(message, active_only=True)

    async def send_audio(self, pcm: bytes, kind: int) -> None:
        async with self.send_lock:
            if not self.authorized_active():
                return
            payload = encode_audio_output(self.output_sequence, pcm, kind)
            self.output_sequence = (self.output_sequence + 1) & 0xFFFFFFFF
            await asyncio.wait_for(self.socket.send_bytes(payload), SEND_TIMEOUT)

    async def report_provider_usage(self, counts: tuple[int, int, int]) -> None:
        await record_ai_usage(self.database, self.grant, self.connection_id, counts)

    async def connect_provider(self) -> None:
        reason = None
        try:
            if not self.settings.gemini_live_enabled:
                raise ProviderFailure("provider_disabled")
            key = self.settings.openrouter_api_key
            if not key or not key.get_secret_value().strip():
                raise ProviderFailure("missing_api_key")
            if not self.runtime.acquire_ai():
                raise ProviderFailure("capacity_exceeded")
            self.provider_slot = True
            context, counts = await open_ai_context(
                self.database, self.grant, self.connection_id, self.settings
            )
            if self.estimate(list(counts)) >= self.settings.gemini_live_max_estimated_session_usd:
                raise ProviderFailure("spending_limit")
            self.provider = OpenRouterLive(
                self.settings,
                context,
                self.provider_control,
                self.send_audio,
                self.report_provider_usage,
                counts,
                connector=self.socket.app.state.openrouter_connector,
            )
            await self.provider.start()
            if not self.authorized_active():
                raise ProviderFailure("session_not_active")
            sent = await self.send(
                {
                    "type": "ai_ready",
                    "model": self.info.ai_model,
                    "language": self.info.ai_language,
                    "context_reset": self.provider_context_reset,
                },
                active_only=True,
            )
            if not sent:
                raise ProviderFailure("session_not_active")
            self.provider_context_reset = True
            await self.provider.activate()
            return
        except ProviderFailure as exc:
            reason = exc.code
        except HTTPException as exc:
            reason = "usage_limit" if exc.status_code == 429 else "provider_unavailable"
        except (SQLAlchemyError, TimeoutError, RuntimeError, OSError, ValueError):
            reason = "provider_unavailable"
        finally:
            if reason is not None:
                if self.provider is not None:
                    await self.provider.close()
                    self.provider = None
                self.release_provider_slot()
        if reason and self.state.status == "active":
            await self.send({"type": "ai_unavailable", "code": reason}, active_only=True)

    async def stop_provider(self, *, paused: bool = False) -> None:
        await self.evidence.close()
        task, self.provider_start = self.provider_start, None
        if task is not None:
            if not task.done():
                task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        provider, self.provider = self.provider, None
        if provider is not None:
            await provider.close()
        self.release_provider_slot()
        if paused and self.provider_attempted:
            self.provider_attempted = False
            await self.send({"type": "ai_session_ended", "reason": "paused"})

    async def worker(self) -> None:
        while True:
            item = await self.buffer.get()
            age = (monotonic() - item.received_at) * 1000
            if not self.enabled(item.packet) or age > MAX_FRAME_AGE_MS:
                await self.ack(item, dropped=True)
                continue
            # Keep provider work outside the receive loop. No raw media is persisted.
            provider = self.provider
            if provider is not None and provider.ready:
                forwarded = await provider.consume(item.packet)
                await self.ack(item, dropped=not forwarded)
            else:
                await self.adapter.consume(item.packet)
                await self.ack(item, dropped=False)

    async def synchronize(self, *, touch: bool = False, action: str | None = None) -> None:
        if datetime.now(UTC) >= self.grant.authorization_expires_at:
            raise CloseSocket(4401)
        previous = self.info.status
        self.state.changed = False
        info = await socket_state(
            self.database, self.grant, self.connection_id, self.settings, touch=touch, action=action
        )
        if info is None:
            raise CloseSocket(4404)
        self.info = info
        # A REST mutation may have committed while the DB call was returning. Its
        # in-memory notification takes precedence until the next state check.
        if not self.state.changed:
            self.state.status = info.status
        self.next_check = monotonic() + STATE_CHECK_INTERVAL
        pause_pending = self.state.pause_pending
        if self.state.status != "active" or pause_pending:
            self.camera = False
            self.microphone = False
            await self.stop_provider(
                paused=self.state.status == "paused" or self.state.pause_pending
            )
            await self.discard()
            self.state.pause_pending = False
        provider = self.provider
        if provider is not None and not provider.closed:
            if (
                not provider.ready
                and self.provider_start is not None
                and self.provider_start.done()
            ):
                await provider.fail("provider_disconnected")
            elif (
                self.estimate(provider.totals)
                >= self.settings.gemini_live_max_estimated_session_usd
            ):
                await provider.fail("spending_limit")
        if self.state.status in TERMINAL_STATUSES:
            await self.status("session_end")
            raise CloseSocket(1000)
        if self.state.status != previous or action is not None:
            await self.status("connection_status")
        if self.state.status != previous or action is not None or pause_pending:
            self.start_provider()

    async def fixture(self) -> None:
        if self.settings.env == "production" or self.info.ai_consent:
            await self.send({"type": "error", "code": "test_audio_unavailable"})
            return
        if self.state.status != "active":
            await self.send({"type": "error", "code": "session_not_active"})
            return
        if monotonic() - self.last_fixture < 1:
            await self.send({"type": "error", "code": "rate_limited"})
            return
        self.last_fixture = monotonic()
        if not await self.adapter.request_test_audio():
            await self.send({"type": "error", "code": "rate_limited"})

    async def output_worker(self) -> None:
        async for event in self.adapter.events():
            await self.send_audio(event.pcm, 3)

    async def handle_control(self, raw: str) -> None:
        message = control(raw)
        name = message["type"]
        if name == "heartbeat":
            self.last_heartbeat = monotonic()
            await self.synchronize(touch=True)
            await self.send({"type": "heartbeat"})
        elif name in {"pause", "resume", "session_end"}:
            await self.synchronize(action="end" if name == "session_end" else name)
        elif name == "test_audio":
            await self.fixture()
        else:
            camera = name.startswith("camera_")
            enabled = name.endswith("_enabled")
            consent = self.info.camera_consent if camera else self.info.microphone_consent
            if enabled and (not consent or self.state.status != "active"):
                await self.error("permission_required" if not consent else "session_not_active")
                return
            if camera:
                self.camera = enabled
            else:
                self.microphone = enabled

    async def handle_media(self, raw: bytes) -> None:
        self.received_bytes += len(raw)
        packet = parse_packet(raw)
        item = QueuedPacket(packet)
        if packet.kind == AUDIO_INPUT:
            self.audio_chunks += 1
        else:
            self.image_frames += 1
        previous = self.last_sequences.get(packet.kind)
        if previous is not None:
            difference = (packet.sequence - previous) & 0xFFFFFFFF
            if difference == 0 or difference >= 0x80000000:
                await self.ack(item, dropped=True)
                return
            item.discontinuity = difference != 1
        self.last_sequences[packet.kind] = packet.sequence
        if packet.kind == AUDIO_INPUT and self.audio_gap:
            item.discontinuity = True
            self.audio_gap = False
        age = time() * 1000 - packet.captured_at_ms
        if 0 <= age <= MAX_CAPTURE_AGE_MS:
            self.latency_samples += 1
            self.latency_sum_ms += age
        if not self.enabled(packet):
            await self.ack(item, dropped=True)
            return
        budget = self.audio_budget if packet.kind == AUDIO_INPUT else self.image_budget
        amount = len(packet.payload) if packet.kind == AUDIO_INPUT else 1
        if age > MAX_CAPTURE_AGE_MS or not budget.charge(amount):
            await self.ack(item, dropped=True)
            return
        dropped = self.buffer.put(item)
        self.queue_peak = max(self.queue_peak, self.buffer.size())
        if dropped is not None:
            await self.ack(dropped, dropped=True)

    async def run(self) -> None:
        await self.adapter.start()
        workers = (asyncio.create_task(self.worker()), asyncio.create_task(self.output_worker()))
        receiving = None
        try:
            await self.synchronize()
            await self.status("session_ready")
            self.start_provider()
            while True:
                if self.provider_start is not None and self.provider_start.done():
                    self.provider_start.result()
                for worker in workers:
                    if worker.done():
                        worker.result()
                        raise CloseSocket(1011)
                if datetime.now(UTC) >= self.grant.authorization_expires_at:
                    raise CloseSocket(4401)
                if monotonic() - self.last_heartbeat > self.settings.live_heartbeat_timeout_seconds:
                    raise CloseSocket(4408)
                if self.state.changed or monotonic() >= self.next_check:
                    await self.synchronize()
                # A periodic state check must not cancel the transport's pending
                # receive, including its close-handshake processing.
                if receiving is None:
                    receiving = asyncio.create_task(self.socket.receive())
                done, _ = await asyncio.wait({receiving}, timeout=STATE_CHECK_INTERVAL)
                if not done:
                    continue
                message = receiving.result()
                receiving = None
                if message["type"] == "websocket.disconnect":
                    return
                if self.state.changed:
                    await self.synchronize()
                if not self.message_budget.charge(1):
                    await self.error("rate_limited")
                    continue
                try:
                    if message.get("text") is not None:
                        await self.handle_control(message["text"])
                    elif message.get("bytes") is not None:
                        await self.handle_media(message["bytes"])
                    else:
                        raise ProtocolError("invalid_message")
                except ProtocolError as exc:
                    await self.error(str(exc))
        finally:
            if receiving is not None:
                receiving.cancel()
                await asyncio.gather(receiving, return_exceptions=True)
            for worker in workers:
                worker.cancel()
            await asyncio.gather(*workers, return_exceptions=True)
            self.buffer.clear()
            await self.stop_provider()
            await self.adapter.close()

    def metrics(self, active_connections: int) -> dict:
        duration = max(0.001, monotonic() - self.started)
        return {
            "session_id": str(self.grant.session_id),
            "active_connections": active_connections,
            "audio_chunks": self.audio_chunks,
            "image_frames": self.image_frames,
            "received_bytes": self.received_bytes,
            "inbound_bytes_per_second": round(self.received_bytes / duration),
            "dropped_frames": self.dropped_frames,
            "dropped_audio_chunks": self.dropped_audio,
            "queue_peak": self.queue_peak,
            "queue_capacity": MAX_AUDIO_QUEUE + 1,
            "duration_seconds": round(duration, 2),
            "reconnection": self.reconnecting,
            "protocol_errors": self.protocol_errors,
            "mean_client_clock_age_ms": round(self.latency_sum_ms / self.latency_samples, 1)
            if self.latency_samples
            else None,
        }


async def live_socket(socket: WebSocket, session_id: UUID) -> None:
    settings: Settings = socket.app.state.settings
    runtime: LiveRuntime = socket.app.state.live_runtime
    database: Database | None = getattr(socket.app.state, "database", None)
    if (
        database is None
        or socket.scope.get("query_string")
        or (settings.env == "production" and socket.url.scheme != "wss")
    ):
        await socket.close(code=1008)
        return
    if not runtime.acquire():
        await socket.close(code=1013)
        return
    connection_id = uuid4()
    connection: LiveSocket | None = None
    state: ConnectionState | None = None
    claimed = False
    close_code = 1000
    try:
        await socket.accept()
        message = await asyncio.wait_for(socket.receive(), AUTH_TIMEOUT)
        if message["type"] == "websocket.disconnect" or message.get("text") is None:
            raise CloseSocket(4401)
        try:
            request = control(message["text"], authenticate=True)
        except ProtocolError:
            raise CloseSocket(4401) from None
        grant = runtime.tickets.consume(request["ticket"])
        if (
            grant is None
            or grant.session_id != session_id
            or not origin_allowed(socket, grant, settings)
        ):
            raise CloseSocket(4403)
        try:
            info, reconnecting = await claim_connection(database, grant, connection_id, settings)
        except HTTPException as exc:
            raise CloseSocket(
                {403: 4403, 404: 4404, 409: 4409}.get(exc.status_code, 1011)
            ) from None
        claimed = True
        state = ConnectionState(info.status)
        runtime.connections[session_id] = state
        connection = LiveSocket(
            socket, database, grant, connection_id, info, state, settings, reconnecting, runtime
        )
        await connection.run()
    except CloseSocket as exc:
        close_code = exc.code
    except WebSocketDisconnect:
        pass
    except TimeoutError:
        close_code = 4408
    except (SQLAlchemyError, HTTPException, RuntimeError, OSError, ValueError):
        close_code = 1011
    finally:
        if claimed:
            with suppress(SQLAlchemyError):
                await release_connection(database, session_id, connection_id)
        if runtime.connections.get(session_id) is state:
            runtime.connections.pop(session_id, None)
        runtime.release()
        if connection is not None:
            logger.info(
                "live_connection_closed", extra={"event_data": connection.metrics(runtime.count)}
            )
        with suppress(WebSocketDisconnect, RuntimeError, OSError):
            await socket.close(code=close_code)
