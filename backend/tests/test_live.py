import base64
from contextlib import aclosing
from datetime import UTC, datetime, timedelta
from time import time
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.live.adapter import DevelopmentMediaAdapter, TransportOnlyAdapter
from app.live.gateway import IMAGE_BURST_FRAMES, MAX_AUDIO_QUEUE, MediaBuffer, QueuedPacket
from app.live.protocol import (
    HEADER,
    MAX_MESSAGE_BYTES,
    MediaBudget,
    ProtocolError,
    control,
    encode_audio_output,
    parse_packet,
)
from app.live.tickets import TicketCapacityExceeded, TicketStore
from app.models.live import LiveRepairSession
from app.schemas.live import SessionCreate
from app.services.live import transition

# Synthetic one-pixel black JPEG, encoded using the system image encoder. No captured media.
PIXEL = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAAB"
    "AAEAAKACAAQAAAABAAAAAaADAAQAAAABAAAAAQAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklN"
    "BCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAQABAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAAB"
    "AgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNi"
    "coIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SV"
    "lpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8B"
    "AAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXET"
    "IjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpz"
    "dHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm"
    "5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwM"
    "DA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ"
    "EBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A/n/ooooA/9k="
)


def packet(kind=1, sequence=0, payload=None, width=0, height=0):
    return HEADER.pack(1, kind, sequence, time() * 1000, width, height) + (
        bytes(640) if payload is None else payload
    )


def test_ticket_one_use_replacement_expiry_and_capacity():
    now = datetime.now(UTC)
    deadline = now + timedelta(minutes=5)
    store = TicketStore(10, limit=1)
    session_id, owner = uuid4(), uuid4()
    first, _ = store.issue(session_id, owner, "web", deadline, deadline, now)
    second, grant = store.issue(session_id, owner, "web", deadline, deadline, now)
    assert first != second and store.consume(first, now) is None
    assert grant.owner_id == owner and grant.expires_at == now + timedelta(seconds=10)
    with pytest.raises(TicketCapacityExceeded):
        store.issue(uuid4(), owner, "web", deadline, deadline, now)
    assert store.consume(second, now) == grant
    assert store.consume(second, now) is None
    token, grant = store.issue(session_id, owner, "ios", now + timedelta(seconds=2), deadline, now)
    assert grant.expires_at == now + timedelta(seconds=2)
    assert store.consume(token, now + timedelta(seconds=2)) is None


def test_packet_validation_and_fixture():
    audio = parse_packet(packet())
    assert audio.kind == 1 and len(audio.payload) == 640
    image = parse_packet(packet(2, payload=PIXEL, width=1, height=1))
    assert image.media == "image" and image.payload == PIXEL
    output = encode_audio_output(3, bytes(640))
    assert HEADER.unpack_from(output)[:3] == (1, 3, 3)
    for malformed in (
        packet(payload=bytes(639)),
        packet(payload=bytes(MAX_MESSAGE_BYTES)),
        packet(kind=3),
        packet(2, payload=PIXEL, width=2, height=1),
        packet(2, payload=b"not JPEG", width=1, height=1),
        packet(2, payload=PIXEL, width=640, height=481),
    ):
        with pytest.raises(ProtocolError):
            parse_packet(malformed)


@pytest.mark.anyio
async def test_provider_audio_events_are_bounded_and_cancelled():
    assert not await TransportOnlyAdapter().request_test_audio()
    adapter = DevelopmentMediaAdapter()
    assert await adapter.request_test_audio()
    assert not await adapter.request_test_audio()
    async with aclosing(adapter.events()) as events:
        event = await anext(events)
        assert len(event.pcm) == 640 and any(event.pcm)
        await adapter.cancel()
        assert await adapter.request_test_audio()
    await adapter.close()
    assert adapter.output.empty()


def test_control_budget_and_media_backpressure():
    assert control('{"v":1,"type":"heartbeat"}') == {"v": 1, "type": "heartbeat"}
    for raw in ('{"v":true,"type":"heartbeat"}', '{"v":1,"type":"other"}', "[]"):
        with pytest.raises(ProtocolError):
            control(raw)
    budget = MediaBudget(1, 1)
    start = budget.last
    assert budget.charge(1, start)
    assert not budget.charge(1, start + 0.5)
    assert budget.charge(1, start + 1)
    buffer = MediaBuffer()
    for sequence in range(MAX_AUDIO_QUEUE):
        assert buffer.put(QueuedPacket(parse_packet(packet(sequence=sequence)))) is None
    newest = QueuedPacket(parse_packet(packet(sequence=100)))
    assert buffer.put(newest) is newest
    image1 = QueuedPacket(parse_packet(packet(2, payload=PIXEL, width=1, height=1)))
    image2 = QueuedPacket(parse_packet(packet(2, 1, PIXEL, 1, 1)))
    assert buffer.put(image1) is None and buffer.put(image2) is image1
    assert buffer.size() == MAX_AUDIO_QUEUE + 1
    assert len(buffer.clear()) == MAX_AUDIO_QUEUE + 1 and buffer.size() == 0


def test_image_budget_accepts_small_sampling_jitter_without_allowing_bursts():
    budget = MediaBudget(IMAGE_BURST_FRAMES, 1)
    start = budget.last
    assert budget.charge(1, start)
    assert not budget.charge(1, start + 0.1)
    for second in range(1, 300):
        jitter = -0.02 if second % 2 else 0.02
        assert budget.charge(1, start + second + jitter)


def test_lifecycle_rejects_invalid_state_and_consent():
    now = datetime.now(UTC)
    row = LiveRepairSession(status="created", pause_requested=False)
    with pytest.raises(HTTPException):
        transition(row, "pause", now)
    row.status, row.connection_id = "active", uuid4()
    transition(row, "pause", now)
    assert row.status == "paused" and row.pause_requested
    transition(row, "resume", now)
    assert row.status == "active" and not row.pause_requested
    transition(row, "end", now)
    transition(row, "end", now + timedelta(seconds=30), "cancelled")
    assert row.status == "completed" and row.ended_at == now and row.connection_id is None
    with pytest.raises(ValueError):
        SessionCreate(
            device_id=uuid4(), client_platform="web", camera_consent=False, microphone_consent=False
        )
