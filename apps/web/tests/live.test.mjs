import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { parseLiveMutation } from "../src/lib/live-api.ts";
import { captureDimensions, PcmPlayback, WebCapture } from "../src/lib/live-media.ts";
import { liveDuration, isTerminalSession } from "../src/lib/live-presentation.ts";
import { appendTranscript, emptyTranscript, interruptTranscript, aiErrorMessage } from "../src/lib/live-ai-presentation.ts";

const id = "b11977b0-cfda-4492-89dc-5a4106b1ac22";

test("live endpoint parser validates UUID, explicit consent, platform and known operations", () => {
  assert.equal(parseLiveMutation({ operation: "create", device_id: id, camera_consent: false, microphone_consent: false }), null);
  assert.equal(parseLiveMutation({ operation: "create", device_id: id, camera_consent: "yes", microphone_consent: false }), null);
  assert.equal(parseLiveMutation({ operation: "ticket", id: "../../foobar" }), null);
  assert.equal(parseLiveMutation({ operation: "unknown", id }), null);
  assert.equal(parseLiveMutation({ operation: "end", id, reason: "invalid" }), null);
  assert.deepEqual(parseLiveMutation({ operation: "create", device_id: id, client_platform: "android", camera_consent: true, microphone_consent: false }), {
    operation: "create", body: { device_id: id, client_platform: "web", camera_consent: true, microphone_consent: false },
  });
  assert.deepEqual(parseLiveMutation({ operation: "end", id }), { operation: "end", id, reason: "user_ended" });
});

test("frame dimensions preserve aspect ratio inside the transport resolution limit", () => {
  assert.deepEqual(captureDimensions(1920, 1080), { width: 640, height: 360 });
  assert.deepEqual(captureDimensions(720, 1280), { width: 270, height: 480 });
  assert.deepEqual(captureDimensions(160, 90), { width: 160, height: 90 });
  assert.equal(captureDimensions(0, 100), null);
});

test("session duration is formatted from timestamps and only actual terminal statuses are final", () => {
  const start = "2026-06-01T00:00:00Z";
  assert.equal(liveDuration(start, "2026-06-01T01:02:03Z"), "01:02:03");
  assert.equal(liveDuration(start, null), "—");
  assert.equal(isTerminalSession("completed"), true);
  assert.equal(isTerminalSession("paused"), false);
});

test("worklet emits actual signed PCM16, 16 kHz and 20 ms chunks from 48 kHz and 44.1 kHz blocks", async () => {
  const source = await readFile(new URL("../public/live-pcm-worklet.js", import.meta.url), "utf8");
  for (const sampleRate of [48000, 44100]) {
    const packets = [];
    let Processor;
    class AudioWorkletProcessor { port = { postMessage: value => packets.push(value) }; }
    runInNewContext(source, { sampleRate, AudioWorkletProcessor, registerProcessor: (_name, value) => { Processor = value; } });
    const processor = new Processor();
    let remaining = sampleRate / 50;
    while (remaining > 0) {
      const count = Math.min(remaining, 128);
      assert.equal(processor.process([[new Float32Array(count).fill(-0.5)]]), true);
      remaining -= count;
    }
    assert.equal(packets.length, 1);
    assert.equal(packets[0].pcm.byteLength, 640);
    const view = new DataView(packets[0].pcm);
    assert.equal(view.getInt16(0, true), -16384);
    assert.equal(view.getInt16(638, true), -16384);
    assert.ok(Math.abs(packets[0].level - 0.5) < 1e-6);
  }
});

function globalValue(name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  return () => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name];
}

function cameraFixture(getUserMedia) {
  const track = new EventTarget();
  track.stopped = 0;
  track.stop = () => { track.stopped++; };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const restores = [
    globalValue("document", { createElement: () => ({ width: 0, height: 0 }) }),
    globalValue("window", { isSecureContext: true }),
    globalValue("navigator", { mediaDevices: { getUserMedia: () => getUserMedia(stream) } }),
  ];
  const video = { srcObject: null, pause() {}, async play() {} };
  const states = [];
  const capture = new WebCapture({ video, onCamera: state => states.push(state), onMicrophone() {}, onLevel() {}, onImage() {}, onAudio() {}, canSend: () => false });
  return { capture, video, states, track, stream, restore: () => restores.reverse().forEach(restore => restore()) };
}

