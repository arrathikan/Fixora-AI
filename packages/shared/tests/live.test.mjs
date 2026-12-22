import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeLiveEvent, decodeLiveSession, decodeLiveSessions, decodeLiveTicket, decodeMedia, encodeMedia, liveSocketUrl, LiveConnection, MAX_IMAGE_BYTES } from "../src/live.ts";

const sessionId = "a53f0b80-b0c8-4f56-858a-7c8d958e8e79";
const deviceId = "0dd8de59-80d7-4154-8bb3-73b9ffe614eb";
const date = "2025-01-01T00:00:00Z";
const ticket = { ticket: "a".repeat(43), expires_at: date };
const envelope = data => ({ data, error: null });
const session = { id: sessionId, device_id: deviceId, status: "created", client_platform: "web", camera_consent: true, microphone_consent: true, started_at: date, connected_at: null, ended_at: null, termination_reason: null, created_at: date, updated_at: date, expires_at: date };

test("live metadata and ticket decoders enforce the expected envelope and bounded fields", () => {
  assert.deepEqual(decodeLiveSession(envelope(session)), session);
  assert.equal(decodeLiveSessions(envelope({ items: [session], total: 1, limit: 20, offset: 0 })).items[0].id, sessionId);
  assert.deepEqual(decodeLiveTicket(envelope(ticket)), ticket);
  assert.throws(() => decodeLiveSession(envelope({ ...session, status: "repaired" })));
  assert.throws(() => decodeLiveTicket(envelope({ ...ticket, ticket: "invalid" })));
  assert.throws(() => decodeLiveSessions(envelope({ items: [session], total: 0, limit: 20, offset: 0 })));
});

test("WebSocket URLs keep credentials and query parameters out and require public TLS", () => {
  assert.equal(liveSocketUrl("https://example.com", sessionId), `wss://example.com/api/v1/live/ws/${sessionId}`);
  assert.equal(liveSocketUrl("http://192.168.1.20:8000", sessionId, true), `ws://192.168.1.20:8000/api/v1/live/ws/${sessionId}`);
  assert.throws(() => liveSocketUrl("http://example.com", sessionId, true));
  assert.throws(() => liveSocketUrl("http://localhost:8000", sessionId));
  assert.throws(() => liveSocketUrl("https://example.com?token=secret", sessionId));
  assert.throws(() => liveSocketUrl("https://example.com", "../../untrusted"));
});

test("binary protocol has an exact network-order header and bounded payloads", () => {
  const captureAt = 1_800_000_000_000;
  const payload = new Uint8Array(640); payload[0] = 12;
  const audio = { kind: 1, sequence: 19, captureAt, width: 0, height: 0, payload };
  const encoded = encodeMedia(audio);
  assert.equal(encoded.byteLength, 658);
  assert.equal(new DataView(encoded).getUint32(2), 19);
  assert.equal(new DataView(encoded).getFloat64(6), captureAt);
  assert.deepEqual(decodeMedia(encoded), audio);
  const image = { ...audio, kind: 2, width: 640, height: 480, payload: new Uint8Array([255, 216, 255, 217]) };
  assert.deepEqual(decodeMedia(encodeMedia(image)), image);
  assert.throws(() => encodeMedia({ ...audio, payload: new Uint8Array(639) }));
  assert.throws(() => encodeMedia({ ...image, width: 641 }));
  assert.throws(() => encodeMedia({ ...image, payload: new Uint8Array(MAX_IMAGE_BYTES + 1) }));
  new DataView(encoded).setUint8(0, 3);
  assert.throws(() => decodeMedia(encoded));
  assert.throws(() => decodeLiveEvent(JSON.stringify({ v: 1, type: "media_acknowledgement", media: "audio", sequence: -1 })));
});

