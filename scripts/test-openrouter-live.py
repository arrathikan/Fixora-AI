"""Bounded real-provider smoke test using synthetic speech and a generated JPEG on macOS."""

import asyncio
import math
import struct
import subprocess
import sys
import tempfile
import wave
import zlib
from pathlib import Path
from time import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.core.config import Settings
from app.live.openrouter import OpenRouterLive, ProviderFailure
from app.live.protocol import MediaPacket, jpeg_dimensions


def png_chunk(kind: bytes, payload: bytes) -> bytes:
    return (
        struct.pack(">I", len(payload))
        + kind
        + payload
        + struct.pack(">I", zlib.crc32(kind + payload))
    )


def synthetic_media(directory: Path) -> tuple[bytes, bytes]:
    speech = directory / "speech.aiff"
    audio = directory / "speech.wav"
    png = directory / "screen.png"
    jpeg = directory / "screen.jpg"
    subprocess.run(
        ["say", "-v", "Samantha", "-o", str(speech), "Hello. My screen is blank."],
        check=True,
    )
    subprocess.run(
        [
            "afconvert",
            "-f",
            "WAVE",
            "-d",
            "LEI16@16000",
            "-c",
            "1",
            str(speech),
            str(audio),
        ],
        check=True,
    )
    width, height = 320, 240
    rows = bytearray()
    for y in range(height):
        rows.append(0)
        for x in range(width):
            in_screen = 32 <= x < width - 32 and 36 <= y < height - 36
            value = 12 if in_screen else 144
            rows.extend([value] * 3)
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    png.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", header)
        + png_chunk(b"IDAT", zlib.compress(rows))
        + png_chunk(b"IEND", b"")
    )
    subprocess.run(
        ["sips", "-s", "format", "jpeg", str(png), "--out", str(jpeg)],
        check=True,
        stdout=subprocess.DEVNULL,
    )
    with wave.open(str(audio), "rb") as source:
        assert (
            source.getnchannels(),
            source.getsampwidth(),
            source.getframerate(),
        ) == (1, 2, 16000)
        pcm = source.readframes(source.getnframes())
    if len(pcm) < 16_000 or not any(pcm):
        raise RuntimeError("Offline speech synthesis did not produce usable PCM")
    return pcm, jpeg.read_bytes()


def configured_settings() -> Settings | None:
    settings = Settings()
    if (
        not settings.openrouter_api_key
        or not settings.openrouter_api_key.get_secret_value().strip()
    ):
        print("OpenRouter smoke skipped: no configured backend API key")
        return None
    if not settings.gemini_live_enabled:
        print("OpenRouter smoke skipped: FIXORA_GEMINI_LIVE_ENABLED is false")
        return None
    return settings


async def smoke(settings: Settings, pcm: bytes, jpeg: bytes) -> int:
    counts = {
        "input_transcriptions": 0,
        "output_transcriptions": 0,
        "pcm_bytes": 0,
        "turns": 0,
    }
    done = asyncio.Event()
    errors = []
    usage_reports = []

    async def control(event):
        kind = event["type"]
        if kind == "input_transcription" and event.get("final"):
            counts["input_transcriptions"] += 1
        elif kind == "output_transcription" and event.get("final"):
            counts["output_transcriptions"] += 1
        elif kind == "turn_completed":
            counts["turns"] += 1
            done.set()
        elif kind in {"provider_error", "ai_session_ended"}:
            errors.append(event.get("code", event.get("reason", "unknown")))
            if errors[-1] != "safety_blocked":
                done.set()

    async def audio(data, kind):
        assert kind == 4 and 960 <= len(data) <= 4800 and len(data) % 2 == 0
        counts["pcm_bytes"] += len(data)

    async def usage(values):
        usage_reports.append(values)

    context = {
        "language": "en",
        "category": "monitor",
        "manufacturer": "Synthetic",
        "model": "Example Monitor",
    }
    provider = OpenRouterLive(settings, context, control, audio, usage, (0, 0, 0))
    try:
        await provider.start()
        print("OpenRouter provider handshake passed")
        await provider.activate()
        width, height = jpeg_dimensions(jpeg)
        # Maintain the realtime stream with silence following the synthetic utterance.
        pcm += bytes(16000 * 2 * 10)
        started = asyncio.get_running_loop().time()
        for index in range(math.ceil(len(pcm) / 640)):
            if done.is_set():
                break
            if index % 50 == 0:
                await provider.consume(
                    MediaPacket(2, index // 50, time() * 1000, width, height, jpeg)
                )
            chunk = pcm[index * 640 : (index + 1) * 640].ljust(640, b"\x00")
            if not await provider.consume(
                MediaPacket(1, index, time() * 1000, 0, 0, chunk)
            ):
                break
            await asyncio.sleep(
                max(0, started + (index + 1) * 0.02 - asyncio.get_running_loop().time())
            )
        if not done.is_set():
            try:
                await asyncio.wait_for(done.wait(), timeout=5)
            except TimeoutError:
                errors.append("no_complete_response")
    except ProviderFailure as exc:
        errors.append(exc.code)
    finally:
        await provider.close()
    # Print only fixed diagnostic codes, counters, and numeric usage. Never print provider payloads or the key.
    print("OpenRouter smoke counters:", counts)
    print("Provider-reported usage reports:", usage_reports)
    print("Provider status codes:", errors)
    passed = (
        counts["input_transcriptions"] > 0
        and counts["output_transcriptions"] > 0
        and counts["pcm_bytes"] > 0
        and counts["turns"] > 0
        and not errors
    )
    return 0 if passed else 1


if __name__ == "__main__":
    settings = configured_settings()
    if settings is None:
        raise SystemExit(2)
    with tempfile.TemporaryDirectory(prefix="fixora-provider-smoke-") as folder:
        speech, image = synthetic_media(Path(folder))
        raise SystemExit(asyncio.run(smoke(settings, speech, image)))
