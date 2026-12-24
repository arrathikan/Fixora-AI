"""Private source lifecycle. Publication is an explicit transaction disjoint from indexing."""

import hashlib
import json
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import delete, func, insert, select, update
from sqlalchemy.dialects.postgresql import insert as upsert
from sqlalchemy.exc import IntegrityError

from app.knowledge.contracts import Review, Upload
from app.knowledge.embeddings import digest, normalize
from app.knowledge.tables import (
    chunk,
    code,
    document,
    figure,
    job,
    review,
    scope,
    source,
    version,
)


async def enqueue(session, vid):
    await session.execute(
        insert(job).values(id=uuid4(), version_id=vid, status="queued", progress=0, attempts=0)
    )


async def upload(session, owner_id: UUID, data: Upload):
    try:
        raw = data.decode()
    except ValueError:
        raise HTTPException(422) from None
    checksum = hashlib.sha256(raw).hexdigest()
    attributes = data.model_dump(include=set(document.c.keys()))
    key = digest(
        json.dumps(
            [normalize(str(attributes[k] or "")) for k in sorted(attributes)], ensure_ascii=False
        )
    )
    await session.execute(
        upsert(document)
        .values(id=uuid4(), identity=key, **attributes)
        .on_conflict_do_nothing(index_elements=["identity"])
    )
    did = await session.scalar(
        select(document.c.id).where(document.c.identity == key).with_for_update()
    )
    old = (
        await session.execute(
            select(version.c.id, version.c.checksum, version.c.version).where(
                version.c.document_id == did,
                (version.c.checksum == checksum) | (version.c.version == data.version),
            )
        )
    ).first()
    if old:
        if old.checksum == checksum and old.version == data.version:
            return old.id
        raise HTTPException(409)
    sid, vid = uuid4(), uuid4()
    await session.execute(
        insert(source).values(id=sid, **data.model_dump(include=set(source.c.keys())))
    )
    try:
        await session.execute(
            insert(version).values(
                id=vid,
                document_id=did,
                source_id=sid,
                uploader_id=owner_id,
                version=data.version,
                filename=data.filename,
                content=raw,
                checksum=checksum,
                publication_date=data.publication_date,
                status="queued",
                review_status="pending",
            )
        )
    except IntegrityError:
        raise HTTPException(409) from None
    for model in data.models:
        await session.execute(
            insert(scope).values(
                id=uuid4(),
                version_id=vid,
                category=data.category,
                manufacturer=normalize(data.manufacturer),
                model=normalize(model),
                variant=normalize(data.variant or ""),
                region=normalize(data.region),
            )
        )
    await enqueue(session, vid)
    return vid


def listing():
    recent = (
        select(job.c.id)
        .where(job.c.version_id == version.c.id)
        .order_by(job.c.created_at.desc(), job.c.id.desc())
        .limit(1)
        .correlate(version)
        .scalar_subquery()
    )
    return select(
        document.c.id.label("document_id"),
        version.c.id.label("version_id"),
        *[c for c in document.c if c.name not in ("id", "identity")],
        *[c for c in version.c if c.name not in ("id", "content", "document_id", "uploader_id")],
        *[c for c in source.c if c.name != "id"],
        job.c.id.label("job_id"),
        job.c.status.label("job_status"),
        job.c.progress,
        job.c.error,
        job.c.attempts,
        job.c.metrics,
    ).select_from(document.join(version).join(source).join(job, job.c.id == recent))


async def get_item(session, vid, *, preview=False):
    row = (await session.execute(listing().where(version.c.id == vid))).mappings().first()
    if not row:
        raise HTTPException(404)
    result = dict(row)
    if preview:
        result["compatible_models"] = list(
            await session.scalars(
                select(scope.c.model).where(
                    scope.c.version_id == vid, scope.c.model != normalize(row["model"])
                )
            )
        )
        chunks = (
            await session.execute(
                select(*[c for c in chunk.c if c.name not in ("lexical", "embedding_id")])
                .where(chunk.c.version_id == vid)
                .order_by(chunk.c.position)
            )
        ).mappings()
        result["chunks"] = [dict(c, figures=[]) for c in chunks]
        mapping = {c["id"]: c for c in result["chunks"]}
        for fig in (
            await session.execute(
                select(figure.c.chunk_id, figure.c.id, figure.c.caption, figure.c.page)
                .where(figure.c.chunk_id.in_(mapping.keys()))
                .order_by(figure.c.position)
            )
        ).mappings():
            mapping[fig["chunk_id"]]["figures"].append(
                {k: fig[k] for k in ("id", "caption", "page")}
            )
        result["reviews"] = (
            (
                await session.execute(
                    select(
                        review.c.decision, review.c.created_at, review.c.notes, review.c.selection
                    )
                    .where(review.c.version_id == vid)
                    .order_by(review.c.created_at.desc())
                    .limit(20)
                )
            )
            .mappings()
            .all()
        )
    if preview:
        result["reviews"] = [dict(r) for r in result["reviews"]]
    return result