test("AI metadata and events validate explicit consent, language, bounded transcripts and usage", () => {
  const aiSession = { ...session, ai_consent: true, ai_language: "ta", ai_provider: "openrouter", ai_model: "google/gemini-live-duplex-1", ai_connections: 2, ai_input_tokens: 20, ai_output_tokens: 5, ai_total_tokens: 25 };
  assert.deepEqual(decodeLiveSession(envelope(aiSession)), aiSession);
  assert.throws(() => decodeLiveSession(envelope({ ...aiSession, ai_consent: "true" })));
  assert.throws(() => decodeLiveSession(envelope({ ...aiSession, ai_language: "unknown" })));
  assert.throws(() => decodeLiveSession(envelope({ ...aiSession, ai_total_tokens: -1 })));
  const event = value => decodeLiveEvent(JSON.stringify({ v: 1, ...value }));
  assert.equal(event({ type: "ai_ready", model: "google/gemini-live-duplex-1", language: "si", context_reset: true }).context_reset, true);
  assert.equal(event({ type: "input_transcription", text: "Hello", final: false }).text, "Hello");
  assert.equal(event({ type: "output_transcription", text: "", final: true }).final, true);
  assert.equal(event({ type: "ai_status", state: "processing" }).state, "processing");
  assert.equal(event({ type: "provider_error", code: "quota_exhausted" }).code, "quota_exhausted");
  assert.equal(event({ type: "usage_update", input_tokens: 20, output_tokens: 5, total_tokens: 25, estimated_cost_usd: 0.001 }).total_tokens, 25);
  assert.throws(() => event({ type: "output_transcription", text: "x".repeat(2001), final: true }));
  assert.throws(() => event({ type: "ai_ready", language: "unknown" }));
  assert.throws(() => event({ type: "usage_update", input_tokens: -1, output_tokens: 1, total_tokens: 1 }));
});

test("AI audio frames use the distinct 24 kHz kind and enforce their own PCM bounds", () => {
  const packet = { kind: 4, sequence: 1, captureAt: Date.now(), width: 0, height: 0, payload: new Uint8Array(960) };
  assert.deepEqual(decodeMedia(encodeMedia(packet)), packet);
  assert.equal(encodeMedia({ ...packet, payload: new Uint8Array(4800) }).byteLength, 4818);
  assert.throws(() => encodeMedia({ ...packet, payload: new Uint8Array(640) }));
  assert.throws(() => encodeMedia({ ...packet, payload: new Uint8Array(4802) }));
  assert.throws(() => encodeMedia({ ...packet, payload: new Uint8Array(961) }));
});

class FakeSocket {
  readyState = 0;
  bufferedAmount = undefined;
  sent = [];
  open() { this.readyState = 1; this.onopen?.({}); }
  message(data) { this.onmessage?.({ data }); }
  event(value) { this.message(JSON.stringify({ v: 1, ...value })); }
  send(value) { this.sent.push(value); }
  close() { this.readyState = 3; }
  disconnect() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
}

