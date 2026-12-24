"""Exact metadata predicates precede both retrieval branches and every evidence read."""

import re
from collections import defaultdict
from dataclasses import dataclass
from time import perf_counter

from sqlalchemy import Float, cast, func, literal_column, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.knowledge import embeddings, policy
from app.knowledge.contracts import Search
from app.knowledge.embeddings import normalize
from app.knowledge.schema_v1 import Vector
from app.knowledge.tables import chunk, code, document, embedding, figure, scope, source, version
from app.models.device import Device
from app.repositories.devices import model_match

PUBLISHED = (
    version.c.status == "published",
    version.c.review_status == "approved",
    version.c.risk.in_(["information", "maintenance"]),
    source.c.permission_confirmed,
)
APPROVED = (*PUBLISHED, chunk.c.approved.is_(True))
EVIDENCE = (
    document.join(version)
    .join(source)
    .join(scope, scope.c.version_id == version.c.id)
    .join(chunk, chunk.c.version_id == version.c.id)
)
MESSAGES = {
    "unsupported_device": (
        "No published reference matches this exact device and variant. Check its model label."
    ),
    "safety_stop": (
        "Stop troubleshooting. Keep away from hazards and contact a qualified technician."
    ),
    "insufficient_evidence": (
        "There is insufficient reviewed evidence for this question. "
        "Check the model and describe the visible symptom."
    ),
    "grounded": (
        "Reviewed source excerpt for this registered model. A physical fault is unconfirmed."
    ),
    "confirm_code": (
        "Confirm the complete code exactly as displayed, including "
        "punctuation, in the typed code field."
    ),
    "unavailable": "Evidence lookup is temporarily unavailable. Pause troubleshooting.",
}
TRANSLATIONS = {
    "ta": {
        "unsupported_device": ("இந்த மாதிரிக்கு சரிபார்க்கப்பட்ட ஆதாரம் இல்லை. மாதிரி எண்ணைச் சரிபார்க்கவும்."),
        "safety_stop": (
            "செயல்பாட்டை நிறுத்துங்கள். ஆபத்திலிருந்து விலகி தகுதியான தொழில்நுட்ப நிபுணரை அணுகவும்."
        ),
        "insufficient_evidence": (
            "போதிய ஆதாரம் இல்லை. மாதிரியையும் தெரியும் அறிகுறியையும் உறுதிப்படுத்தவும்."
        ),
        "grounded": "சரிபார்க்கப்பட்ட ஆவணப் பகுதி. சாதனக் கோளாறு உறுதி செய்யப்படவில்லை.",
        "confirm_code": "திரையில் உள்ள முழுக் குறியீட்டையும் உறுதிப்படுத்தவும்.",
        "unavailable": "தேடல் தற்காலிகமாகக் கிடைக்கவில்லை. செயல்பாட்டை நிறுத்துங்கள்.",
    },
    "si": {
        "unsupported_device": "මෙම මාදිලියට අනුමත මූලාශ්‍ර නැත. මාදිලිය පරීක්ෂා කරන්න.",
        "safety_stop": "ක්‍රියාව නවත්වන්න. අවදානම්වලින් ඈත් වී සුදුසුකම් ලත් කාර්මිකයෙකු අමතන්න.",
        "insufficient_evidence": ("ප්\u200dරමාණවත් සාක්ෂි නැත. මාදිලිය සහ දක්නට ලැබෙන ලක්ෂණ තහවුරු කරන්න."),
        "grounded": "සමාලෝචිත ලේඛන කොටසකි. දෝෂයක් තහවුරු වී නැත.",
        "confirm_code": "තිරයේ දැක්වෙන සම්පූර්ණ කේතය තහවුරු කරන්න.",
        "unavailable": "සෙවීම තාවකාලිකව අක්‍රියයි. ක්‍රියාව නවත්වන්න.",
    },
}


def outcome(device, status, language="en", citations=None):
    citations = citations or []
    return dict(
        status=status,
        message=TRANSLATIONS.get(language, MESSAGES)[status],
        manufacturer=getattr(device, "manufacturer", "Unknown"),
        model=getattr(device, "model", "Unknown"),
        answer=citations[0]["excerpt"] if citations else None,
        citations=citations,
    )


def exact(device):
    return (
        scope.c.category == device.category,
        scope.c.manufacturer == normalize(device.manufacturer),
        scope.c.model == normalize(device.model),
        scope.c.variant == normalize(device.variant or ""),
    )


def published_scope(device=None):
    stmt = (
        select(
            scope.c.category,
            document.c.manufacturer,
            scope.c.model,
            document.c.variant,
            document.c.region,
            document.c.language,
            document.c.kind,
        )
        .select_from(EVIDENCE)
        .where(*APPROVED)
    )
    return stmt.where(*exact(device)) if device is not None else stmt


def evidence_columns():
    return (
        chunk.c.id.label("chunk_id"),
        version.c.id.label("version_id"),
        document.c.id.label("document_id"),
        document.c.title,
        document.c.manufacturer,
        document.c.model,
        document.c.kind,
        version.c.version,
        source.c.source_url,
        source.c.source_type,
        chunk.c.section,
        chunk.c.page_start,
        chunk.c.page_end,
        chunk.c.text,
        chunk.c.checksum,
        chunk.c.warning.label("local_warning"),
        version.c.warning,
        version.c.risk,
        version.c.published_at,
        chunk.c.quality,
    )


