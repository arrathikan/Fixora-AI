import assert from "node:assert/strict";

// Observe the real browser gateway connection without retaining media or credentials.
function installAiObservation() {
  const Socket = window.WebSocket;
  const observation = window.fixoraAi = { events: [], audio: 0, playbackBuffers: 0, invalidAudio: 0, sentAudio: 0, sentImages: 0, tracks: [], sockets: [] };
  window.WebSocket = class extends Socket {
    constructor(url, protocols) {
      super(url, protocols);
      if (!String(url).includes("/api/v1/live/ws/")) return;
      this.observed = true;
      observation.sockets.push(this);
      this.addEventListener("message", ({ data }) => {
        if (typeof data === "string") {
          const event = JSON.parse(data);
          if (event.type.startsWith("ai_") || ["input_transcription", "output_transcription", "turn_completed", "provider_error", "usage_update"].includes(event.type)) {
            observation.events.push(event);
          }
        } else if (data instanceof ArrayBuffer) {
          const view = new DataView(data);
          const length = data.byteLength - 18;
          if (length < 960 || length > 4800 || length % 2 || view.getUint8(0) !== 1 || view.getUint8(1) !== 4 || view.getUint16(14) || view.getUint16(16)) {
            observation.invalidAudio++;
          } else {
            observation.audio++;
          }
        }
      });
    }
    send(data) {
      if (this.observed && data instanceof ArrayBuffer) {
        const kind = new DataView(data).getUint8(1);
        if (kind === 1) observation.sentAudio++;
        if (kind === 2) observation.sentImages++;
      }
      super.send(data);
    }
  };
  const createBuffer = window.AudioContext.prototype.createBuffer;
  window.AudioContext.prototype.createBuffer = function (channels, length, rate) {
    if (rate === 24000) observation.playbackBuffers++;
    return createBuffer.call(this, channels, length, rate);
  };
  const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async constraints => {
    const stream = await getUserMedia(constraints);
    observation.tracks.push(...stream.getTracks());
    return stream;
  };
}

async function waitForEvent(page, type, count = 1) {
  await page.waitForFunction(({ type, count }) => window.fixoraAi.events.filter(event => event.type === type).length >= count, { type, count }, { timeout: 20000 });
}

async function waitForTurn(page, count) {
  await waitForEvent(page, "ai_ready", count);
  await waitForEvent(page, "input_transcription", count);
  await waitForEvent(page, "output_transcription", count);
  await waitForEvent(page, "turn_completed", count);
  await page.waitForFunction(count => window.fixoraAi.audio >= count && window.fixoraAi.playbackBuffers >= count, count);
  const transcripts = await page.evaluate(() => window.fixoraAi.events.filter(event => event.type === "output_transcription" && event.final));
  assert.equal(transcripts.length, count);
  assert.equal(transcripts.at(-1).text, "What does the display show?");
  const input = await page.evaluate(() => window.fixoraAi.events.filter(event => event.type === "input_transcription").map(event => event.text).join(""));
  assert.ok(input.includes("My screen is blank."));
  await page.getByTestId("live-ai-transcript").getByText(transcripts.at(-1).text, { exact: true }).last().waitFor();
  assert.equal(await page.evaluate(() => window.fixoraAi.invalidAudio), 0);
}

