import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { encodeMedia, decodeMedia, liveSocketUrl } from "../packages/shared/src/live.ts";
import { installMediaObservation, mediaSnapshot, assertQuiet } from "./live-qa-observation.mjs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

async function counterAtLeast(page, selector, minimum) {
  await page.waitForFunction(({ selector, minimum }) => {
    const value = document.querySelector(`[data-testid="${selector}"]`)?.textContent;
    const number = Number(value?.match(/\d+/)?.[0]);
    return number >= minimum;
  }, { selector, minimum }, { timeout: 15000 });
}

async function counter(page, selector) {
  return Number(await page.getByTestId(selector).textContent());
}

function connectionState(page, state) {
  return page.getByTestId("live-connection").filter({ hasText: new RegExp(state, "i") }).waitFor({ timeout: 15000 });
}

export async function exerciseBrowserLive({ page, web, deviceId, apiRequest, getToken }) {
  const pageErrors = [];
  const failedRequests = new Map();
  const onError = error => pageErrors.push(error.name);
  const onRequestFailure = request => {
    const code = request.failure()?.errorText ?? "request_failed";
    failedRequests.set(code, (failedRequests.get(code) ?? 0) + 1);
  };
  page.on("pageerror", onError);
  page.on("requestfailed", onRequestFailure);
  await page.context().grantPermissions(["camera", "microphone"], { origin: web });
  await page.addInitScript(installMediaObservation);
  await page.goto(`${web}/live-repair?device=${deviceId}`);
  const mutation = { operation: "create", device_id: deviceId, camera_consent: true, microphone_consent: true };
  assert.equal((await page.request.post(`${web}/api/live`, { headers: { Origin: "https://untrusted.example" }, data: mutation })).status(), 403);
  assert.equal((await page.request.post(`${web}/api/live`, { headers: { Origin: web }, data: mutation })).status(), 403);
  await page.getByRole("checkbox", { name: "Allow camera streaming", exact: true }).check();
  await page.getByRole("checkbox", { name: "Allow microphone streaming", exact: true }).check();
  await page.getByRole("button", { name: "Enable camera", exact: true }).click();
  await page.getByText("Permission denied", { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: /enable camera|retry camera/i }).click();
  try {
    await page.getByRole("button", { name: "Disable camera", exact: true }).waitFor({ timeout: 15000 });
    await page.waitForFunction(() => {
      const video = document.querySelector("video");
      return video && video.videoWidth > 0 && video.readyState >= 2;
    }, null, { timeout: 15000 });
  } catch (error) {
    const diagnostics = await page.evaluate(() => ({
      cameraState: document.querySelector(".live-preview")?.getAttribute("data-camera"),
      videoReadyState: document.querySelector("video")?.readyState,
      videoWidth: document.querySelector("video")?.videoWidth,
      tracks: window.fixoraTestTracks.map(track => ({ kind: track.kind, state: track.readyState, muted: track.muted })),
      mediaErrors: window.fixoraTestMediaErrors,
    }));
    throw new Error(`Camera preview failed: ${JSON.stringify(diagnostics)}`, { cause: error });
  }
  await page.getByRole("button", { name: "Enable microphone", exact: true }).click();
  await page.getByText("Permission denied", { exact: true }).filter({ visible: true }).first().waitFor();
  await page.getByRole("button", { name: "Enable microphone", exact: true }).click();
  await page.getByRole("button", { name: "Mute microphone", exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector("#mic-level")?.value > 0);
  assert.ok(await page.locator("#camera-source option").count() > 1);
  assert.ok(await page.locator("#microphone-source option").count() > 1);
  const preparation = await mediaSnapshot(page);
  assert.equal(preparation.sentAudio + preparation.sentImages, 0, "Preview transmitted media before authorization");
  const start = Date.now();
  await page.getByRole("button", { name: "Start Live Session", exact: true }).click();
  await connectionState(page, "Active");
  await counterAtLeast(page, "live-frames-received", 1);
  await counterAtLeast(page, "live-audio-received", 1);
  const firstMediaMs = Date.now() - start;
  await page.waitForFunction(() => window.fixoraMedia.nonSilentAudio > 0);
  await page.waitForFunction(() => window.fixoraMedia.distinctImages.length >= 2);
  const artifacts = process.env.FIXORA_QA_ARTIFACT_DIR;
  if (artifacts) {
    await mkdir(artifacts, { recursive: true });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(artifacts, "live-active.png"), fullPage: true });
  }
  await page.getByRole("button", { name: "Disable camera", exact: true }).click();
  await assertQuiet(page, "image");
  await page.getByRole("button", { name: "Enable camera", exact: true }).click();
  await page.getByRole("button", { name: "Disable camera", exact: true }).waitFor();
  await page.evaluate(() => window.fixoraTestTracks.filter(track => track.kind === "video" && track.readyState === "live").forEach(track => track.dispatchEvent(new Event("mute"))));
  await page.getByRole("button", { name: "Enable camera", exact: true }).waitFor();
  await assertQuiet(page, "image");
  await page.getByRole("button", { name: "Enable camera", exact: true }).click();
  await page.getByRole("button", { name: "Disable camera", exact: true }).waitFor();
  await page.getByRole("button", { name: "Switch camera", exact: true }).click();
  await counterAtLeast(page, "live-frames-received", 2);
  await page.getByRole("button", { name: "Mute microphone", exact: true }).click();
  await assertQuiet(page, "audio");
  await page.getByRole("button", { name: "Unmute microphone", exact: true }).click();
  await page.getByRole("button", { name: "Mute microphone", exact: true }).waitFor();
  await page.evaluate(() => window.fixoraTestTracks.filter(track => track.kind === "audio" && track.readyState === "live").forEach(track => track.dispatchEvent(new Event("mute"))));
  await page.getByRole("button", { name: "Unmute microphone", exact: true }).waitFor();
  await assertQuiet(page, "audio");
  await page.getByRole("button", { name: "Unmute microphone", exact: true }).click();
  await page.getByRole("button", { name: "Mute microphone", exact: true }).waitFor();
  await page.getByRole("button", { name: "Play test audio", exact: true }).click();
  await page.getByTestId("live-playback").filter({ hasText: /Test audio played/i }).waitFor({ timeout: 10000 });
  assert.equal((await mediaSnapshot(page)).playbackChunks, 10);
  assert.equal((await mediaSnapshot(page)).invalidPlaybackChunks, 0);
  await page.getByRole("button", { name: "Pause session", exact: true }).click();
  await connectionState(page, "Paused");
  await page.waitForFunction(() => !document.querySelector("video")?.srcObject, null, { timeout: 10000 });
  await page.waitForFunction(() => window.fixoraTestTracks.length > 0 && window.fixoraTestTracks.every(track => track.readyState === "ended"));
  await assertQuiet(page, "image");
  await assertQuiet(page, "audio");
  await page.getByRole("button", { name: "Resume session", exact: true }).click();
  await connectionState(page, "Active");
  await page.waitForFunction(() => window.fixoraTestTracks.every(track => track.readyState === "ended"));
  const framesBeforeReconnect = await counter(page, "live-frames-received");
  const audioBeforeReconnect = await counter(page, "live-audio-received");
  await page.getByRole("button", { name: "Enable camera", exact: true }).click();
  await page.getByRole("button", { name: "Unmute microphone", exact: true }).click();
  await counterAtLeast(page, "live-frames-received", framesBeforeReconnect + 1);
  await counterAtLeast(page, "live-audio-received", audioBeforeReconnect + 1);
  const disconnectAt = Date.now();
  await page.context().setOffline(true);
  await page.evaluate(() => window.fixoraTestSockets.at(-1)?.close(4000, "fixture interruption"));
  await page.waitForFunction(() => window.fixoraTestTracks.every(track => track.readyState === "ended"));
  await assertQuiet(page, "audio");
  await page.context().setOffline(false);
  await page.waitForFunction(() => window.fixoraTestSockets.length >= 2, null, { timeout: 15000 });
  await connectionState(page, "Active");
  await page.waitForFunction(() => window.fixoraTestTracks.every(track => track.readyState === "ended"));
  const reconnectMs = Date.now() - disconnectAt;
  const framesAfterReconnect = await counter(page, "live-frames-received");
  const audioAfterReconnect = await counter(page, "live-audio-received");
  await page.getByRole("button", { name: "Enable camera", exact: true }).click();
  await page.getByRole("button", { name: "Unmute microphone", exact: true }).click();
  await counterAtLeast(page, "live-frames-received", framesAfterReconnect + 1);
  await counterAtLeast(page, "live-audio-received", audioAfterReconnect + 1);
  if (process.env.FIXORA_QA_NETWORK === "true") {
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 128 * 1024, uploadThroughput: 64 * 1024 });
      const slow = await mediaSnapshot(page);
      await page.waitForTimeout(5000);
      const throttled = await mediaSnapshot(page);
      assert.ok(throttled.acknowledgedAudio > slow.acknowledgedAudio && throttled.acknowledgedImages > slow.acknowledgedImages);
      assert.ok(throttled.maxAudioPending <= 8 && throttled.maxImagePending <= 1);
      console.log("Throttled Chromium network:", JSON.stringify({ latencyMs: 150, uplinkBytesPerSecond: 65536, downlinkBytesPerSecond: 131072, audio: throttled.acknowledgedAudio - slow.acknowledgedAudio, images: throttled.acknowledgedImages - slow.acknowledgedImages }));
    } finally {
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await cdp.detach();
    }
  }
  const soakSeconds = Number(process.env.FIXORA_LIVE_QA_SOAK_SECONDS || 0);
  if (soakSeconds > 0) await exerciseSoak(page, soakSeconds);
  await page.getByRole("button", { name: "Play test audio", exact: true }).click();
  await page.getByTestId("live-playback").filter({ hasText: /Test audio played/i }).waitFor({ timeout: 10000 });
  assert.equal((await mediaSnapshot(page)).playbackChunks, 20);
  assert.equal((await mediaSnapshot(page)).invalidPlaybackChunks, 0);
  if (process.env.FIXORA_QA_NETWORK === "true") {
    await page.waitForTimeout(1100);
    await page.getByRole("button", { name: "Play test audio", exact: true }).click();
    await page.getByTestId("live-playback").filter({ hasText: /Playing test audio/i }).waitFor();
    await page.getByRole("button", { name: "Stop playback", exact: true }).click();
    await page.getByTestId("live-playback").filter({ hasText: /Audio off/i }).waitFor();
    console.log("Browser playback cancellation control passed.");
  }
  await page.getByRole("button", { name: "End session", exact: true }).click();
  await page.getByTestId("live-summary").waitFor({ timeout: 10000 });
  await page.waitForFunction(() => !document.querySelector("video")?.srcObject, null, { timeout: 10000 });
  await page.waitForFunction(() => window.fixoraTestTracks.every(track => track.readyState === "ended"));
  const evidence = await mediaSnapshot(page);
  assert.equal(evidence.malformed, 0);
  assert.equal(evidence.invalidPlaybackChunks, 0);
  assert.equal(evidence.maxAudioTracks, 1);
  assert.equal(evidence.maxVideoTracks, 1);
  assert.equal(evidence.maxOpen, 1);
  assert.ok(evidence.maxAudioPending <= 8 && evidence.maxImagePending <= 1);
  assert.equal(evidence.liveTracks, 0);
  await page.waitForFunction(() => window.fixoraTestSockets.every(socket => socket.readyState === 3));
  console.log("Browser media evidence:", JSON.stringify({ ...evidence, reconnectMs, firstMediaMs }));
  if (artifacts) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(artifacts, "live-summary.png"), fullPage: true });
  }
  const history = await apiRequest(`live/sessions?device_id=${deviceId}`, await getToken());
  assert.equal(history.status, 200);
  const session = (await history.json()).data.items[0];
  assert.equal(session.device_id, deviceId);
  assert.equal(session.status, "completed");
  assert.ok(session.connected_at && session.ended_at);
  assert.equal(session.termination_reason, "user_ended");
  await page.getByRole("button", { name: "Prepare another session", exact: true }).click();
  await page.getByRole("checkbox", { name: "Allow camera streaming", exact: true }).check();
  await page.getByRole("checkbox", { name: "Allow microphone streaming", exact: true }).check();
  await page.getByRole("button", { name: "Enable camera", exact: true }).click();
  await page.getByRole("button", { name: "Disable camera", exact: true }).waitFor();
  await page.getByRole("button", { name: "Enable microphone", exact: true }).click();
  await page.getByRole("button", { name: "Mute microphone", exact: true }).waitFor();
  await page.getByRole("button", { name: "Start Live Session", exact: true }).click();
  await connectionState(page, "Active");
  await counterAtLeast(page, "live-frames-received", 1);
  await counterAtLeast(page, "live-audio-received", 1);
  await page.getByRole("navigation").getByRole("link", { name: "My Devices", exact: true }).click();
  await page.waitForURL(url => url.pathname === "/my-devices");
  await page.waitForFunction(() => window.fixoraTestTracks.every(track => track.readyState === "ended") && window.fixoraTestSockets.every(socket => socket.readyState === 3));
  const afterLeave = await apiRequest(`live/sessions?device_id=${deviceId}`, await getToken());
  assert.equal(afterLeave.status, 200);
  const departed = (await afterLeave.json()).data.items.find(item => item.id !== session.id);
  assert.ok(departed);
  const cancelled = await apiRequest(`live/sessions/${departed.id}/end`, await getToken(), "POST", { reason: "cancelled" });
  assert.equal(cancelled.status, 200);
  assert.equal((await cancelled.json()).data.status, "cancelled");
  assert.deepEqual(pageErrors, []);
  console.log("Navigation-away cleanup and cancellation passed. Browser runtime evidence:", JSON.stringify({ pageErrors, failedRequests: Object.fromEntries(failedRequests) }));
  page.off("pageerror", onError);
  page.off("requestfailed", onRequestFailure);
  console.log(`Browser fixture: CSRF protection, permission denial and retry, camera/audio acknowledgements, camera switching, mute/unmute, playback, pause/resume, fresh-ticket reconnect with renewed media, track release and end passed. First media acknowledgements in ${firstMediaMs} ms from start action.`);
  return session.id;
}

