import assert from "node:assert/strict";
import test from "node:test";
import { createLiveApi } from "../lib/live-api.ts";
import { requestKnowledge } from "../lib/knowledge-transport.ts";

const origin = "https://api.example.org";
const id = "9b17f109-fc24-4709-ad41-109aacdb08d2";
const path = "/api/v1/knowledge/figures/" + id;
const signal = new AbortController().signal;
const result = { status: "confirm_code", message: "Confirm code.", manufacturer: "Fixture", model: "A-1", answer: null, citations: [] };

test("search posts the registered UUID and exact code through the authenticated request", async () => {
  const calls = [];
  const api = createLiveApi(async (path, options) => {
    calls.push({ path, options });
    return { data: result, error: null };
  });
  assert.deepEqual(await api.searchKnowledge(id, "ta", "  கேள்வி  ", " Ab-1.2 ", signal), result);
  assert.deepEqual(calls[0], { path: "/api/v1/knowledge/search", options: { method: "POST", signal,
    body: { device_id: id, language: "ta", query: "கேள்வி", error_code: "Ab-1.2" } } });
  await api.searchKnowledge(id, "si", "Device question", "", signal);
  assert.equal("error_code" in calls[1].options.body, false);
  await assert.rejects(api.searchKnowledge("../other", "en", "query", "", signal));
  await assert.rejects(api.searchKnowledge(id, "en", "query", "A 2", signal));
  await assert.rejects(api.searchKnowledge(id, "en", " ", "", signal));
  await assert.rejects(api.searchKnowledge(id, "de", "query", "", signal));
  assert.equal(calls.length, 2);
  await assert.rejects(createLiveApi(async () => ({ data: result, error: {} })).searchKnowledge(id, "en", "query", "", signal));
});

// A synthetic single-pixel PNG used only for transport and header validation.
const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
const image = {
  status: 200, url: origin + path, redirected: false, arrayBuffer: async () => png.buffer,
  headers: new Headers({ "Content-Type": "image/png", "Content-Length": String(png.byteLength), "Cache-Control": "private, no-store" }),
};

test("figure requests are UUID-scoped, authorized, cancellable and decoded directly from bytes", async () => {
  const calls = [];
  const send = async (url, options) => { calls.push({ url, options }); return image; };
  const api = createLiveApi((route, options) => requestKnowledge(send, origin, "fixture", route, options));
  const figure = await api.figure(id, signal);
  assert.deepEqual([figure.width, figure.height, figure.imageFormat], [1, 1, "png"]);
  assert.equal(figure.buffer, png.buffer);
  assert.equal(calls[0].url, origin + path);
  assert.equal(calls[0].options.headers.Authorization, "Bearer fixture");
  assert.match(calls[0].options.headers["Cache-Control"], /no-store/);
  assert.equal(calls[0].options.credentials, "omit");
  assert.equal(calls[0].options.redirect, "error");
  await assert.rejects(api.figure("../private", signal));
  await assert.rejects(api.figure(id, AbortSignal.abort()));
  await assert.rejects(requestKnowledge(send, origin, "fixture", path + "?token=other", { method: "GET" }));
  await assert.rejects(requestKnowledge(send, origin, "fixture", "/api/v1/admin/knowledge/figures/" + id, { method: "GET" }));
  assert.equal(calls.length, 1);
});

test("redirects, wrong media types, oversized or malformed diagrams and unauthorized responses fail closed", async () => {
  for (const change of [
    { status: 401 }, { status: 403 }, { status: 302 }, { redirected: true }, { url: "https://other.example.org/" },
    { headers: new Headers({ "Content-Type": "text/html" }) },
    { headers: new Headers({ "Content-Type": "image/png", "Content-Length": "99999999" }) },
    { arrayBuffer: async () => new ArrayBuffer(3) },
    { arrayBuffer: async () => new ArrayBuffer(png.byteLength) },
    { arrayBuffer: async () => { const bad = png.slice(); new DataView(bad.buffer).setUint32(16, 1801); return bad.buffer; } },
  ]) {
    const api = createLiveApi((route, options) => requestKnowledge(async () => ({ ...image, ...change }), origin, "fixture", route, options));
    await assert.rejects(api.figure(id, signal));
  }
});
