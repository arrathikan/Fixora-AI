import assert from "node:assert/strict";
import test from "node:test";
import { createLiveApi } from "../lib/live-api.ts";
import { NativeLiveSession } from "../lib/live-session.ts";
import { decodePcmSamples, pcmLevel, PcmChunker } from "../lib/live-pcm.ts";

const sessionId = "11111111-1111-4111-8111-111111111111";
const deviceId = "22222222-2222-4222-8222-222222222222";
const data = { device_id: deviceId, client_platform: "ios", camera_consent: true, microphone_consent: true };
const date = "2026-01-01T00:00:00Z";
function session(status = "created", fields = {}) {
  return { ...data, id: sessionId, status, started_at: date, created_at: date, updated_at: date,
    connected_at: null, expires_at: "2026-01-01T01:00:00Z", ended_at: null, termination_reason: null, ...fields };
}
const envelope = data => ({ data, error: null });
const turn = () => new Promise(resolve => setImmediate(resolve));

test("native PCM capture preserves continuous 16 kHz mono chunks and little-endian samples", () => {
  const chunker = new PcmChunker();
  const chunks = [];
  const samples = new Float32Array(1920).fill(-1);
  chunker.push(samples.subarray(0, 960), 48000, bytes => chunks.push(bytes));
  assert.equal(chunks.length, 0);
  chunker.push(samples.subarray(960), 48000, bytes => chunks.push(bytes));
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].length, 1280);
  assert.equal(new DataView(chunks[0].buffer).getInt16(0, true), -32768);
  assert.equal(decodePcmSamples(chunks[0]).at(-1), -1);
  assert.equal(pcmLevel(new Float32Array([.5, -.5])), .5);
  assert.throws(() => decodePcmSamples(new Uint8Array(641)));
  assert.throws(() => chunker.push(samples, 1000, () => {}));
});

test("live API sends device-scoped history, creation consent and one-use ticket paths", async () => {
  const calls = [];
  const api = createLiveApi(async (path, options) => {
    calls.push({ path, options });
    if (path.endsWith("/connection-ticket")) return envelope({ ticket: "a".repeat(48), expires_at: date });
    if (path.includes("?")) return envelope({ items: [session()], total: 1, limit: 20, offset: 0 });
    return envelope(session());
  });
  assert.equal((await api.create(data)).device_id, deviceId);
  assert.deepEqual(calls[0].options, { method: "POST", body: data });
  await api.ticket(sessionId);
  assert.equal(calls[1].path, `/api/v1/live/sessions/${sessionId}/connection-ticket`);
  await api.list(0, deviceId);
  assert.equal(new URL(calls[2].path, "https://example.com").searchParams.get("device_id"), deviceId);
  await assert.rejects(api.get("../other"));
  await assert.rejects(createLiveApi(async () => envelope(session("active", { id: deviceId }))).get(sessionId));
});

function fixture() {
  const controls = [], connections = [], images = [], audioChunks = [];
  let options, capture, playback, closes = 0, ended = 0;
  const api = {
    create: async body => session("created", body), get: async () => session("active", { connected_at: date }),
    ticket: async () => ({ ticket: "a".repeat(48), expires_at: date }),
    pause: async () => session("paused"), resume: async () => session("active"), end: async () => { ended++; return session("completed", { ended_at: date, termination_reason: "user_ended" }); },
  };
  const native = {
    startMicrophone: async send => { capture = send; }, close: async () => { closes++; },
    preparePlayback: async activity => { playback = activity; }, play: () => { playback?.(true); return true; },
  };
  const controller = new NativeLiveSession(api, native, "http://192.168.1.2:8000", true, next => {
    options = next; connections.push(next);
    return { start() { next.onState("active"); }, stop() {}, sendControl(type) { controls.push(type); return true; },
      canSendMedia() { return true; }, sendAudio(bytes) { audioChunks.push(bytes); return true; }, sendImage(bytes) { images.push(bytes); return true; } };
  });
  return { controller, controls, connections, images, audioChunks,
    capture: bytes => capture?.(bytes, Date.now()), event: state => options.onState(state), output: bytes => options.onAudio(bytes),
    get closes() { return closes; }, get ended() { return ended; } };
}