def allowed(item):
    return (
        item["risk"] in ("information", "maintenance")
        and (item["risk"] != "maintenance" or bool(item["warning"]))
        and policy.release_allowed(
            item["text"], item["section"], item["title"], item["local_warning"], item["warning"]
        )
    )


async def citation(session, device, item):
    figures = (
        await session.execute(
            select(figure.c.id, figure.c.caption, figure.c.page)
            .where(figure.c.chunk_id == item["chunk_id"])
            .order_by(figure.c.position)
            .limit(8)
        )
    ).mappings()
    refs = [dict(f) for f in figures if policy.release_allowed(f["caption"])]
    warnings = list(dict.fromkeys(w for w in (item["warning"], item["local_warning"]) if w))
    return {
        k: item[k]
        for k in (
            "document_id",
            "version_id",
            "chunk_id",
            "title",
            "section",
            "page_start",
            "page_end",
            "version",
            "source_url",
            "risk",
        )
    } | {
        "manufacturer": device.manufacturer,
        "model": device.model,
        "verified": True,
        "excerpt": item["text"],
        "figures": refs,
        "warning": "\n".join(warnings) or None,
        "source_type": item["source_type"],
        "document_model": item["model"],
        "quality": item["quality"],
    }


async def excerpt(session, device, vid, cid):
    item = (
        (
            await session.execute(
                select(*evidence_columns())
                .select_from(EVIDENCE)
                .where(*APPROVED, *exact(device), version.c.id == vid, chunk.c.id == cid)
            )
        )
        .mappings()
        .first()
    )
    if (
        item
        and allowed(item)
        and await model_match(session, device) not in ("withdrawn", "ambiguous")
    ):
        return await citation(session, device, item)
    return None


async def read_figure(session, owner, fid):
    item = (
        (
            await session.execute(
                select(*evidence_columns(), figure.c.caption)
                .select_from(EVIDENCE.join(figure))
                .where(*APPROVED, figure.c.id == fid)
            )
        )
        .mappings()
        .first()
    )
    if not item or not allowed(item) or not policy.release_allowed(item["caption"]):
        return None
    # A guessed figure UUID alone does not authorize access. Recheck a matching owned device.
    rows = (
        await session.scalars(
            select(Device).where(
                Device.owner_id == owner,
                Device.category
                == (
                    select(document.c.category)
                    .where(document.c.id == item["document_id"])
                    .scalar_subquery()
                ),
            )
        )
    ).all()
    for device in rows:
        if await session.scalar(
            select(scope.c.id).where(*exact(device), scope.c.version_id == item["version_id"])
        ) and await model_match(session, device) not in ("withdrawn", "ambiguous"):
            return await session.scalar(
                select(figure.c.png)
                .join_from(figure, chunk)
                .join(version)
                .where(
                    figure.c.id == fid,
                    chunk.c.approved,
                    version.c.status == "published",
                    version.c.review_status == "approved",
                )
            )
    return None


def reciprocal(lists, k=60):
    """Weighted ranks only, never interpret raw cosine as diagnosis confidence."""
    scores = defaultdict(float)
    for ranked in lists:
        for position, cid in enumerate(dict.fromkeys(ranked), 1):
            scores[cid] += 1 / (k + position)
    return sorted(scores, key=lambda cid: (-scores[cid], str(cid)))


def anchors(query, device):
    terms = policy.keywords(query) - set(
        embeddings.words(device.manufacturer + " " + device.model + " " + (device.variant or ""))
    )
    return terms - {
        "please",
        "manual",
        "model",
        "diagram",
        "diagramme",
        "part",
        "error",
        "code",
        "device",
        "printer",
        "monitor",
        "keyboard",
        "mouse",
        "does",
        "what",
        "which",
        "many",
        "each",
        "have",
        "use",
        "used",
        "location",
        "purpose",
        "function",
        "indicate",
        "indicates",
        "official",
        "raspberry",
        "supports",
        "explain",
        "meaning",
        "number",
        "label",
        "button's",
    }


def rerank(ids, rows, query_terms, identifier, enabled=True):
    """Bounded evidence reranking using section coverage, error specificity and source trust."""
    weights = {"manufacturer": 3, "technician": 2, "third_party": 1}

    def key(cid):
        item = rows[cid]
        body = set(embeddings.words(item["text"]))
        section = set(embeddings.words(item["section"]))
        hits = len(query_terms & body)
        in_heading = len(query_terms & section)
        return (
            bool(identifier),
            hits + in_heading,
            weights[item["source_type"]],
            item["quality"] == "native",
            -len(body),
        )

    return sorted(ids, key=key, reverse=True) if enabled else ids


@dataclass
class Trace:
    """Evaluation-only rankings. Never included in the API or logs."""

    rankings: dict
    timings: dict


