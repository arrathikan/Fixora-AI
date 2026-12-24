"""Short-lived native document processing/inference entry point. Input and output are JSON."""

import base64
import json
import resource
import sys
from dataclasses import asdict


def transform(payload: dict):
    if "texts" in payload:
        from app.core.config import Settings
        from app.knowledge.embeddings import embed

        config = Settings(
            _env_file=None,
            knowledge_embedder=payload["model"],
            knowledge_model_dir=payload["folder"],
        )
        try:
            return {"vectors": embed(config, payload["texts"])}
        except (OSError, ValueError, RuntimeError):
            raise ValueError("model_unavailable") from None
    from app.knowledge.parsing import parse

    blocks = parse(
        payload["filename"],
        base64.b64decode(payload["content"], validate=True),
        chunk_tokens=payload["tokens"],
        overlap=payload["overlap"],
    )
    if not blocks or len(blocks) > 256:
        raise ValueError("chunk_limit")
    out = []
    total = 0
    for block in blocks:
        row = asdict(block)
        if (
            not row["text"].strip()
            or len(row["text"]) > 16000
            or len(row["section"]) > 1024
            or len(row["figures"]) > 16
        ):
            raise ValueError("chunk_limit")
        for image in row["figures"]:
            total += len(image["png"])
            if total > 20 * 1024 * 1024 or len(image["png"]) > 2 * 1024 * 1024:
                raise ValueError("figure_limit")
            image["png"] = base64.b64encode(image["png"]).decode()
        out.append(row)
    return {"blocks": out}


def main():
    resource.setrlimit(resource.RLIMIT_CPU, (90, 95))
    resource.setrlimit(resource.RLIMIT_FSIZE, (40 * 1024 * 1024, 40 * 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_NOFILE, (128, 128))
    if sys.platform == "linux":
        resource.setrlimit(resource.RLIMIT_AS, (3 * 1024**3, 3 * 1024**3))
    payload = json.load(sys.stdin)
    try:
        result = transform(payload)
    except ValueError as exc:
        result = {"error": str(exc)[:64]}
    except Exception:
        result = {"error": "invalid_document"}
    json.dump(result, sys.stdout, ensure_ascii=False, allow_nan=False)