async function exerciseSoak(page, seconds) {
  const initial = await mediaSnapshot(page);
  const started = Date.now();
  let nextReport = 0;
  while (Date.now() - started < seconds * 1000) {
    await page.waitForTimeout(Math.min(5000, seconds * 1000 - (Date.now() - started)));
    const status = await page.getByTestId("live-connection").textContent();
    if (status === "Active") {
      const camera = page.getByRole("button", { name: "Enable camera", exact: true });
      const microphone = page.getByRole("button", { name: "Unmute microphone", exact: true });
      if (await camera.isVisible() && await camera.isEnabled()) await camera.click();
      if (await microphone.isVisible() && await microphone.isEnabled()) await microphone.click();
    }
    const elapsed = Math.floor((Date.now() - started) / 1000);
    if (elapsed >= nextReport) {
      console.log("Soak sample:", JSON.stringify({ elapsed, ...(await mediaSnapshot(page)) }));
      nextReport = elapsed + 60;
    }
  }
  const final = await mediaSnapshot(page);
  assert.ok(final.acknowledgedImages - initial.acknowledgedImages >= seconds * .90, "Soak did not sustain camera transmission");
  assert.ok(final.acknowledgedAudio - initial.acknowledgedAudio >= seconds * 40, "Soak did not sustain microphone transmission");
  console.log("Soak totals:", JSON.stringify({ elapsedSeconds: (Date.now() - started) / 1000, images: final.acknowledgedImages - initial.acknowledgedImages, audio: final.acknowledgedAudio - initial.acknowledgedAudio, initialHeapBytes: initial.heapBytes, finalHeapBytes: final.heapBytes }));
}

