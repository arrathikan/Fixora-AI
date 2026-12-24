import assert from "node:assert/strict";
import { test } from "node:test";
import { boundedBytes, knowledgeLimit, maxUpload, parseKnowledgeOperation, sourceLink, validPng } from "../src/lib/knowledge-api.ts";
import { requestBackend } from "../src/lib/auth/backend-client.ts";

const id = "b11977b0-cfda-4492-89dc-5a4106b1ac22";
const admin = "/api/v1/admin/knowledge/documents";
const data = { device_id: id, query: "paper jam", language: "en" };

test("search forwards only a registered device, text, supported language and explicit error code", () => {
  const input = { operation: "search", ...data, query: "  paper jam ", model: "spoof", owner_id: id,
    error_code: "X-01", published: false, admin: true };
  assert.deepEqual(parseKnowledgeOperation(input), {
    path: "/api/v1/knowledge/search", method: "POST", admin: false, body: { ...data, error_code: "X-01" },
  });
  for (const change of [{ device_id: "../admin" }, { query: " " }, { language: "unknown" }, { error_code: "?" }, { query: "a".repeat(513) }]) {
    assert.equal(parseKnowledgeOperation({ ...input, ...change }), null);
  }
});

test("admin paths are fixed, scoped by UUID and cannot be selected by URL injection", () => {
  for (const operation of ["read", "review", "publish", "archive", "reindex", "figure", "admin_figure"]) {
    assert.equal(parseKnowledgeOperation({ operation, id: "../other" }), null);
  }
  for (const operation of ["publish", "archive", "reindex"]) {
    assert.deepEqual(parseKnowledgeOperation({ operation, id, path: "https://example.test" }),
      { path: `${admin}/${id}/${operation}`, method: "POST", admin: true, body: {} });
  }
  for (const offset of [-1, 0.5, "0", Number.MAX_SAFE_INTEGER]) assert.equal(parseKnowledgeOperation({ operation: "list", offset }), null);
  assert.equal(parseKnowledgeOperation({ operation: "list", offset: 0 }).admin, true);
  assert.equal(parseKnowledgeOperation({ operation: "read", id }).admin, true);
  assert.equal(parseKnowledgeOperation({ operation: "figure", id }).admin, false);
  assert.equal(parseKnowledgeOperation({ operation: "admin_figure", id }).admin, true);
  assert.equal(parseKnowledgeOperation({ operation: "fetch", id }), null);
});

test("upload checks authorization, filenames, source provenance and original size before forwarding", () => {
  const upload = { operation: "upload", title: "Synthetic test", kind: "manual", manufacturer: "Fixture", category: "monitor",
    model: "M1", language: "en", region: "global", version: "1", source_type: "manufacturer", license: "Fixture only",
    source_url: "https://example.test/doc", permission_confirmed: true, filename: "fixture.md", content_base64: "YQ==" };
  assert.equal(parseKnowledgeOperation(upload).admin, true);
  for (const change of [{ filename: "../fixture.md" }, { filename: "fixture.exe" }, { permission_confirmed: "true" },
    { source_url: undefined }, { content_base64: "%%%%" }, { content_base64: "a".repeat(4 * maxUpload / 3 + 4) }]) {
    assert.equal(parseKnowledgeOperation({ ...upload, ...change }), null);
  }
  for (const url of ["javascript:alert(1)", "data:text/html,hi", "http://example.test", "https://user@example.test", "https://example.test/?q=x"]) {
    assert.equal(sourceLink(url), null);
  }
});

test("review demands explicit individual selection, prerequisites and a rejection without excerpts", () => {
  const review = { operation: "review", id, risk: "maintenance", decision: "approve", notes: "Read", approved_chunk_ids: [id] };
  assert.equal(parseKnowledgeOperation(review), null);
  const valid = { ...review, warning: "Reviewed warning" };
  assert.equal(parseKnowledgeOperation(valid).admin, true);
  assert.equal(parseKnowledgeOperation({ ...valid, approved_chunk_ids: [] }), null);
  assert.equal(parseKnowledgeOperation({ ...valid, approved_chunk_ids: [id, id] }), null);
  assert.equal(parseKnowledgeOperation({ ...valid, decision: "reject" }), null);
  assert.equal(parseKnowledgeOperation({ ...review, decision: "reject", approved_chunk_ids: [] }).admin, true);
});

test("knowledge limits requests per subject and expires windows", () => {
  const check = knowledgeLimit();
  for (let i = 0; i < 60; i++) assert.equal(check("one", 0), true);
  assert.equal(check("one", 1), false);
  assert.equal(check("two", 1), true);
  assert.equal(check("one", 60_000), true);
});

test("chunked bodies are bounded and mislabeled active content fails the PNG check", async () => {
  const response = new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(2)); controller.enqueue(new Uint8Array(3)); controller.close(); },
  }));
  assert.equal(await boundedBytes(response, 4), null);
  assert.equal(validPng(await boundedBytes(new Response("<svg/>"), 128)), false);
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
  assert.equal(validPng(await boundedBytes(new Response(png), png.length)), true);
});

test("image fetch uses the authenticated backend, forbids redirects and bypasses caches", async () => {
  process.env.FIXORA_API_BASE_URL = "https://api.example.test";
  let invoked = false;
  const result = await requestBackend(`/api/v1/knowledge/figures/${id}`, { accessToken: "test-only" },
    value => value instanceof Response ? value : null,
    { image: true, fetcher: async (url, options) => {
      invoked = true;
      assert.equal(url.pathname, `/api/v1/knowledge/figures/${id}`);
      assert.equal(options.headers.Authorization, "Bearer test-only");
      assert.equal(options.headers.Accept, "image/png");
      assert.equal(options.redirect, "error");
      assert.equal(options.cache, "no-store");
      return new Response(new Uint8Array(10), { headers: { "Content-Type": "image/png" } });
    } });
  assert.equal(invoked, true);
  assert.equal(result.kind, "ok");
});
