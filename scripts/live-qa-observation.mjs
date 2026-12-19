import assert from "node:assert/strict";

// Observe only synthetic fixture traffic. Keep bounded counters and hashes, never media bytes or tickets.
export function installMediaObservation() {
  const OriginalSocket = window.WebSocket;
  const summary = window.fixoraMedia = {
    sentAudio: 0, sentImages: 0, acknowledgedAudio: 0, acknowledgedImages: 0,
    nonSilentAudio: 0, distinctImages: [], dropped: 0, malformed: 0,
    maxAudioPending: 0, maxImagePending: 0, ackCount: 0, ackTotalMs: 0, maxAckMs: 0,
    playbackChunks: 0, invalidPlaybackChunks: 0, totalAudioBytes: 0, totalImageBytes: 0,
    maxImageWidth: 0, maxImageHeight: 0, minImageBytes: null, maxImageBytes: 0,
    connections: 0, connectionCount: 0, connectionTotalMs: 0, maxOpen: 0,
    maxAudioTracks: 0, maxVideoTracks: 0, peakBufferedBytes: 0,
  };
  window.fixoraTestSockets = [];
  window.fixoraTestTracks = [];
  window.fixoraTestMediaErrors = [];
  window.WebSocket = class extends OriginalSocket {
    constructor(url, protocols) {
      super(url, protocols);
      if (!String(url).includes("/api/v1/live/ws/")) return;
      this.fixtureSocket = true;
      this.pending = new Map();
      const started = performance.now();
      window.fixoraTestSockets.push(this);
      summary.connections++;
      this.addEventListener("open", () => {
        summary.maxOpen = Math.max(summary.maxOpen, window.fixoraTestSockets.filter(socket => socket.readyState === 1).length);
      });
      this.addEventListener("close", () => this.pending.clear());
      this.addEventListener("message", ({ data }) => {
        if (typeof data === "string") {
          const event = JSON.parse(data);
          if (event.type === "session_ready") {
            summary.connectionCount++; summary.connectionTotalMs += performance.now() - started;
          }
          if (event.type !== "media_acknowledgement") return;
          const key = `${event.media}:${event.sequence}`;
          const packet = this.pending.get(key);
          if (!packet) return;
          this.pending.delete(key);
          const latency = performance.now() - packet.sentAt;
          summary.ackCount++; summary.ackTotalMs += latency; summary.maxAckMs = Math.max(summary.maxAckMs, latency);
          if (event.dropped) { summary.dropped++; return; }
          if (event.media === "audio") {
            summary.acknowledgedAudio++;
            if (packet.nonSilent) summary.nonSilentAudio++;
          } else {
            summary.acknowledgedImages++;
            if (summary.distinctImages.length < 8 && !summary.distinctImages.includes(packet.hash)) summary.distinctImages.push(packet.hash);
          }
        } else if (data instanceof ArrayBuffer) {
          const view = new DataView(data);
          if (data.byteLength !== 658 || view.getUint8(0) !== 1 || view.getUint8(1) !== 3) { summary.invalidPlaybackChunks++; return; }
          const sequence = view.getUint32(2) % 10;
          for (let sample = 0; sample < 320; sample++) {
            const index = sequence * 320 + sample;
            const expected = Math.trunc(32767 * .12 * Math.sin(2 * Math.PI * 440 * index / 16000));
            if (Math.abs(view.getInt16(18 + sample * 2, true) - expected) > 1) { summary.invalidPlaybackChunks++; break; }
          }
          summary.playbackChunks++;
        }
      });
    }
    send(data) {
      if (this.fixtureSocket && data instanceof ArrayBuffer) {
        const view = new DataView(data);
        const kind = view.getUint8(1), sequence = view.getUint32(2), length = data.byteLength - 18;
        const payload = new Uint8Array(data, 18);
        const packet = { sentAt: performance.now() };
        if (kind === 1) {
          summary.sentAudio++; summary.totalAudioBytes += length;
          if (length !== 640 || view.getUint16(14) || view.getUint16(16)) summary.malformed++;
          packet.nonSilent = payload.some(byte => byte !== 0);
        } else if (kind === 2) {
          summary.sentImages++; summary.totalImageBytes += length;
          const width = view.getUint16(14), height = view.getUint16(16);
          summary.maxImageWidth = Math.max(summary.maxImageWidth, width);
          summary.maxImageHeight = Math.max(summary.maxImageHeight, height);
          summary.minImageBytes = Math.min(summary.minImageBytes ?? length, length);
          summary.maxImageBytes = Math.max(summary.maxImageBytes, length);
          if (length > 192 * 1024 || width < 1 || height < 1 || width > 640 || height > 480 || payload[0] !== 255 || payload[1] !== 216) summary.malformed++;
          let hash = 2166136261;
          for (const byte of payload) hash = Math.imul(hash ^ byte, 16777619);
          packet.hash = hash >>> 0;
        }
        this.pending.set(`${kind === 1 ? "audio" : "image"}:${sequence}`, packet);
        const keys = [...this.pending.keys()];
        summary.maxAudioPending = Math.max(summary.maxAudioPending, keys.filter(key => key.startsWith("audio:")).length);
        summary.maxImagePending = Math.max(summary.maxImagePending, keys.filter(key => key.startsWith("image:")).length);
      }
      super.send(data);
      if (this.fixtureSocket) summary.peakBufferedBytes = Math.max(summary.peakBufferedBytes, this.bufferedAmount);
    }
  };
  const media = navigator.mediaDevices;
  if (media) {
    const request = media.getUserMedia.bind(media);
    let denyCamera = true, denyMicrophone = true;
    media.getUserMedia = (constraints) => {
      if (constraints.video && denyCamera) { denyCamera = false; return Promise.reject(new DOMException("Fixture denial", "NotAllowedError")); }
      if (constraints.audio && denyMicrophone) { denyMicrophone = false; return Promise.reject(new DOMException("Fixture denial", "NotAllowedError")); }
      return request(constraints).then(stream => {
        window.fixoraTestTracks.push(...stream.getTracks());
        for (const kind of ["audio", "video"]) {
          const live = window.fixoraTestTracks.filter(track => track.kind === kind && track.readyState === "live").length;
          const key = kind === "audio" ? "maxAudioTracks" : "maxVideoTracks";
          summary[key] = Math.max(summary[key], live);
        }
        return stream;
      }).catch(error => {
        window.fixoraTestMediaErrors.push(error instanceof DOMException ? error.name : "MediaRequestFailed");
        throw error;
      });
    };
  }
}

export async function mediaSnapshot(page) {
  return page.evaluate(() => ({ ...window.fixoraMedia, distinctImages: window.fixoraMedia.distinctImages.length,
    heapBytes: performance.memory?.usedJSHeapSize ?? null, liveTracks: window.fixoraTestTracks.filter(track => track.readyState === "live").length,
    openSockets: window.fixoraTestSockets.filter(socket => socket.readyState === 1).length }));
}

export async function assertQuiet(page, kind, milliseconds = 1200) {
  const key = kind === "audio" ? "sentAudio" : "sentImages";
  const before = (await mediaSnapshot(page))[key];
  await page.waitForTimeout(milliseconds);
  assert.equal((await mediaSnapshot(page))[key], before, `${kind} transmitted while disabled`);
}
