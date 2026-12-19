"""Provider boundary. The Step 6 adapter consumes data in memory and returns no guidance."""

import asyncio
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Protocol

from app.live.protocol import MediaPacket, test_tone


@dataclass(frozen=True)
class AudioOutput:
    pcm: bytes


class MediaAdapter(Protocol):
    async def start(self) -> None: ...

    async def consume(self, packet: MediaPacket) -> None: ...

    def events(self) -> AsyncIterator[AudioOutput]: ...

    async def request_test_audio(self) -> bool: ...

    async def cancel(self) -> None: ...

    async def close(self) -> None: ...


class TransportOnlyAdapter:
    """Transport sink, without an external provider or media retention."""

    def __init__(self) -> None:
        self.output: asyncio.Queue[AudioOutput] = asyncio.Queue(maxsize=16)

    async def start(self) -> None:
        pass

    async def consume(self, packet: MediaPacket) -> None:
        pass

    async def events(self) -> AsyncIterator[AudioOutput]:
        while True:
            event = await self.output.get()
            self.output.task_done()
            yield event

    async def request_test_audio(self) -> bool:
        return False

    async def cancel(self) -> None:
        while not self.output.empty():
            self.output.get_nowait()
            self.output.task_done()

    async def close(self) -> None:
        await self.cancel()


class DevelopmentMediaAdapter(TransportOnlyAdapter):
    """Known 440Hz sine fixture for transport development only."""

    async def request_test_audio(self) -> bool:
        chunks = test_tone()
        if self.output.qsize() + len(chunks) > self.output.maxsize:
            return False
        for pcm in chunks:
            self.output.put_nowait(AudioOutput(pcm))
        return True