async def change(session, vid, owner, action, decision: Review | None = None):
    # Serialize all reviewers of one document using a common lock. Check the state again
    # under the lock, then archive the predecessor and publish in a single transaction.
    did = await session.scalar(select(version.c.document_id).where(version.c.id == vid))
    if not did:
        raise HTTPException(404)
    await session.scalar(select(document.c.id).where(document.c.id == did).with_for_update())
    item = (
        await session.execute(
            select(
                version.c.status,
                version.c.review_status,
                version.c.risk,
                version.c.published_at,
                version.c.ingested_at,
            )
            .where(version.c.id == vid)
            .with_for_update()
        )
    ).one()
    running = await session.scalar(
        select(job.c.id).where(job.c.version_id == vid, job.c.status.in_(["queued", "processing"]))
    )
    if running:
        raise HTTPException(409)
    selection = []
    notes = action
    if action == "review" and decision:
        if item.status != "pending_review":
            raise HTTPException(409)
        ids = set(decision.approved_chunk_ids)
        rows = (
            await session.execute(
                select(chunk.c.id, chunk.c.text, chunk.c.warning, chunk.c.section).where(
                    chunk.c.version_id == vid, chunk.c.id.in_(ids)
                )
            )
        ).all()
        if len(rows) != len(ids) or len(ids) != len(decision.approved_chunk_ids):
            raise HTTPException(422)
        from app.knowledge.policy import release_allowed

        if decision.risk in ("information", "maintenance") and any(
            not release_allowed(r.text, r.section, r.warning, decision.warning) for r in rows
        ):
            raise HTTPException(422)
        await session.execute(
            update(chunk).where(chunk.c.version_id == vid).values(approved=chunk.c.id.in_(ids))
        )
        approving = decision.decision == "approve"
        await session.execute(
            update(version)
            .where(version.c.id == vid)
            .values(
                review_status="approved" if approving else "rejected",
                risk=decision.risk,
                warning=decision.warning,
            )
        )
        action = decision.decision
        selection = sorted(str(cid) for cid in ids)
        notes = decision.notes
    elif action == "publish":
        if (
            item.status != "pending_review"
            or item.review_status != "approved"
            or item.risk not in ("information", "maintenance")
        ):
            raise HTTPException(409)
        if not await session.scalar(
            select(chunk.c.id).where(chunk.c.version_id == vid, chunk.c.approved).limit(1)
        ):
            raise HTTPException(409)
        newer = await session.scalar(
            select(version.c.id)
            .where(
                version.c.document_id == did,
                version.c.published_at.is_not(None),
                version.c.ingested_at >= item.ingested_at,
            )
            .limit(1)
        )
        if newer:
            raise HTTPException(409)
        await session.execute(
            update(version)
            .where(version.c.document_id == did, version.c.status == "published")
            .values(status="archived")
        )
        await session.execute(
            update(version)
            .where(version.c.id == vid)
            .values(status="published", published_at=func.now())
        )
    elif action == "archive":
        if item.status not in ("pending_review", "published", "failed"):
            raise HTTPException(409)
        await session.execute(update(version).where(version.c.id == vid).values(status="archived"))
    elif action == "reindex":
        if item.status not in ("pending_review", "failed", "published"):
            raise HTTPException(409)
        if item.status != "published":
            ids = select(chunk.c.id).where(chunk.c.version_id == vid)
            for table in (figure, code):
                await session.execute(delete(table).where(table.c.chunk_id.in_(ids)))
            await session.execute(delete(chunk).where(chunk.c.version_id == vid))
            await session.execute(
                update(version)
                .where(version.c.id == vid)
                .values(status="queued", review_status="pending", risk=None, warning=None)
            )
        await enqueue(session, vid)
    else:
        raise HTTPException(409)
    await session.execute(
        insert(review).values(
            id=uuid4(),
            version_id=vid,
            reviewer_id=owner,
            decision=action,
            notes=notes,
            selection=selection,
        )
    )
    return await get_item(session, vid, preview=True)
