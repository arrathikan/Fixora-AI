"""Local, revision-isolated query and passage encoders. No network at inference time."""

import asyncio
import hashlib
import math
import re
import threading
import unicodedata
from functools import lru_cache
from pathlib import Path

from app.core.config import Settings

DIMENSION = 384
REVISION = "761b726dd34fb83930e26aab4e9ac3899aa1fa78"
FILES = {
    "tokenizer.json": "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
    "model_quantized.onnx": "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193",
}
_LOCK = threading.Lock()
_SLOTS = asyncio.Semaphore(2)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def identity(settings: Settings) -> tuple[str, str]:
    if settings.knowledge_embedder == "local":
        return "fixora/concept-hash", "v1"
    return "Xenova/multilingual-e5-small", REVISION


def normalize(value: str) -> str:
    return " ".join(unicodedata.normalize("NFC", value).casefold().split())


def cache_id(settings: Settings, value: str) -> str:
    return digest("\0".join((*identity(settings), normalize(value))))


def validate(values: list[float]) -> list[float]:
    if len(values) != DIMENSION or not all(math.isfinite(v) for v in values):
        raise ValueError("embedding_dimension")
    length = math.sqrt(sum(x * x for x in values))
    if not math.isfinite(length) or length < 1e-10:
        raise ValueError("embedding_empty")
    return [x / length for x in values]


def vector_literal(values: list[float]) -> str:
    return "[" + ",".join(format(x, ".8g") for x in validate(values)) + "]"


# A small deterministic offline baseline for CI and air-gapped demos. No learned weights.
CONCEPTS = {
    alias: group[0]
    for group in (
        ("display", "monitor", "screen", "திரை", "තිරය"),
        ("button", "switch", "பொத்தான்", "බොත්තම"),
        ("cord", "cable", "lead", "கேபிள்", "කේබලය"),
        ("paper", "sheet", "தாள்", "කඩදාසි"),
        ("printer", "அச்சுப்பொறி", "මුද්‍රකය"),
        ("indicator", "lamp", "light", "விளக்கு", "ආලෝකය"),
        ("cleaning", "clean", "maintenance", "தூய்மை", "පිරිසිදු"),
        ("connector", "socket", "port", "இணைப்பு", "සම්බන්ධකය"),
        ("keyboard", "விசைப்பலகை", "යතුරුපුවරුව"),
    )
    for alias in group
}


def words(value: str) -> list[str]:
    # Include combining marks used in Tamil and Sinhala; preserve part-number punctuation.
    return re.findall(r"[\w\u0b80-\u0bff\u0d80-\u0dff]+(?:[-./:+][\w]+)*", normalize(value))


def local_vector(value: str) -> list[float]:
    out = [0.0] * DIMENSION
    for term in set(words(value)):
        token = hashlib.sha256(CONCEPTS.get(term, term).encode()).digest()
        out[int.from_bytes(token[:4], "big") % DIMENSION] += 1 if token[4] & 1 else -1
    return validate(out)


@lru_cache(maxsize=1)
def model(folder: Path):
    import onnxruntime as ort
    from tokenizers import Tokenizer

    for name, expected in FILES.items():
        with (folder / name).open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                raise ValueError("unverified_model")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    session = ort.InferenceSession(
        str(folder / "model_quantized.onnx"), sess_options=opts, providers=["CPUExecutionProvider"]
    )
    tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
    tokenizer.enable_truncation(max_length=512)
    tokenizer.enable_padding(pad_id=tokenizer.token_to_id("<pad>"), pad_token="<pad>")
    return tokenizer, session


def embed(settings: Settings, texts: list[str], *, query: bool = False) -> list[list[float]]:
    if not texts:
        return []
    if settings.knowledge_embedder == "local":
        return [local_vector(t) for t in texts]
    import numpy as np

    with _LOCK:
        tokenizer, session = model(settings.knowledge_model_dir)
    prefix = "query: " if query else "passage: "
    output = []
    for start in range(0, len(texts), 8):
        tokens = tokenizer.encode_batch([prefix + normalize(t) for t in texts[start : start + 8]])
        fields = {
            "input_ids": "ids",
            "attention_mask": "attention_mask",
            "token_type_ids": "type_ids",
        }
        inputs = {
            i.name: np.array([getattr(t, fields[i.name]) for t in tokens], dtype=np.int64)
            for i in session.get_inputs()
        }
        mask = inputs["attention_mask"][:, :, None]
        hidden = session.run(["last_hidden_state"], inputs)[0]
        pooled = (hidden * mask).sum(axis=1) / mask.sum(axis=1)
        output.extend(validate(v.tolist()) for v in pooled)
    if len(output) != len(texts):
        raise ValueError("embedding_count")
    return output


async def query_vector(settings: Settings, query: str) -> str:
    # Keep a slot until native inference actually finishes, even on a cancelled Live turn.
    async with asyncio.timeout(settings.knowledge_query_timeout):
        await _SLOTS.acquire()
        task = asyncio.create_task(asyncio.to_thread(embed, settings, [query], query=True))

        def release(future):
            _SLOTS.release()
            if not future.cancelled():
                future.exception()

        task.add_done_callback(release)
        return vector_literal((await asyncio.shield(task))[0])