async function waitFor(predicate) {
  const deadline = Date.now() + 2500;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for connection");
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

test("connection prevents pre-authorization sends, bounds unacknowledged media, and reconnects with a fresh ticket", async () => {
  const sockets = [], states = [], audio = [];
  let issued = 0;
  const connection = new LiveConnection({
    sessionId, socketUrl: liveSocketUrl("https://example.com", sessionId),
    ticket: async () => ({ ...ticket, ticket: `${++issued}`.repeat(43) }),
    socketFactory: () => { const socket = new FakeSocket(); sockets.push(socket); return socket; },
    onState: state => states.push(state), onAudio: bytes => audio.push(bytes),
  });
  try {
    connection.start(); await waitFor(() => sockets.length === 1);
    const first = sockets[0]; first.open();
    assert.equal(JSON.parse(first.sent[0]).type, "authenticate");
    assert.equal(connection.sendAudio(new Uint8Array(640)), false);
    first.event({ type: "session_ready", status: "active", session_id: sessionId });
    assert.equal(connection.sendControl("microphone_enabled"), true);
    for (let i = 0; i < 8; i++) assert.equal(connection.sendAudio(new Uint8Array(640)), true);
    assert.equal(connection.sendAudio(new Uint8Array(640)), false);
    const frame = new Uint8Array([255, 216, 255, 217]);
    assert.equal(connection.sendImage(frame, 1, 1), true);
    assert.equal(connection.sendImage(frame, 1, 1), false);
    first.event({ type: "media_acknowledgement", media: "image", sequence: 0, dropped: true });
    assert.equal(connection.sendImage(frame, 1, 1), true);
    first.event({ type: "media_acknowledgement", media: "audio", sequence: 1 });
    assert.equal(connection.sendAudio(new Uint8Array(640)), true);
    first.message(encodeMedia({ kind: 3, sequence: 0, captureAt: Date.now(), width: 0, height: 0, payload: new Uint8Array(640) }));
    assert.equal(audio.length, 1);
    first.event({ type: "connection_status", status: "paused", session_id: sessionId });
    assert.equal(connection.sendAudio(new Uint8Array(640)), false);
    first.disconnect(); await waitFor(() => sockets.length === 2);
    const second = sockets[1]; second.open();
    assert.notEqual(JSON.parse(second.sent[0]).ticket, JSON.parse(first.sent[0]).ticket);
    second.event({ type: "session_ready", status: "active", session_id: sessionId });
    assert.equal(connection.canSendMedia(), true);
    second.event({ type: "session_end", status: "completed", session_id: sessionId });
    assert.equal(connection.canSendMedia(), false);
    assert.ok(states.includes("reconnecting"));
    assert.equal(states.at(-1), "ended");
  } finally { connection.stop(); }
});

test("stopping during ticket creation prevents a late socket from opening", async () => {
  let resolveTicket;
  let connections = 0;
  const connection = new LiveConnection({ sessionId, socketUrl: "wss://example.com", ticket: () => new Promise(resolve => { resolveTicket = resolve; }), socketFactory: () => { connections++; return new FakeSocket(); } });
  connection.start(); connection.stop(); resolveTicket(ticket);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(connections, 0);
});

test("AI playback is gated by provider readiness and teardown while fixture audio stays 16 kHz", async () => {
  const sockets = [], audio = [], events = [];
  const connection = new LiveConnection({ sessionId, socketUrl: "wss://example.com", ticket: async () => ticket,
    socketFactory: () => { const socket = new FakeSocket(); sockets.push(socket); return socket; },
    onAudio: (bytes, rate) => audio.push({ size: bytes.byteLength, rate }), onEvent: event => events.push(event.type) });
  function sendAudio(socket, kind, sequence) {
    socket.message(encodeMedia({ kind, sequence, captureAt: Date.now(), width: 0, height: 0, payload: new Uint8Array(kind === 4 ? 960 : 640) }));
  }
  try {
    connection.start(); await waitFor(() => sockets.length === 1);
    const socket = sockets[0]; socket.open();
    socket.event({ type: "session_ready", status: "active", session_id: sessionId });
    sendAudio(socket, 4, 0);
    assert.deepEqual(audio, []);
    sendAudio(socket, 3, 0);
    assert.deepEqual(audio, [{ size: 640, rate: 16000 }]);
    socket.event({ type: "ai_ready", model: "google/gemini-live-duplex-1" });
    sendAudio(socket, 4, 1); sendAudio(socket, 4, 1);
    assert.deepEqual(audio, [{ size: 640, rate: 16000 }, { size: 960, rate: 24000 }]);
    socket.event({ type: "ai_interrupted" });
    assert.ok(events.includes("ai_interrupted"));
    socket.event({ type: "ai_session_ended", reason: "paused" });
    sendAudio(socket, 4, 2);
    assert.equal(audio.length, 2);
    socket.event({ type: "ai_ready", context_reset: true });
    sendAudio(socket, 4, 3);
    assert.equal(audio.length, 3);
    socket.disconnect(); await waitFor(() => sockets.length === 2);
    const second = sockets[1]; second.open(); second.event({ type: "session_ready", status: "active" });
    sendAudio(second, 4, 0);
    assert.equal(audio.length, 3);
  } finally { connection.stop(); }
});

test("failed ticket recovery stops after five retries and cancels future work", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const states = [];
  let requests = 0;
  const connection = new LiveConnection({ sessionId, socketUrl: "wss://example.com",
    ticket: async () => { requests++; throw new Error("Fixture offline"); },
    socketFactory: () => { throw new Error("Unauthorized connection attempt"); }, onState: state => states.push(state) });
  const turn = () => new Promise(resolve => setImmediate(resolve));
  try {
    connection.start(); await turn();
    for (const delay of [750, 1250, 2250, 4250, 8250]) { t.mock.timers.tick(delay); await turn(); }
    assert.equal(requests, 6);
    assert.equal(states.at(-1), "failed");
    assert.equal(connection.canSendMedia(), false);
    t.mock.timers.tick(60_000); await turn();
    assert.equal(requests, 6);
  } finally { connection.stop(); t.mock.timers.reset(); }
});
