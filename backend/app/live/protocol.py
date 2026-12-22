"""Version 1 wire framing. Media is checked before reaching the provider adapter."""

import json
import math
import struct
from dataclasses import dataclass
from time import monotonic, time
from typing import Literal

HEADER = struct.Struct(">B B I d H H")
VERSION = 1
AUDIO_INPUT = 1
IMAGE_INPUT = 2
AUDIO_OUTPUT = 3
AI_AUDIO_OUTPUT = 4
MIN_AI_AUDIO_BYTES = 960
MAX_AI_AUDIO_BYTES = 4800
MIN_AUDIO_BYTES = 640
MAX_AUDIO_BYTES = 3200
MAX_IMAGE_BYTES = 192 * 1024
MAX_MESSAGE_BYTES = HEADER.size + MAX_IMAGE_BYTES
MAX_CONTROL_CHARS = 1024
# Receipt queues separately enforce bounded latency and memory.
MAX_CAPTURE_AGE_MS = 30_000
CONTROL_TYPES = frozenset(
    {
        "camera_enabled",
        "camera_disabled",
        "microphone_enabled",
        "microphone_disabled",
        "pause",
        "resume",
        "heartbeat",
        "session_end",
        "test_audio",
    }
)


class ProtocolError(ValueError):
    """A bounded diagnostic code suitable for transmission, never a payload."""


@dataclass(frozen=True)
class MediaPacket:
    kind: Literal[1, 2, 3, 4]
    sequence: int
    captured_at_ms: float
    width: int
    height: int
    payload: bytes

    @property
    def media(self) -> str:
        return "image" if self.kind == IMAGE_INPUT else "audio"


def control(text: str, *, authenticate: bool = False) -> dict:
    if not isinstance(text, str) or len(text) > MAX_CONTROL_CHARS:
        raise ProtocolError("invalid_control")
    try:
        message = json.loads(text)
    except (ValueError, RecursionError) as exc:
        raise ProtocolError("invalid_control") from exc
    if (
        not isinstance(message, dict)
        or type(message.get("v")) is not int
        or message["v"] != VERSION
    ):
        raise ProtocolError("unsupported_version")
    if authenticate:
        if (
            set(message) != {"v", "type", "ticket"}
            or message["type"] != "authenticate"
            or not isinstance(message["ticket"], str)
        ):
            raise ProtocolError("authentication_required")
    elif (
        set(message) != {"v", "type"}
        or not isinstance(message["type"], str)
        or message["type"] not in CONTROL_TYPES
    ):
        raise ProtocolError("invalid_control")
    return message


def jpeg_dimensions(data: bytes) -> tuple[int, int]:
    """Read bounded JPEG headers without decoding image content or retaining pixels."""
    if len(data) < 12 or not data.startswith(b"\xff\xd8") or not data.endswith(b"\xff\xd9"):
        raise ProtocolError("invalid_jpeg")
    offset = 2
    dimensions = None
    while offset < len(data) - 2:
        if data[offset] != 0xFF:
            break
        while offset < len(data) and data[offset] == 0xFF:
            offset += 1
        if offset + 2 >= len(data):
            break
        marker = data[offset]
        offset += 1
        length = int.from_bytes(data[offset : offset + 2], "big")
        if length < 2 or offset + length > len(data):
            break
        if marker in {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}:
            if length < 8 or dimensions is not None:
                break
            height = int.from_bytes(data[offset + 3 : offset + 5], "big")
            width = int.from_bytes(data[offset + 5 : offset + 7], "big")
            dimensions = (width, height)
        if marker == 0xDA and dimensions is not None:
            return dimensions
        offset += length
    raise ProtocolError("invalid_jpeg")


def parse_packet(data: bytes, *, now_ms: float | None = None) -> MediaPacket:
    if not HEADER.size < len(data) <= MAX_MESSAGE_BYTES:
        raise ProtocolError("invalid_media_size")
    v, kind, seq, captured, width, height = HEADER.unpack_from(data)
    if v != VERSION or kind not in (AUDIO_INPUT, IMAGE_INPUT):
        raise ProtocolError("unsupported_media_format")
    if not math.isfinite(captured) or captured <= 0:
        raise ProtocolError("invalid_media_timestamp")
    now_ms = time() * 1000 if now_ms is None else now_ms
    if captured > now_ms + MAX_CAPTURE_AGE_MS:
        raise ProtocolError("invalid_media_timestamp")
    payload = data[HEADER.size :]
    if kind == AUDIO_INPUT:
        if (
            width
            or height
            or not MIN_AUDIO_BYTES <= len(payload) <= MAX_AUDIO_BYTES
            or len(payload) % 2
        ):
            raise ProtocolError("invalid_audio_format")
    else:
        if (
            not 0 < width <= 640
            or not 0 < height <= 480
            or not payload
            or len(payload) > MAX_IMAGE_BYTES
        ):
            raise ProtocolError("invalid_image_format")
        if jpeg_dimensions(payload) != (width, height):
            raise ProtocolError("invalid_image_dimensions")
    return MediaPacket(kind, seq, captured, width, height, payload)


def encode_audio_output(sequence: int, pcm: bytes, kind: int = AUDIO_OUTPUT) -> bytes:
    if kind == AI_AUDIO_OUTPUT:
        minimum, maximum = MIN_AI_AUDIO_BYTES, MAX_AI_AUDIO_BYTES
    elif kind == AUDIO_OUTPUT:
        minimum, maximum = MIN_AUDIO_BYTES, MAX_AUDIO_BYTES
    else:
        raise ValueError("Invalid output media kind")
    if not minimum <= len(pcm) <= maximum or len(pcm) % 2:
        raise ValueError("Invalid PCM output format")
    return HEADER.pack(VERSION, kind, sequence, time() * 1000, 0, 0) + pcm


def test_tone() -> tuple[bytes, ...]:
    samples = [
        int(32767 * 0.12 * math.sin(2 * math.pi * 440 * index / 16000)) for index in range(3200)
    ]
    return tuple(
        struct.pack("<320h", *samples[start : start + 320]) for start in range(0, 3200, 320)
    )


class MediaBudget:
    """Monotonic token bucket with bounded burst, independent of sender timestamps."""

    def __init__(self, capacity: float, refill_per_second: float) -> None:
        self.capacity = capacity
        self.refill_per_second = refill_per_second
        self.available = capacity
        self.last = monotonic()

    def charge(self, amount: float, now: float | None = None) -> bool:
        now = monotonic() if now is None else now
        self.available = min(
            self.capacity, self.available + max(0, now - self.last) * self.refill_per_second
        )
        self.last = now
        if amount > self.available:
            return False
        self.available -= amount
        return True
