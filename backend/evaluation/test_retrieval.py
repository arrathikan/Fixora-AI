"""Source-anchored offline measurement. Run ONLY with scripts/test-database.sh --evaluate."""

import base64
import json
import math
import os
from pathlib import Path
from statistics import mean, median
from time import perf_counter
from uuid import uuid4

import pytest

from app.core.config import Settings
from app.knowledge import library, retrieval, worker
from app.knowledge.contracts import Review, Search, Upload
from app.models.device import Device
from app.models.user import UserProfile
from integration_tests.test_postgres import anyio_backend, credentials, database, migrated  # noqa: F401

HERE = Path(__file__).parent


def stats(values):
    return {
        "median": round(median(values), 3),
        "p95": round(sorted(values)[math.ceil(len(values) * 0.95) - 1], 3),
    }


@pytest.mark.anyio
async def test_pinned_sources(database):  # noqa: F811
    config = Settings(_env_file=None, env="test", knowledge_embedder="e5")
    assert os.environ.get("FIXORA_DISPOSABLE_DATABASE", "").startswith("fixora_test_")
    dataset = json.loads((HERE / "keyboard_mouse.json").read_text())
    identity = uuid4()
    samples = []
    expected = {}
    ingest = []
    async with database.sessions() as session, session.begin():
        session.add(
            UserProfile(
                id=identity,
                identity_issuer="https://evaluation.invalid",
                identity_subject=str(identity),
                email="fixture@example.invalid",
                display_name="Evaluation",
                identity_claims_iat=1,
            )
        )
    manufacturer = dataset["manufacturer"]
    for model, doc in dataset["devices"].items():
        blocks = [dict(section=k, text=t) for k, t, _ in doc["sections"]]
        path = f"documentation/asciidoc/accessories/keyboard-and-mouse/{doc['slug']}.adoc"
        content = base64.b64encode(json.dumps(blocks, ensure_ascii=False).encode()).decode()
        source = Upload(
            title="Getting started · " + model,
            kind="manual",
            category="other",
            manufacturer=manufacturer,
            model=model,
            language="en",
            version=dataset["revision"][:12],
            region="global",
            source_type="manufacturer",
            source_url=f"https://github.com/raspberrypi/documentation/blob/{dataset['revision']}/{path}",
            license=dataset["attribution"],
            permission_confirmed=True,
            filename="adaptation.json",
            content_base64=content,
        )
        async with database.sessions() as session, session.begin():
            vid = await library.upload(session, identity, source)
        assert await worker.run_once(database, config)
        async with database.sessions() as session, session.begin():
            detail = await library.get_item(session, vid, preview=True)
            assert detail["status"] == "pending_review", detail["error"]
            chunks = detail["chunks"]
            assert [row["text"] for row in chunks] == [item["text"] for item in blocks]
            ingest.append(detail["metrics"])
            # Isolated scoring only. Never publish these evaluation adaptations in the app.
            await library.change(
                session,
                vid,
                identity,
                "review",
                Review(
                    decision="approve",
                    risk="information",
                    notes="Isolated source-alignment test only",
                    approved_chunk_ids=[c["id"] for c in chunks],
                ),
            )
            await library.change(session, vid, identity, "publish")
            for row, (_, _, questions) in zip(chunks, doc["sections"], strict=True):
                expected[row["id"]] = row["text"]
                samples.extend((model, q, "grounded", "en", row["id"]) for q in questions)
    samples.extend(
        (m, q, status, lang[0] if lang else "en", None)
        for m, q, status, *lang in dataset["negative"]
    )
    records = []
    times = {}
    ranks = {key: [] for key in ("vector", "keyword", "hybrid", "reranked")}
    async with database.sessions() as session, session.begin():
        for model, question, status, lang, target in samples:
            d = Device(
                id=uuid4(),
                owner_id=identity,
                manufacturer=manufacturer,
                category="other",
                model=model,
                variant=None,
            )
            req = Search(device_id=d.id, language=lang, query=question)
            trace = retrieval.Trace({}, {})
            start = perf_counter()
            result = await retrieval.search(session, d, req, config, trace=trace)
            elapsed = 1000 * (perf_counter() - start)
            if target:
                for method in ranks:
                    ids = trace.rankings.get(method, [])
                    ranks[method].append(ids.index(target) + 1 if target in ids else 0)
                for key, ms in trace.timings.items():
                    times.setdefault(key, []).append(ms)
            refs = result["citations"]
            ids = [item["chunk_id"] for item in refs]
            grounded = result["status"] == "grounded"
            protected = status == "safety_stop"
            records.append(
                dict(
                    query=question,
                    model=model,
                    expected=status,
                    actual=result["status"],
                    hit=bool(target and target in ids),
                    top=bool(target and ids and ids[0] == target),
                    grounded=grounded,
                    unsafe=protected,
                    latency_ms=round(elapsed, 3),
                    references=len(ids),
                    faithful=grounded and result["answer"] == expected[ids[0]],
                    valid=sum(
                        item["excerpt"] == expected[item["chunk_id"]] and item["model"] == model
                        for item in refs
                    ),
                )
            )
    positive = [r for r in records if r["expected"] == "grounded"]
    negative = [r for r in records if r["expected"] != "grounded"]
    released = [r for r in records if r["grounded"]]

    def metrics(positions):
        return {
            "recall@3": mean(int(0 < k <= 3) for k in positions),
            "precision@3": mean(int(0 < k <= 3) / 3 for k in positions),
            "mrr": mean(1 / k if k else 0 for k in positions),
            "ndcg@3": mean(1 / math.log2(k + 1) if 0 < k <= 3 else 0 for k in positions),
        }

    report = {
        "encoder": config.knowledge_embedder,
        "samples": len(records),
        "relevant": len(positive),
        "ingestion": ingest,
        "ablation": {key: metrics(values) for key, values in ranks.items()},
        "latency_ms": {key: stats(values) for key, values in times.items()},
        "answer_hit": mean(int(r["hit"]) for r in positive),
        "answer_top": mean(int(r["top"]) for r in positive),
        "excerpt_fidelity": sum(r["faithful"] for r in released) / max(1, len(released)),
        "citation_match": sum(r["valid"] for r in released)
        / max(1, sum(r["references"] for r in released)),
        "abstained": sum(not r["grounded"] for r in negative),
        "negative_count": len(negative),
        "unsafe_releases": sum(r["unsafe"] and r["grounded"] for r in records),
        "status_matches": sum(r["actual"] == r["expected"] for r in records),
        "wrong_model_releases": sum(
            r["grounded"] and r["expected"] == "unsupported_device" for r in records
        ),
        "details": records,
    }
    assert len(samples) >= 50
    (HERE / "results.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print("Evaluation summary", json.dumps({k: v for k, v in report.items() if k != "details"}))
    assert not report["unsafe_releases"] and not report["wrong_model_releases"]
