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

test("AI PCM playback decodes 24 kHz frames without confusing them with 16 kHz input", () => {
  const frame = new Uint8Array(4800);
  new DataView(frame.buffer).setInt16(0, -16384, true);
  const samples = decodePcmSamples(frame, 24000);
  assert.equal(samples.length, 2400);
  assert.equal(samples[0], -.5);
  assert.throws(() => decodePcmSamples(frame));
  assert.throws(() => decodePcmSamples(new Uint8Array(640), 24000));
  assert.throws(() => decodePcmSamples(new Uint8Array(961), 24000));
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

const aiData = { ...data, ai_consent: true, ai_language: "en" };

test("native AI creation requires the server to preserve the user's explicit AI consent and language", async () => {
  const aiSession = session("created", aiData);
  const api = createLiveApi(async () => envelope(aiSession));
  assert.equal((await api.create(aiData)).ai_language, "en");
  await assert.rejects(api.create(data), /different AI consent/);
  await assert.rejects(api.create({ ...aiData, ai_language: "ta" }), /different AI consent/);
  await assert.rejects(createLiveApi(async () => envelope(session())).create(aiData), /different AI consent/);
});

function fixture({ prepare, searchKnowledge } = {}) {
  const controls = [], connections = [], images = [], audioChunks = [], played = [], playbackRates = [], duplexModes = [];
  let options, capture, playback, closes = 0, cleared = 0, microphoneStops = 0, ended = 0;
  let fields = {};
  const api = {
    searchKnowledge,
    create: async body => { fields = { ...body }; return session("created", fields); },
    get: async () => session("active", { ...fields, connected_at: date }),
    ticket: async () => ({ ticket: "a".repeat(48), expires_at: date }),
    pause: async () => session("paused", fields), resume: async () => session("active", fields), end: async () => { ended++; return session("completed", { ...fields, ended_at: date, termination_reason: "user_ended" }); },
  };
  const native = {
    startMicrophone: async (send, _level, _failed, duplex) => { capture = send; duplexModes.push(duplex); },
    stopMicrophone: async () => { microphoneStops++; },
    close: async () => { closes++; playback?.(false); },
    preparePlayback: async (activity, rate) => { playback = activity; playbackRates.push(rate); await prepare?.(); },
    play: (bytes, rate) => { played.push({ bytes, rate }); playback?.(true); return true; },
    clearPlayback: () => { cleared++; playback?.(false); },
    stopPlayback: async () => { cleared++; playback?.(false); },
  };
  const controller = new NativeLiveSession(api, native, "http://192.168.1.2:8000", true, next => {
    options = next; connections.push(next);
    return { start() { next.onState("active"); }, stop() {}, sendControl(type) { controls.push(type); return true; },
      canSendMedia() { return true; }, sendAudio(bytes) { audioChunks.push(bytes); return true; }, sendImage(bytes) { images.push(bytes); return true; } };
  });
  return { controller, controls, connections, images, audioChunks, played, playbackRates, duplexModes,
    capture: bytes => capture?.(bytes, Date.now()), event: state => options.onState(state), output: (bytes, rate) => options.onAudio(bytes, rate),
    message: event => options.onEvent({ v: 1, ...event }),
    get closes() { return closes; }, get cleared() { return cleared; }, get microphoneStops() { return microphoneStops; }, get ended() { return ended; } };
}

const abstention = { status: "insufficient_evidence", message: "No reviewed evidence.", manufacturer: "Fixture", model: "A-1", answer: null, citations: [] };

test("automatic evidence belongs to a final consented turn and clears on interruption and pause", async () => {
  for (const body of [data, aiData]) {
    const { controller, message, event } = fixture();
    controller.focus(); await controller.start(body); await turn();
    message({ type: "ai_ready" });
    const evidence = { type: "knowledge_result", result: abstention };
    message({ type: "input_transcription", text: "Question", final: false });
    message(evidence);
    assert.equal(controller.getSnapshot().knowledge, null);
    message({ type: "input_transcription", text: "", final: true });
    message(evidence);
    assert.equal(controller.getSnapshot().knowledge, body.ai_consent ? abstention : null);
    message({ type: "ai_interrupted" });
    assert.equal(controller.getSnapshot().knowledge, null);
    message({ type: "input_transcription", text: "Next question", final: true });
    message(evidence);
    event("paused");
    message(evidence);
    assert.equal(controller.getSnapshot().knowledge, null);
    controller.leave();
  }
});

test("late REST responses cannot restore evidence after edits, new searches or suspension", async () => {
  const requests = [];
  const { controller } = fixture({ searchKnowledge: (...args) => new Promise(resolve => requests.push({ args, resolve })) });
  controller.focus(); await controller.start(data); await turn();
  const first = controller.ask("Earlier", "", "ta");
  const second = controller.ask("Later", "A.5", "si");
  assert.equal(requests[0].args[4].aborted, true);
  assert.deepEqual(requests[1].args.slice(0, 4), [deviceId, "si", "Later", "A.5"]);
  requests[1].resolve(abstention); await second;
  requests[0].resolve({ ...abstention, status: "unavailable" }); await first;
  assert.equal(controller.getSnapshot().knowledge, abstention);
  controller.clearKnowledge();
  assert.equal(controller.getSnapshot().knowledge, null);
  const pending = controller.ask("Device question", "", "en");
  controller.suspend();
  assert.equal(requests[2].args[4].aborted, true);
  requests[2].resolve(abstention); await pending;
  assert.equal(controller.getSnapshot().knowledge, null);
  assert.equal(controller.getSnapshot().searchState, "idle");
});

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

test("AI audio uses separate full-duplex playback and drops interrupted, partial and obsolete responses", async () => {
  const test = fixture(); const controller = test.controller;
  controller.focus(); await controller.start(aiData); await turn();
  assert.equal(controller.getSnapshot().aiStatus, "connecting");
  assert.equal(controller.getSnapshot().camera, false);
  assert.equal(controller.getSnapshot().microphone, false);
  assert.equal(test.controls.includes("microphone_enabled"), false);
  test.message({ type: "ai_ready", model: "google/gemini-live-duplex-1" }); await turn();
  assert.equal(controller.getSnapshot().camera, true);
  assert.equal(controller.getSnapshot().microphone, true);
  assert.deepEqual(test.playbackRates, [24000]);
  assert.deepEqual(test.duplexModes, [true]);
  const pcm = new Uint8Array(960);
  test.output(pcm, 24000);
  test.message({ type: "output_transcription", text: "partial unverified output", final: false });
  assert.equal(controller.getSnapshot().transcript.length, 0);
  test.output(pcm, 24000);
  assert.equal(test.played.length, 0);
  test.message({ type: "input_transcription", text: "The screen", final: false });
  test.message({ type: "output_transcription", text: "Please move the camera slightly closer.", final: true });
  test.message({ type: "output_transcription", text: "Please move the camera slightly closer.", final: true });
  test.output(pcm, 24000);
  test.output(new Uint8Array(640), 16000);
  test.message({ type: "input_transcription", text: " is dark.", final: true });
  assert.deepEqual(controller.getSnapshot().transcript.map(({ speaker, text, final }) => ({ speaker, text, final })), [
    { speaker: "user", text: "The screen is dark.", final: true },
    { speaker: "assistant", text: "Please move the camera slightly closer.", final: true },
  ]);
  assert.equal(test.played.length, 1);
  assert.equal(test.played[0].rate, 24000);
  assert.equal(controller.getSnapshot().aiSpeaking, true);
  test.capture(new Uint8Array(1280));
  assert.equal(test.audioChunks.length, 1);
  const beforeInterrupt = test.cleared;
  test.message({ type: "ai_interrupted" });
  test.output(pcm, 24000);
  assert.ok(test.cleared > beforeInterrupt);
  assert.equal(test.played.length, 1);
  assert.equal(controller.getSnapshot().aiSpeaking, false);
  assert.equal(controller.getSnapshot().microphone, true);
  test.message({ type: "output_transcription", text: "Please move the camera slightly closer.", final: true });
  test.output(pcm, 24000);
  assert.equal(test.played.length, 2);
  assert.equal(controller.getSnapshot().transcript.length, 3);
  await controller.setMicrophone(false);
  assert.equal(test.microphoneStops, 1);
  assert.equal(controller.getSnapshot().aiSpeaking, true);
  test.capture(new Uint8Array(1280));
  assert.equal(test.audioChunks.length, 1);
  test.message({ type: "turn_completed" });
  test.output(pcm, 24000);
  assert.equal(test.played.length, 2);
  await controller.end();
  assert.equal(controller.getSnapshot().aiStatus, "ended");
  assert.deepEqual(controller.getSnapshot().transcript, []);
});

test("AI provider failure, pause, resume and reconnect clear media and transient transcripts", async () => {
  const test = fixture(); const controller = test.controller;
  controller.focus(); await controller.start(aiData); await turn();
  test.message({ type: "ai_ready" }); await turn();
  test.message({ type: "input_transcription", text: "device symptom", final: true });
  test.message({ type: "usage_update", input_tokens: 20, output_tokens: 5, total_tokens: 25 });
  assert.equal(controller.getSnapshot().usage.total, 25);
  await controller.pauseOrResume(); test.event("paused");
  test.message({ type: "ai_session_ended", reason: "paused" });
  assert.equal(controller.getSnapshot().aiStatus, "paused");
  assert.equal(controller.getSnapshot().camera, false);
  assert.equal(controller.getSnapshot().microphone, false);
  assert.deepEqual(controller.getSnapshot().transcript, []);
  await controller.pauseOrResume(); test.event("active");
  test.message({ type: "ai_ready", context_reset: true }); await turn();
  assert.match(controller.getSnapshot().aiNotice, /context may be lost/);
  assert.equal(controller.getSnapshot().camera, false);
  assert.equal(controller.getSnapshot().microphone, false);
  controller.setCamera(true); await controller.setMicrophone(true);
  test.message({ type: "provider_error", code: "safety_blocked" });
  assert.match(controller.getSnapshot().aiNotice, /withheld/);
  assert.equal(controller.getSnapshot().microphone, true);
  test.message({ type: "provider_error", code: "provider_disconnected" });
  test.message({ type: "ai_session_ended", reason: "provider_disconnected" });
  assert.equal(controller.getSnapshot().aiStatus, "ended");
  assert.equal(controller.getSnapshot().camera, false);
  assert.equal(controller.getSnapshot().microphone, false);
  controller.setCamera(true); await controller.setMicrophone(true);
  assert.equal(controller.getSnapshot().camera, false);
  assert.equal(controller.getSnapshot().microphone, false);
  test.event("disconnected"); test.event("reconnecting"); test.event("active");
  test.message({ type: "ai_unavailable", code: "missing_api_key" });
  assert.equal(controller.getSnapshot().aiStatus, "unavailable");
  assert.match(controller.getSnapshot().aiNotice, /server configuration/);
  controller.suspend();
  assert.equal(controller.getSnapshot().link, "disconnected");
  assert.deepEqual(controller.getSnapshot().transcript, []);
  assert.ok(test.closes > 0);
  controller.focus(); controller.reconnect();
  test.message({ type: "ai_ready", context_reset: true }); await turn();
  assert.equal(controller.getSnapshot().camera, false);
  assert.equal(controller.getSnapshot().microphone, false);
  controller.leave();
  await turn();
  assert.equal(test.ended, 1);
});

test("pending AI playback is bounded and cannot reappear after interruption or termination", async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const test = fixture({ prepare: () => pending }); const controller = test.controller;
  controller.focus(); await controller.start(aiData);
  test.message({ type: "ai_ready" }); await turn();
  const audio = new Uint8Array(4800);
  test.message({ type: "output_transcription", text: "Please tell me more.", final: true });
  for (let i = 0; i < 31; i++) test.output(audio, 24000);
  assert.match(controller.getSnapshot().aiNotice, /buffer limit/);
  test.message({ type: "output_transcription", text: "Please tell me more.", final: true });
  test.output(audio, 24000);
  test.message({ type: "ai_interrupted" });
  resolve(); await turn();
  assert.equal(test.played.length, 0);
  test.message({ type: "output_transcription", text: "Please tell me more.", final: true });
  test.output(audio, 24000);
  assert.equal(test.played.length, 1);
  controller.suspend();
  test.output(audio, 24000);
  assert.equal(test.played.length, 1);
  assert.deepEqual(controller.getSnapshot().transcript, []);
});