test("mobile media operates only with explicit authorization and never restores capture automatically after a network interruption", async () => {
  const test = fixture();
  const controller = test.controller;
  controller.focus();
  await controller.start(data); await turn();
  assert.equal(controller.getSnapshot().camera, true);
  assert.equal(controller.getSnapshot().microphone, true);
  assert.ok(test.controls.includes("camera_enabled"));
  assert.ok(test.controls.includes("microphone_enabled"));
  controller.sampleImage(new Uint8Array(40), 640, 480, Date.now());
  test.capture(new Uint8Array(1280));
  assert.equal(test.images.length, 1); assert.equal(test.audioChunks.length, 1);
  test.event("disconnected");
  assert.equal(controller.getSnapshot().camera, false);
  assert.equal(controller.getSnapshot().microphone, false);
  controller.sampleImage(new Uint8Array(40), 640, 480, Date.now());
  test.capture(new Uint8Array(1280));
  assert.equal(test.images.length, 1); assert.equal(test.audioChunks.length, 1);
  test.event("reconnecting"); test.event("active");
  assert.equal(controller.getSnapshot().camera, false);
  assert.equal(controller.getSnapshot().microphone, false);
  controller.setCamera(true); await controller.setMicrophone(true);
  controller.suspend();
  assert.equal(controller.getSnapshot().link, "disconnected");
  assert.equal(controller.getSnapshot().camera, false);
  assert.ok(test.closes > 0);
  controller.focus(); controller.reconnect();
  assert.equal(controller.getSnapshot().camera, false);
  await controller.end();
  assert.equal(controller.getSnapshot().session.status, "completed");
  assert.equal(test.ended, 1);
});

test("test tone playback mutes microphone, accepts only armed audio, and is cleared when leaving", async () => {
  const test = fixture(); const controller = test.controller;
  controller.focus(); await controller.start(data); await turn();
  assert.equal(controller.getSnapshot().microphone, true);
  test.output(new Uint8Array(640));
  assert.equal(controller.getSnapshot().playback, "idle");
  await controller.testAudio();
  assert.equal(controller.getSnapshot().microphone, false);
  assert.ok(test.controls.includes("test_audio"));
  test.output(new Uint8Array(640));
  assert.equal(controller.getSnapshot().playback, "playing");
  controller.stopPlayback();
  assert.equal(controller.getSnapshot().playback, "idle");
  controller.leave();
  assert.equal(controller.getSnapshot().camera, false);
  await turn(); assert.equal(test.ended, 1);
});

test("native pause and resume controls stop both sources until they are explicitly re-enabled", async () => {
  const test = fixture();
  const controller = test.controller;
  controller.focus(); await controller.start(data); await turn();
  await controller.pauseOrResume(); test.event("paused");
  assert.ok(test.controls.includes("pause"));
  assert.equal(controller.getSnapshot().camera, false);
  assert.equal(controller.getSnapshot().microphone, false);
  controller.sampleImage(new Uint8Array(40), 640, 480, Date.now());
  test.capture(new Uint8Array(1280));
  assert.equal(test.images.length + test.audioChunks.length, 0);
  await controller.pauseOrResume(); test.event("active");
  assert.ok(test.controls.includes("resume"));
  assert.equal(controller.getSnapshot().microphone, false);
  assert.equal(controller.getSnapshot().camera, false);
  controller.setCamera(true); await controller.setMicrophone(true);
  controller.sampleImage(new Uint8Array(40), 640, 480, Date.now());
  test.capture(new Uint8Array(1280));
  assert.equal(test.images.length, 1);
  assert.equal(test.audioChunks.length, 1);
  await controller.end();
  assert.equal(controller.getSnapshot().session.status, "completed");
});
