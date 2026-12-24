"""Controlled publication and device-scoped evidence endpoints."""

import asyncio
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import AuthenticatedUser, require_roles
from app.auth.tokens import Identity
from app.db.session import get_session
from app.knowledge import library, retrieval
from app.knowledge.contracts import MAX_BODY, Review, Search, Upload
from app.knowledge.tables import figure, job, version
from app.schemas.system import SuccessResponse
from app.services.devices import owner_transaction, require_device

router = APIRouter(prefix="/api/v1", tags=["Repair knowledge"])
Admin = Annotated[Identity, Depends(require_roles("admin"))]
Session = Annotated[AsyncSession, Depends(get_session)]
Limit = Annotated[int, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0, le=100000)]
ADMIN = "/admin/knowledge/documents"


def result(request: Request, response: Response, data):
    response.headers["Cache-Control"] = "private, no-store"
    return SuccessResponse(data=data, request_id=request.state.request_id)


@router.post(ADMIN, status_code=201)
async def upload_document(request: Request, response: Response, identity: Admin, session: Session):
    if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
        raise HTTPException(415)
    request.app.state.knowledge_upload_limiter.check(identity.subject)
    async with owner_transaction(request, session, identity) as owner:
        # Authorize before reading any untrusted bytes, even with chunked uploads.
        raw = bytearray()
        async with asyncio.timeout(30):
            async for part in request.stream():
                if len(part) + len(raw) > MAX_BODY:
                    raise HTTPException(413)
                raw.extend(part)
        try:
            data = Upload.model_validate_json(raw)
        except ValidationError:
            raise HTTPException(422) from None
        vid = await library.upload(session, owner, data)
        return result(request, response, await library.get_item(session, vid))


@router.get(ADMIN)
async def list_documents(
    request: Request,
    response: Response,
    identity: Admin,
    session: Session,
    limit: Limit = 20,
    offset: Offset = 0,
):
    async with owner_transaction(request, session, identity):
        rows = (
            (
                await session.execute(
                    library.listing()
                    .order_by(version.c.ingested_at.desc(), version.c.id.desc())
                    .limit(limit)
                    .offset(offset)
                )
            )
            .mappings()
            .all()
        )
        total = await session.scalar(select(func.count()).select_from(version))
        return result(
            request,
            response,
            dict(items=[dict(r) for r in rows], total=total, limit=limit, offset=offset),
        )


@router.get(ADMIN + "/{version_id}")
async def read_document(
    request: Request, response: Response, identity: Admin, session: Session, version_id: UUID
):
    async with owner_transaction(request, session, identity):
        return result(request, response, await library.get_item(session, version_id, preview=True))


@router.get("/admin/knowledge/jobs/{job_id}")
async def read_job(
    request: Request, response: Response, identity: Admin, session: Session, job_id: UUID
):
    async with owner_transaction(request, session, identity):
        data = (
            (
                await session.execute(
                    select(*[c for c in job.c if c.name != "claim"]).where(job.c.id == job_id)
                )
            )
            .mappings()
            .first()
        )
        if not data:
            raise HTTPException(404)
        return result(request, response, dict(data))


@router.post(ADMIN + "/{version_id}/review")
async def review_document(
    request: Request,
    response: Response,
    identity: Admin,
    session: Session,
    version_id: UUID,
    data: Review,
):
    async with owner_transaction(request, session, identity) as owner:
        return result(
            request, response, await library.change(session, version_id, owner, "review", data)
        )


def transition(action: str):
    async def apply(
        request: Request, response: Response, identity: Admin, session: Session, version_id: UUID
    ):
        async with owner_transaction(request, session, identity) as owner:
            return result(
                request, response, await library.change(session, version_id, owner, action)
            )

    router.add_api_route(
        ADMIN + "/{version_id}/" + action,
        apply,
        methods=["POST"],
        name=action + "_knowledge_document",
    )


for operation in ("archive", "publish", "reindex"):
    transition(operation)


def image(png: bytes | None):
    if not png or not png.startswith(b"\x89PNG\r\n\x1a\n"):
        raise HTTPException(404)
    return Response(
        content=png,
        media_type="image/png",
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "Referrer-Policy": "no-referrer",
            "Content-Disposition": 'inline; filename="reference.png"',
        },
    )


@router.get("/admin/knowledge/figures/{figure_id}")
async def preview_figure(request: Request, identity: Admin, session: Session, figure_id: UUID):
    async with owner_transaction(request, session, identity):
        return image(await session.scalar(select(figure.c.png).where(figure.c.id == figure_id)))


@router.get("/knowledge/figures/{figure_id}")
async def public_figure(
    request: Request, identity: AuthenticatedUser, session: Session, figure_id: UUID
):
    async with owner_transaction(request, session, identity) as owner:
        return image(await retrieval.read_figure(session, owner, figure_id))


@router.post("/knowledge/search")
async def search_knowledge(
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    data: Search,
):
    request.app.state.knowledge_search_limiter.check(identity.subject)
    config = request.app.state.settings
    try:
        async with asyncio.timeout(config.knowledge_query_timeout):
            async with owner_transaction(request, session, identity) as owner:
                device = await require_device(session, owner, data.device_id)
                evidence = await retrieval.search(session, device, data, config)
        return result(request, response, evidence)
    except TimeoutError:
        raise HTTPException(503) from None


@router.get("/knowledge/supported-devices")
async def supported(
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    limit: Limit = 20,
    offset: Offset = 0,
):
    async with owner_transaction(request, session, identity):
        registry = retrieval.published_scope().distinct().subquery()
        items = (
            (
                await session.execute(
                    select(registry).order_by(*registry.c).limit(limit).offset(offset)
                )
            )
            .mappings()
            .all()
        )
        total = await session.scalar(select(func.count()).select_from(registry))
        return result(
            request,
            response,
            dict(items=[dict(r) for r in items], total=total, limit=limit, offset=offset),
        )


@router.get("/devices/{device_id}/knowledge-coverage")
async def coverage(
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    device_id: UUID,
):
    async with owner_transaction(request, session, identity) as owner:
        device = await require_device(session, owner, device_id)
        rows = (
            (await session.execute(retrieval.published_scope(device).distinct().limit(100)))
            .mappings()
            .all()
        )
        return result(
            request, response, {"supported": bool(rows), "items": [dict(r) for r in rows]}
        )


@router.get("/knowledge/documents/{version_id}")
async def approved_excerpt(
    request: Request,
    response: Response,
    identity: AuthenticatedUser,
    session: Session,
    version_id: UUID,
    device_id: UUID,
    chunk_id: UUID,
):
    async with owner_transaction(request, session, identity) as owner:
        device = await require_device(session, owner, device_id)
        row = await retrieval.excerpt(session, device, version_id, chunk_id)
        if not row:
            raise HTTPException(404)
        return result(request, response, row)
