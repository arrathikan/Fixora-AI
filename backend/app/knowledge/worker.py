"""Run separately from uvicorn. One durable claim and one limited subprocess per worker."""

import argparse
import asyncio
import base64
import json
import os
import signal
import sys
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from time import perf_counter
from uuid import uuid4

from sqlalchemy import and_, cast, func, insert, or_, select, update
from sqlalchemy.dialects.postgresql import insert as upsert
from sqlalchemy.exc import SQLAlchemyError

from app.core.config import Settings
from app.core.logging import configure_logging, logger
from app.db.config import DatabaseSettings
from app.db.session import Database
from app.knowledge import embeddings as encoder
from app.knowledge.schema_v1 import Vector
from app.knowledge.tables import chunk, code, document, embedding, figure, job, version

ROOT = Path(__file__).resolve().parents[2]
MAX_ATTEMPTS = 3
MAX_BLOCKS = 256
MAX_OUTPUT = 40 * 1024 * 1024


async def child(payload: dict, timeout: int):
    """Use an isolated Python entry point, no document paths, credentials or pickle."""
    with tempfile.TemporaryDirectory(prefix="fixora-ingest-") as workspace:
        handle = await asyncio.create_subprocess_exec(
            sys.executable,
            "-I",
            "-c",
            f"import sys; sys.path.insert(0, {str(ROOT)!r}); "
            "from app.knowledge.transform import main; main()",
            start_new_session=True,
            cwd=workspace,
            env={
                "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
                "TMPDIR": workspace,
                "HOME": workspace,
                "LANG": "en_US.UTF-8",
                "OMP_THREAD_LIMIT": "1",
                "RAYON_NUM_THREADS": "1",
            },
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            raw, _ = await asyncio.wait_for(
                handle.communicate(json.dumps(payload).encode()), timeout
            )
        finally:
            # Terminate descendants including a stuck OCR invocation.
            if handle.returncode is None:
                try:
                    os.killpg(handle.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                await handle.wait()
        if handle.returncode or len(raw) > MAX_OUTPUT:
            raise ValueError("processor_limit")
        result = json.loads(raw)
        if "error" in result:
            raise ValueError(result["error"])
        return result


async def claim(database, settings):
    now = datetime.now(UTC)
    eligible = or_(
        job.c.status == "queued", and_(job.c.status == "processing", job.c.lease_until < now)
    )
    async with database.sessions() as session, session.begin():
        row = (
            (
                await session.execute(
                    select(job)
                    .where(eligible)
                    .order_by(job.c.created_at, job.c.id)
                    .limit(1)
                    .with_for_update(skip_locked=True)
                )
            )
            .mappings()
            .first()
        )
        if not row:
            return None
        if row["attempts"] >= MAX_ATTEMPTS:
            await session.execute(
                update(job)
                .where(job.c.id == row["id"])
                .values(
                    status="failed",
                    claim=None,
                    lease_until=None,
                    error="attempts_exhausted",
                    updated_at=now,
                )
            )
            await session.execute(
                update(version)
                .where(version.c.id == row["version_id"], version.c.status != "published")
                .values(status="failed")
            )
            return None
        token = uuid4()
        lease = now + timedelta(seconds=settings.knowledge_worker_timeout * 2 + 45)
        await session.execute(
            update(job)
            .where(job.c.id == row["id"])
            .values(
                status="processing",
                progress=10,
                attempts=job.c.attempts + 1,
                claim=token,
                error=None,
                lease_until=lease,
                updated_at=now,
            )
        )
        item = (
            (
                await session.execute(
                    select(
                        version.c.id,
                        version.c.content,
                        version.c.filename,
                        version.c.status,
                        document.c.title,
                        document.c.language,
                        document.c.model,
                        document.c.manufacturer,
                    )
                    .join_from(version, document)
                    .where(version.c.id == row["version_id"])
                )
            )
            .mappings()
            .one()
        )
        if item["status"] != "published":
            await session.execute(
                update(version).where(version.c.id == item["id"]).values(status="processing")
            )
        return dict(item, job_id=row["id"], token=token, attempts=row["attempts"] + 1)


def owns(item):
    return and_(
        job.c.id == item["job_id"], job.c.claim == item["token"], job.c.status == "processing"
    )


async def progress(database, item, stage, percent):
    async with database.sessions() as session, session.begin():
        result = await session.execute(
            update(job).where(owns(item)).values(progress=percent, updated_at=func.now())
        )
        if not result.rowcount:
            return False
        if item["status"] != "published":
            await session.execute(
                update(version).where(version.c.id == item["id"]).values(status=stage)
            )
        return True


async def finalize(database, item, blocks, cache, vectors, metrics, settings):
    name, revision = encoder.identity(settings)
    async with database.sessions() as session, session.begin():
        if not await session.scalar(select(job.c.id).where(owns(item)).with_for_update()):
            return False
        v = await session.scalar(
            select(version.c.status).where(version.c.id == item["id"]).with_for_update()
        )
        if v not in ("parsed", "published"):
            raise ValueError("invalid_state")
        # Stable chunk and figure IDs on model-only re-index. Never mutate published text.
        for key, vector in vectors.items():
            if key not in cache:
                statement = upsert(embedding).values(
                    id=uuid4(),
                    fingerprint=key,
                    model=name,
                    revision=revision,
                    dimension=encoder.DIMENSION,
                    embedding=cast(encoder.vector_literal(vector), Vector()),
                )
                await session.execute(
                    statement.on_conflict_do_nothing(index_elements=["fingerprint"])
                )
                cache[key] = await session.scalar(
                    select(embedding.c.id).where(embedding.c.fingerprint == key)
                )
        for pos, block in enumerate(blocks):
            eid = cache[block["fingerprint"]]
            if v == "published":
                await session.execute(
                    update(chunk)
                    .where(chunk.c.id == block["id"], chunk.c.version_id == item["id"])
                    .values(embedding_id=eid)
                )
                continue
            cid = uuid4()
            body = block["text"]
            await session.execute(
                insert(chunk).values(
                    id=cid,
                    version_id=item["id"],
                    embedding_id=eid,
                    position=pos,
                    checksum=encoder.digest(encoder.normalize(body)),
                    section=block["section"],
                    page_start=block["page_start"],
                    page_end=block["page_end"],
                    kind=block["kind"],
                    text=body,
                    warning=block["warnings"],
                    quality=block["quality"],
                    approved=False,
                    lexical=func.to_tsvector("simple", block["section"] + " " + body),
                )
            )
            if block["code"]:
                await session.execute(
                    insert(code).values(
                        id=uuid4(), chunk_id=cid, identifier=encoder.normalize(block["code"])
                    )
                )
            for position, fig in enumerate(block["figures"]):
                await session.execute(
                    insert(figure).values(
                        id=uuid4(),
                        chunk_id=cid,
                        position=position,
                        page=fig["page"],
                        caption=fig["caption"],
                        png=base64.b64decode(fig["png"], validate=True),
                    )
                )
        await session.execute(
            update(version)
            .where(version.c.id == item["id"])
            .values(
                status="published" if v == "published" else "pending_review",
                pipeline=(
                    f"v1:{settings.knowledge_chunk_tokens}:{settings.knowledge_overlap}:"
                    f"{name}:{revision}"
                ),
            )
        )
        await session.execute(
            update(job)
            .where(owns(item))
            .values(
                status="indexed",
                progress=100,
                error=None,
                claim=None,
                lease_until=None,
                updated_at=func.now(),
                metrics=metrics,
            )
        )
        return True


async def process(database, settings, item):
    started = perf_counter()
    if item["status"] == "published":
        async with database.sessions() as session:
            blocks = [
                dict(row)
                for row in (
                    await session.execute(
                        select(chunk.c.id, chunk.c.text, chunk.c.section)
                        .where(chunk.c.version_id == item["id"])
                        .order_by(chunk.c.position)
                    )
                ).mappings()
            ]
    else:
        payload = {
            "filename": item["filename"],
            "content": base64.b64encode(item.pop("content")).decode(),
            "tokens": settings.knowledge_chunk_tokens,
            "overlap": settings.knowledge_overlap,
        }
        blocks = (await child(payload, settings.knowledge_worker_timeout))["blocks"]
    if not 1 <= len(blocks) <= MAX_BLOCKS:
        raise ValueError("chunk_limit")
    if not await progress(database, item, "parsed", 55):
        return False
    parsed = perf_counter()
    passages = {}
    for block in blocks:
        passage = block["section"] + "\n" + block["text"]
        key = encoder.cache_id(settings, passage)
        block["fingerprint"] = key
        passages[key] = passage
    async with database.sessions() as session:
        cache = dict(
            (
                await session.execute(
                    select(embedding.c.fingerprint, embedding.c.id).where(
                        embedding.c.fingerprint.in_(list(passages))
                    )
                )
            )
            .tuples()
            .all()
        )
    missing = {key: body for key, body in passages.items() if key not in cache}
    vectors = {}
    if missing:
        # Only local embeddings. Pass no document images or any other secrets to inference.
        result = await child(
            {
                "texts": list(missing.values()),
                "model": settings.knowledge_embedder,
                "folder": str(settings.knowledge_model_dir),
            },
            settings.knowledge_worker_timeout,
        )
        vectors = dict(zip(missing, result["vectors"], strict=True))
    embedded = perf_counter()
    if not await progress(database, item, "parsed", 85):
        return False
    metrics = {
        "parse_ms": round((parsed - started) * 1000, 2),
        "embedding_ms": round((embedded - parsed) * 1000, 2),
        "reused": len(blocks) - len(vectors),
        "encoded": len(vectors),
        "chunks": len(blocks),
    }
    result = await finalize(database, item, blocks, cache, vectors, metrics, settings)
    if result:
        metrics["processing_ms"] = round((perf_counter() - started) * 1000, 2)
        async with database.sessions() as session, session.begin():
            await session.execute(
                update(job).where(job.c.id == item["job_id"]).values(metrics=metrics)
            )
        logger.info("knowledge_indexed", extra={"event_data": metrics})
    return result


async def run_once(database, settings):
    item = await claim(database, settings)
    if item is None:
        return False
    try:
        await process(database, settings, item)
    except Exception as exc:
        code = "processing_failed"
        retry = (
            isinstance(exc, (TimeoutError, SQLAlchemyError, OSError))
            and item["attempts"] < MAX_ATTEMPTS
        )
        if isinstance(exc, TimeoutError):
            code = "processor_timeout"
        elif isinstance(exc, ValueError) and str(exc) in {
            "invalid_pdf",
            "no_text",
            "unsafe_archive",
            "invalid_docx",
            "ocr_required",
            "ocr_unavailable",
            "invalid_csv",
            "invalid_json",
            "unsupported_format",
            "processor_limit",
            "chunk_limit",
            "oversize",
            "corrupt_document",
            "model_unavailable",
            "invalid_document",
            "invalid_state",
        }:
            code = str(exc)
        status = "queued" if retry else "failed"
        async with database.sessions() as session, session.begin():
            changed = await session.execute(
                update(job)
                .where(owns(item))
                .values(
                    status=status, claim=None, lease_until=None, error=code, updated_at=func.now()
                )
            )
            if changed.rowcount and item["status"] != "published":
                await session.execute(
                    update(version).where(version.c.id == item["id"]).values(status=status)
                )
        logger.warning(
            "knowledge_job_failure",
            extra={"event_data": {"code": code, "attempt": item["attempts"]}},
        )
    return True


async def main(once=False):
    settings = Settings()
    configure_logging(settings.log_level)
    db = Database(DatabaseSettings())
    try:
        while True:
            try:
                processed = await run_once(db, settings)
            except SQLAlchemyError:
                if once:
                    raise
                logger.warning("knowledge_store_unavailable")
                processed = False
            if once:
                return
            await asyncio.sleep(0.1 if processed else 1)
    finally:
        await db.close()


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--once", action="store_true")
    asyncio.run(main(args.parse_args().once))
