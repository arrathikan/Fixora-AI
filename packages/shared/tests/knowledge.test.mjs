import assert from "node:assert/strict";
import test from "node:test";
import { decodeKnowledgeResult } from "../src/knowledge.ts";
import { decodeLiveEvent } from "../src/live.ts";

const id = "114561aa-7ace-4110-8eb4-871c070ea0d2";
const device = { manufacturer: "Fixture", model: "A-01" };
const item = {
  ...device, document_id: id, version_id: id, chunk_id: id, title: "Fixture guide", version: "1",
  section: "Panel", page_start: 2, page_end: 3, source_url: "https://example.org/guide", verified: true,
  excerpt: "Reviewed test excerpt", risk: "maintenance", warning: "Fixture warning",
  figures: [{ id, caption: "Panel illustration", page: 2 }],
};
const result = { ...device, status: "grounded", message: "Reviewed reference", answer: item.excerpt, citations: [item] };
const event = value => JSON.stringify({ v: 1, type: "knowledge_result", result: value });

test("websocket and REST knowledge share a bounded plain-data decoder", () => {
  assert.deepEqual(decodeKnowledgeResult(result), result);
  assert.throws(() => decodeKnowledgeResult({ data: result, error: null }));
  const long = { ...result, answer: null, citations: [{ ...item, excerpt: "தமிழ் ".repeat(1000) }] };
  assert.deepEqual(decodeLiveEvent(event(long)).result, long);
  assert.throws(() => decodeLiveEvent(event({ ...long, extra: "x".repeat(262144) })));
  assert.throws(() => decodeLiveEvent(JSON.stringify({ v: 1, type: "heartbeat", extra: "x".repeat(4096) })));
  assert.throws(() => decodeLiveEvent(event({ ...result, citations: [] })));
  assert.throws(() => decodeKnowledgeResult({ ...result, answer: "Unreviewed advice" }));
});

test("exact device, provenance, warnings, URLs, figures and review permissions fail closed", () => {
  for (const change of [
    { manufacturer: "Other" }, { model: "A01" }, { verified: false }, { risk: "restricted" },
    { page_end: 1 }, { page_start: 0 }, { chunk_id: "../other" }, { warning: null },
    { source_url: "javascript:alert(1)" }, { source_url: "https://user:secret@example.org/" },
    { figures: [{ id: "../secret", page: null, caption: "Diagram" }] }, { section: "\u202eFake" },
  ]) assert.throws(() => decodeKnowledgeResult({ ...result, citations: [{ ...item, ...change }] }));
  assert.throws(() => decodeKnowledgeResult({ ...result, citations: [item, item] }));
});

test("all abstentions exclude answers and procedures", () => {
  for (const status of ["unsupported_device", "insufficient_evidence", "safety_stop", "unavailable", "confirm_code"]) {
    const stop = { ...device, status, message: "No guidance", answer: null, citations: [] };
    assert.deepEqual(decodeKnowledgeResult(stop), stop);
    assert.throws(() => decodeKnowledgeResult({ ...stop, citations: [item] }));
    assert.throws(() => decodeKnowledgeResult({ ...stop, answer: "Unreviewed response" }));
  }
});