test("camera permission denial leaves the preview off and late grants after stop release tracks", async () => {
  const denied = cameraFixture(() => Promise.reject(new DOMException("Denied", "NotAllowedError")));
  try {
    assert.equal(await denied.capture.enableCamera("environment"), false);
    assert.equal(denied.states.at(-1), "denied");
    assert.equal(denied.video.srcObject, null);
  } finally { denied.restore(); }

  let resolve;
  const pending = cameraFixture(stream => new Promise(done => { resolve = () => done(stream); }));
  try {
    const request = pending.capture.enableCamera("user");
    pending.capture.stop();
    resolve();
    assert.equal(await request, false);
    assert.equal(pending.track.stopped, 1);
    assert.equal(pending.video.srcObject, null);
  } finally { pending.restore(); }
});

test("camera permission initializes local preview and interruption cleans up the camera", async () => {
  const fixture = cameraFixture(stream => Promise.resolve(stream));
  try {
    assert.equal(await fixture.capture.enableCamera("environment"), true);
    assert.equal(fixture.video.srcObject, fixture.stream);
    assert.equal(fixture.states.at(-1), "on");
    fixture.track.dispatchEvent(new Event("ended"));
    assert.equal(fixture.states.at(-1), "unavailable");
    assert.equal(fixture.track.stopped, 1);
    assert.equal(fixture.video.srcObject, null);
  } finally { fixture.capture.stop(); fixture.restore(); }
});

test("test audio decodes PCM into a bounded playback queue and stops every queued source", async () => {
  const sources = [];
  const statuses = [];
  let contextClosed = false;
  class AudioContext {
    state = "suspended";
    currentTime = 0;
    destination = {};
    async resume() { this.state = "running"; }
    async close() { this.state = "closed"; contextClosed = true; }
    createBuffer(_channels, count, rate) { const data = new Float32Array(count); return { data, duration: count / rate, getChannelData: () => data }; }
    createBufferSource() {
      const source = { buffer: null, stopped: false, connect() {}, disconnect() {}, start() {}, stop() { this.stopped = true; } };
      sources.push(source);
      return source;
    }
  }
  const restore = globalValue("AudioContext", AudioContext);
  const playback = new PcmPlayback(status => statuses.push(status));
  try {
    assert.equal(await playback.prepare(), true);
    for (const length of [2, 639, 641, 3202]) playback.enqueue(new Uint8Array(length));
    assert.equal(sources.length, 0, "Unsupported PCM chunks must never create a playback source");
    const bytes = new Uint8Array(640);
    new DataView(bytes.buffer).setInt16(0, -16384, true);
    for (let index = 0; index < 200; index++) playback.enqueue(bytes);
    assert.equal(sources[0].buffer.data[0], -0.5);
    assert.ok(sources.length < 40);
    assert.equal(statuses.at(-1), "Playing test audio");
    playback.stop();
    assert.ok(sources.every(source => source.stopped));
    assert.equal(contextClosed, true);
    assert.equal(statuses.at(-1), "Audio off");
  } finally { playback.stop(); restore(); }
});


test("AI session consent is opt-in and validated without changing the transport-only request", () => {
  const request = { operation: "create", device_id: id, camera_consent: true, microphone_consent: true };
  const transport = parseLiveMutation(request);
  assert.equal(transport.body.ai_consent, undefined);
  assert.equal(transport.body.ai_language, undefined);
  assert.deepEqual(parseLiveMutation({ ...request, ai_consent: false, ai_language: "ta" }), transport);
  assert.equal(parseLiveMutation({ ...request, ai_consent: "yes", ai_language: "en" }), null);
  assert.equal(parseLiveMutation({ ...request, ai_consent: true, ai_language: "invalid" }), null);
  assert.equal(parseLiveMutation({ ...request, ai_consent: true, camera_consent: false, microphone_consent: false }), null);
  for (const ai_language of ["en", "ta", "si"]) {
    assert.deepEqual(parseLiveMutation({ ...request, ai_consent: true, ai_language }).body, { ...transport.body, ai_consent: true, ai_language });
  }
});