function socketEvent(socket, type, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error(`Timed out waiting for live ${type}`)); }, 10000);
    const listener = event => { if (predicate(event)) { cleanup(); resolve(event); } };
    function cleanup() { clearTimeout(timer); socket.removeEventListener(type, listener); }
    socket.addEventListener(type, listener);
  });
}

function controlEvent(socket, type, predicate = () => true) {
  return socketEvent(socket, "message", event => {
    if (typeof event.data !== "string") return false;
    const value = JSON.parse(event.data);
    return value.type === type && predicate(value);
  });
}

async function openSocket(url) {
  const socket = new WebSocket(url);
  socket.binaryType = "arraybuffer";
  await socketEvent(socket, "open");
  return socket;
}

export async function exerciseNativeProtocol({ api, apiRequest, token, otherToken, deviceId, otherDeviceId }) {
  const request = { device_id: deviceId, client_platform: "ios", camera_consent: true, microphone_consent: true };
  assert.equal((await apiRequest("live/sessions", undefined, "POST", request)).status, 401);
  assert.equal((await apiRequest("live/sessions", otherToken, "POST", request)).status, 404);
  const created = await apiRequest("live/sessions", token, "POST", request);
  assert.equal(created.status, 201);
  const session = (await created.json()).data;
  const path = `live/sessions/${session.id}`;
  assert.equal((await apiRequest(path, otherToken)).status, 404);
  assert.equal((await apiRequest(path + "/connection-ticket", otherToken, "POST")).status, 404);
  assert.equal((await apiRequest("live/sessions", token, "POST", request)).status, 409);
  const url = liveSocketUrl(api, session.id, true);
  const invalidBinding = await apiRequest(path + "/connection-ticket", token, "POST");
  assert.equal(invalidBinding.status, 200);
  const wrongSessionTicket = (await invalidBinding.json()).data.ticket;
  const wrongSocket = await openSocket(liveSocketUrl(api, randomUUID(), true));
  try {
    const denied = socketEvent(wrongSocket, "close");
    wrongSocket.send(JSON.stringify({ v: 1, type: "authenticate", ticket: wrongSessionTicket }));
    assert.equal((await denied).code, 4403);
  } finally { wrongSocket.close(); }
  const ticketReply = await apiRequest(path + "/connection-ticket", token, "POST");
  assert.equal(ticketReply.status, 200);
  const ticket = (await ticketReply.json()).data.ticket;
  let socket;
  try {
    socket = await openSocket(url);
    const ready = controlEvent(socket, "session_ready");
    socket.send(JSON.stringify({ v: 1, type: "authenticate", ticket }));
    await ready;
    const replay = await openSocket(url);
    try {
      const rejection = socketEvent(replay, "close");
      replay.send(JSON.stringify({ v: 1, type: "authenticate", ticket }));
      assert.notEqual((await rejection).code, 1000);
    } finally { replay.close(); }
    socket.send(JSON.stringify({ v: 1, type: "microphone_enabled" }));
    const audioAck = controlEvent(socket, "media_acknowledgement", event => event.media === "audio" && event.sequence === 0 && !event.dropped);
    socket.send(encodeMedia({ kind: 1, sequence: 0, captureAt: Date.now(), width: 0, height: 0, payload: new Uint8Array(640) }));
    await audioAck;
    const invalid = controlEvent(socket, "error");
    socket.send(new Uint8Array([1, 1, 0]));
    await invalid;
    const tone = socketEvent(socket, "message", event => {
      if (!(event.data instanceof ArrayBuffer)) return false;
      const packet = decodeMedia(event.data);
      return packet.kind === 3 && packet.payload.some(value => value !== 0);
    });
    socket.send(JSON.stringify({ v: 1, type: "test_audio" }));
    await tone;
    const heartbeat = controlEvent(socket, "heartbeat");
    socket.send(JSON.stringify({ v: 1, type: "heartbeat" }));
    await heartbeat;
    const paused = await apiRequest(path + "/pause", token, "POST");
    assert.equal(paused.status, 200);
    assert.equal((await paused.json()).data.status, "paused");
    const resumed = await apiRequest(path + "/resume", token, "POST");
    assert.equal(resumed.status, 200);
    assert.equal((await resumed.json()).data.status, "active");
    const ended = await apiRequest(path + "/end", token, "POST");
    assert.equal(ended.status, 200);
    assert.equal((await ended.json()).data.status, "completed");
    assert.equal((await apiRequest(path + "/end", token, "POST")).status, 200);
    assert.equal((await apiRequest(`live/sessions?device_id=${otherDeviceId}`, token)).status, 404);
    console.log("Native-client protocol: real Keycloak token, WebSocket authentication, ticket replay rejection, PCM input acknowledgement, malformed media rejection, playback fixture, heartbeat, pause/resume, owner isolation and idempotent end passed.");
  } finally {
    if (socket) socket.close();
    await apiRequest(path + "/end", token, "POST");
  }
}