async def search(
    session: AsyncSession,
    device: Device,
    data: Search,
    settings: Settings,
    *,
    spoken=False,
    trace: Trace | None = None,
):
    start = perf_counter()

    def result(status, citations=None):
        if trace:
            trace.timings["total_ms"] = (perf_counter() - start) * 1000
        return outcome(device, status, data.language, citations)

    why, identifier = policy.preflight(data.query, device.model, data.error_code, spoken=spoken)
    if why:
        return result(why)
    if await model_match(session, device) in ("withdrawn", "ambiguous"):
        return result("unsupported_device")
    filters = (
        *exact(device),
        scope.c.region == normalize(data.region),
        document.c.language == data.language,
    )
    if not await session.scalar(
        select(chunk.c.id).select_from(EVIDENCE).where(*APPROVED, *filters).limit(1)
    ):
        return result("unsupported_device")
    terms = anchors(data.query, device)
    if not terms and not identifier:
        return result("insufficient_evidence")
    if data.intent != "any":
        filters += ((document.c.kind == data.intent) | (chunk.c.kind == data.intent),)
    if identifier:
        filters += (
            select(code.c.id)
            .where(code.c.chunk_id == chunk.c.id, code.c.identifier == identifier)
            .exists(),
        )
    elif data.intent == "error":
        return result("confirm_code")
    name, rev = embeddings.identity(settings)
    filters += (
        embedding.c.model == name,
        embedding.c.revision == rev,
        embedding.c.dimension == embeddings.DIMENSION,
    )
    eligible = EVIDENCE.join(embedding, embedding.c.id == chunk.c.embedding_id)
    base = select(*evidence_columns()).select_from(eligible).where(*APPROVED, *filters)
    query = normalize(data.query + " " + (identifier or ""))
    try:
        vector = await embeddings.query_vector(settings, query)
    except (TimeoutError, OSError, ValueError, RuntimeError, ImportError):
        return result("unavailable")
    encoded = perf_counter()
    distance = embedding.c.embedding.op("OPERATOR(extensions.<=>)", return_type=Float())(
        cast(vector, Vector())
    )
    limit = settings.knowledge_candidates
    dense = (
        (
            await session.execute(
                base.add_columns(distance.label("distance"))
                .order_by(distance, chunk.c.id)
                .limit(limit)
            )
        )
        .mappings()
        .all()
    )
    scored = perf_counter()
    # The tsquery is bound data assembled from normalized word tokens only.
    config = literal_column("'simple'::regconfig")
    query_words = [w for w in sorted(terms) if re.fullmatch(r"[\w\u0b80-\u0bff\u0d80-\u0dff]+", w)][
        :28
    ]
    ts = (
        func.to_tsquery(config, " | ".join(query_words))
        if query_words
        else func.plainto_tsquery(config, query)
    )
    lexical = chunk.c.lexical.op("@@")(ts)
    if identifier:
        lexical = or_(
            lexical,
            select(code.c.id)
            .where(code.c.chunk_id == chunk.c.id, code.c.identifier == identifier)
            .exists(),
        )
    keyword = (
        (
            await session.execute(
                base.where(lexical)
                .order_by(func.ts_rank_cd(chunk.c.lexical, ts).desc(), chunk.c.id)
                .limit(limit)
            )
        )
        .mappings()
        .all()
    )
    looked = perf_counter()
    docs = {x["chunk_id"]: x for x in [*keyword, *dense]}
    semantic_ids = [x["chunk_id"] for x in dense]
    lexical_ids = [x["chunk_id"] for x in keyword]
    fused = reciprocal([semantic_ids, lexical_ids], settings.knowledge_rrf_k)
    top = fused[:limit]
    reranked = rerank(top, docs, terms, identifier, settings.knowledge_rerank)
    if trace:
        trace.rankings.update(
            vector=semantic_ids, keyword=lexical_ids, hybrid=fused, reranked=reranked
        )
        trace.timings.update(
            embedding_ms=(encoded - start) * 1000,
            vector_ms=(scored - encoded) * 1000,
            keyword_ms=(looked - scored) * 1000,
            rerank_ms=(perf_counter() - looked) * 1000,
        )
    if not reranked:
        return result("insufficient_evidence")
    if identifier and len({normalize(r["text"]) for r in docs.values()}) > 1:
        return result("insufficient_evidence")
    chosen = []
    seen = set()
    for cid in reranked:
        row = docs[cid]
        if not allowed(row):
            continue
        # No release based only on a high embedding rank. Require matching evidence words,
        # an explicit code row or a controlled gloss for a known component synonym.
        content = normalize(row["section"] + " " + row["text"])
        aliases = embeddings.CONCEPTS
        tokens = {aliases.get(t, t) for t in embeddings.words(content)}
        meaningful = {aliases.get(t, t) for t in terms}
        shared = meaningful & tokens
        if not identifier and (not shared or len(shared) / len(meaningful) < 0.34):
            continue
        if row["checksum"] in seen:
            continue
        seen.add(row["checksum"])
        chosen.append(await citation(session, device, row))
        if len(chosen) >= settings.knowledge_results:
            break
    if not chosen:
        return result("insufficient_evidence")
    return result("grounded", chosen)