test("AI transcript merges incremental speech, preserves turn order and clears uncompleted assistant responses", () => {
  let state = appendTranscript(emptyTranscript, "user", "The screen", false);
  state = appendTranscript(state, "assistant", "What does the display show?", true);
  state = appendTranscript(state, "user", " is dark", false);
  state = appendTranscript(state, "user", "", true);
  assert.deepEqual(state.entries, [
    { id: 0, speaker: "user", text: "The screen is dark", final: true },
    { id: 1, speaker: "assistant", text: "What does the display show?", final: true },
  ]);
  const next = appendTranscript(state, "assistant", "Uncompleted response", false);
  assert.deepEqual(interruptTranscript(next).entries, state.entries);
  assert.deepEqual(appendTranscript(next, "user", "", true), next);
  assert.deepEqual(emptyTranscript.entries, []);
  const longText = "a".repeat(2000);
  state = appendTranscript(emptyTranscript, "user", longText, false);
  state = appendTranscript(state, "user", longText, true);
  assert.equal(state.entries[0].text.length, 2048);
  for (let index = 0; index < 60; index++) state = appendTranscript(state, "user", String(index), true);
  assert.equal(state.entries.length, 50);
  assert.equal(state.entries.at(-1).text, "59");
  assert.equal(new Set(state.entries.map(entry => entry.id)).size, 50);
});

test("AI provider failures are translated into safe, actionable fixed messages", () => {
  assert.match(aiErrorMessage("missing_api_key"), /not configured/);
  assert.match(aiErrorMessage("provider_authentication"), /could not authenticate/);
  assert.match(aiErrorMessage("provider_quota"), /usage or spending limit/);
  assert.match(aiErrorMessage("safety_blocked"), /withheld/);
  assert.match(aiErrorMessage("provider_disconnected"), /Pause and resume/);
  assert.equal(aiErrorMessage("arbitrary upstream text"), aiErrorMessage("unknown"));
});

test("AI audio is decoded at 24 kHz, never plays transport fixture data, and interruption clears queued sources", async () => {
  const sources = [];
  const statuses = [];
  const contexts = [];
  class AudioContext {
    state = "suspended";
    currentTime = 0;
    destination = {};
    constructor() { contexts.push(this); }
    async resume() { this.state = "running"; }
    async close() { this.state = "closed"; }
    createBuffer(_channels, count, rate) {
      const data = new Float32Array(count);
      return { data, sampleRate: rate, duration: count / rate, getChannelData: () => data };
    }
    createBufferSource() {
      const source = { buffer: null, stopped: false, connect() {}, disconnect() {}, start(at) { this.at = at; }, stop() { this.stopped = true; } };
      sources.push(source);
      return source;
    }
  }
  const restore = globalValue("AudioContext", AudioContext);
  const playback = new PcmPlayback(status => statuses.push(status));
  try {
    assert.equal(await playback.prepare("ai"), true);
    assert.equal(playback.isPrepared("ai"), true);
    assert.equal(playback.isPrepared("test"), false);
    assert.equal(statuses.at(-1), "Ready for AI audio");
    for (const length of [2, 640, 959, 961, 4802]) assert.equal(playback.enqueue(new Uint8Array(length), 24000), false);
    assert.equal(playback.enqueue(new Uint8Array(960), 16000), false);
    assert.equal(sources.length, 0);
    const bytes = new Uint8Array(960);
    new DataView(bytes.buffer).setInt16(0, -16384, true);
    assert.equal(playback.enqueue(bytes, 24000), true);
    assert.equal(playback.enqueue(bytes, 24000), true);
    assert.equal(sources[0].buffer.sampleRate, 24000);
    assert.equal(sources[0].buffer.data[0], -0.5);
    assert.ok(Math.abs(sources[1].at - sources[0].at - 0.02) < 1e-6);
    assert.equal(statuses.at(-1), "Playing AI audio");
    playback.clear();
    assert.ok(sources.every(source => source.stopped));
    assert.equal(playback.isPrepared("ai"), true);
    assert.equal(statuses.at(-1), "Ready for AI audio");
    assert.equal(contexts[0].state, "running");
    assert.equal(playback.enqueue(bytes, 24000), true);
    playback.stop();
    assert.equal(playback.enqueue(bytes, 24000), false);
    assert.equal(contexts[0].state, "closed");
    assert.equal(statuses.at(-1), "Audio off");
  } finally { playback.stop(); restore(); }
});