export async function exerciseBrowserAi({ page, web, deviceId, apiRequest, getToken }) {
  const errors = [];
  page.on("pageerror", error => errors.push(error.name));
  await page.context().grantPermissions(["camera", "microphone"], { origin: web });
  await page.addInitScript(installAiObservation);
  await page.goto(`${web}/live-repair?device=${deviceId}`);
  const consent = page.getByTestId("live-ai-consent");
  assert.equal(await consent.isChecked(), false);
  assert.equal(await page.getByTestId("live-ai-language").isEnabled(), false);
  await page.getByRole("checkbox", { name: "Allow camera streaming", exact: true }).check();
  await page.getByRole("checkbox", { name: "Allow microphone streaming", exact: true }).check();
  await consent.check();
  await page.getByTestId("live-ai-language").selectOption("en");
  await page.getByRole("button", { name: "Enable camera", exact: true }).click();
  await page.getByRole("button", { name: "Disable camera", exact: true }).waitFor();
  await page.getByRole("button", { name: "Enable microphone", exact: true }).click();
  await page.getByRole("button", { name: "Mute microphone", exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => [window.fixoraAi.sentAudio, window.fixoraAi.sentImages, window.fixoraAi.sockets.length]), [0, 0, 0]);
  await page.getByRole("button", { name: "Start Live Session", exact: true }).click();
  await page.getByTestId("live-connection").filter({ hasText: /^Active$/ }).waitFor();
  await waitForTurn(page, 1);
  await page.getByTestId("live-playback").filter({ hasText: /Ready for AI audio|Playing AI audio/ }).waitFor();
  const first = await page.evaluate(() => ({ audio: window.fixoraAi.audio, playbackBuffers: window.fixoraAi.playbackBuffers, sentAudio: window.fixoraAi.sentAudio, sentImages: window.fixoraAi.sentImages }));
  assert.ok(first.sentAudio > 0 && first.sentImages > 0);
  await page.getByRole("button", { name: "Pause session", exact: true }).click();
  await page.getByTestId("live-connection").filter({ hasText: /^Paused$/ }).waitFor();
  await page.waitForFunction(() => window.fixoraAi.tracks.length > 0 && window.fixoraAi.tracks.every(track => track.readyState === "ended"));
  const paused = await page.evaluate(() => [window.fixoraAi.audio, window.fixoraAi.sentAudio, window.fixoraAi.sentImages]);
  await page.waitForTimeout(1200);
  assert.deepEqual(await page.evaluate(() => [window.fixoraAi.audio, window.fixoraAi.sentAudio, window.fixoraAi.sentImages]), paused);
  await page.getByRole("button", { name: "Resume session", exact: true }).click();
  await page.getByTestId("live-connection").filter({ hasText: /^Active$/ }).waitFor();
  await waitForEvent(page, "ai_ready", 2);
  await page.getByRole("button", { name: "Enable camera", exact: true }).click();
  await page.getByRole("button", { name: "Disable camera", exact: true }).waitFor();
  await page.getByRole("button", { name: "Unmute microphone", exact: true }).click();
  await page.getByRole("button", { name: "Mute microphone", exact: true }).waitFor();
  const enableAudio = page.getByRole("button", { name: "Enable AI audio", exact: true });
  if (await enableAudio.isEnabled()) await enableAudio.click();
  await waitForTurn(page, 2);
  const observation = await page.evaluate(() => ({ audio: window.fixoraAi.audio, playbackBuffers: window.fixoraAi.playbackBuffers, invalidAudio: window.fixoraAi.invalidAudio, ready: window.fixoraAi.events.filter(event => event.type === "ai_ready"), events: window.fixoraAi.events.map(event => event.type) }));
  assert.ok(observation.audio > first.audio);
  assert.ok(observation.playbackBuffers > first.playbackBuffers);
  assert.equal(observation.ready.at(-1).context_reset, true);
  assert.equal(observation.invalidAudio, 0);
  await page.getByRole("button", { name: "End session", exact: true }).click();
  await page.getByTestId("live-summary").waitFor();
  await page.waitForFunction(() => window.fixoraAi.tracks.every(track => track.readyState === "ended") && window.fixoraAi.sockets.every(socket => socket.readyState === 3));
  const response = await apiRequest(`live/sessions?device_id=${deviceId}`, await getToken());
  assert.equal(response.status, 200);
  const session = (await response.json()).data.items[0];
  assert.equal(session.ai_consent, true);
  assert.equal(session.ai_language, "en");
  assert.equal(session.ai_provider, "openrouter");
  assert.equal(session.ai_model, "google/gemini-live-duplex-1");
  assert.equal(session.ai_connections, 2);
  assert.equal(session.ai_input_tokens, 22);
  assert.equal(session.ai_output_tokens, 14);
  assert.equal(session.ai_total_tokens, 36);
  assert.equal(session.status, "completed");
  assert.deepEqual(errors, []);
  console.log("Browser AI fixture passed: explicit consent, synthetic camera and microphone, correlated transcripts, 24 kHz PCM output, pause/resume context reset, media cleanup and persisted metadata.");
}
