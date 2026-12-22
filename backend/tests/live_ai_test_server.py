"""Socket-compatible deterministic AI fixture. Executable only with FIXORA_ENV=test."""

import asyncio
import base64
import json
import math
import os
import struct

from app.__main__ import serve
from app.core.config import Settings
from app.main import create_app

FIXTURE_KEY = "test-fixture-not-a-credential"
INPUT_TEXT = "My screen is blank."
OUTPUT_TEXT = "What does the display show?"


class FixtureSocket:
    def __init__(self) -> None:
        self.events: asyncio.Queue[str] = asyncio.Queue(maxsize=24)
        self.has_audio = False
        self.has_video = False
        self.emitted = False
        self.closed = False
        self.instructions = ""

    def emit(self, name: str, **fields) -> None:
        self.events.put_nowait(json.dumps({"type": name, **fields}))

    async def send(self, raw: str) -> None:
        event = json.loads(raw)
        name = event["type"]
        if name == "session.update":
            self.instructions = event["session"]["instructions"]
            assert event["session"]["tool_choice"] == "none"
            assert event["session"]["audio"]["input"]["format"]["rate"] == 16_000
            self.emit("session.updated")
        elif name == "input_audio_buffer.append":
            assert len(base64.b64decode(event["audio"], validate=True)) >= 640
            self.has_audio = True
        elif name == "input_video_buffer.append":
            assert base64.b64decode(event["video"], validate=True).startswith(b"\xff\xd8")
            self.has_video = True
        if not self.emitted and self.has_audio and self.has_video:
            self.emitted = True
            self.fixture_turn()

    def fixture_turn(self) -> None:
        response = {
            "response_id": "fixture-response",
            "item_id": "fixture-output",
            "output_index": 0,
            "content_index": 0,
        }
        self.emit("input_audio_buffer.speech_started")
        self.emit(
            "conversation.item.input_audio_transcription.delta",
            item_id="fixture-input",
            delta="My screen ",
        )
        self.emit(
            "conversation.item.input_audio_transcription.completed",
            item_id="fixture-input",
            transcript=INPUT_TEXT,
        )
        self.emit("input_audio_buffer.speech_stopped")
        self.emit("response.created", response={"id": response["response_id"]})
        # Synthetic 440 Hz PCM, one second, to test real transport and playback timing.
        for start in range(0, 24_000, 2400):
            pcm = struct.pack(
                "<2400h",
                *(
                    int(1800 * math.sin(2 * math.pi * 440 * i / 24_000))
                    for i in range(start, start + 2400)
                ),
            )
            self.emit(
                "response.output_audio.delta",
                **response,
                delta=base64.b64encode(pcm).decode("ascii"),
            )
        self.emit("response.output_audio.done", **response)
        self.emit("response.output_audio_transcript.done", **response, transcript=OUTPUT_TEXT)
        self.emit(
            "response.done",
            response={
                "id": response["response_id"],
                "status": "completed",
                "usage": {"input_tokens": 11, "output_tokens": 7, "total_tokens": 18},
            },
        )

    async def recv(self) -> str:
        return await self.events.get()

    async def close(self) -> None:
        self.closed = True
        while not self.events.empty():
            self.events.get_nowait()


async def fixture_connector(url: str, **options) -> FixtureSocket:
    assert url.startswith("wss://openrouter.ai/api/alpha/realtime?")
    assert options["additional_headers"]["Authorization"] == "Bearer " + FIXTURE_KEY
    return FixtureSocket()


def main() -> None:
    if os.environ.get("FIXORA_ENV") != "test":
        raise SystemExit("The controlled AI fixture requires FIXORA_ENV=test")
    settings = Settings(_env_file=None, gemini_live_enabled=True, openrouter_api_key=FIXTURE_KEY)
    serve(settings, create_app(settings, openrouter_connector=fixture_connector))


if __name__ == "__main__":
    main()
