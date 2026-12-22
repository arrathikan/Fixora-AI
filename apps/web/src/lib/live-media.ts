import { AI_AUDIO_SAMPLE_RATE, AUDIO_SAMPLE_RATE, MAX_AI_AUDIO_BYTES, MAX_AUDIO_BYTES, MIN_AI_AUDIO_BYTES, MIN_AUDIO_BYTES, type LiveAudioSampleRate } from "@fixora/shared/live";

export type MediaState = "off" | "requesting" | "on" | "denied" | "unavailable";
type CaptureOptions = {
  video: HTMLVideoElement;
  onCamera: (state: MediaState) => void;
  onMicrophone: (state: MediaState) => void;
  onLevel: (level: number) => void;
  onImage: (bytes: Uint8Array, width: number, height: number, capturedAt: number) => void;
  onAudio: (bytes: Uint8Array, capturedAt: number) => void;
  canSend: () => boolean;
  sampleIntervalMs?: number;
};

export function captureDimensions(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return null;
  const scale = Math.min(1, 640 / width, 480 / height);
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

function permissionState(error: unknown): MediaState {
  return error instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(error.name) ? "denied" : "unavailable";
}

function stopTracks(stream: MediaStream | undefined) {
  stream?.getTracks().forEach(track => track.stop());
}

export class WebCapture {
  private camera?: MediaStream;
  private microphone?: MediaStream;
  private context?: AudioContext;
  private worklet?: AudioWorkletNode;
  private micSource?: MediaStreamAudioSourceNode;
  private cameraTimer?: ReturnType<typeof setInterval>;
  private cameraVersion = 0;
  private micVersion = 0;
  private lastLevel = 0;
  private frameBusy = false;
  private canvas = document.createElement("canvas");
  private readonly options: CaptureOptions;

  constructor(options: CaptureOptions) { this.options = options; }

  async enableCamera(facing: "user" | "environment", deviceId?: string) {
    this.stopCamera();
    const version = this.cameraVersion;
    this.options.onCamera("requesting");
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      this.options.onCamera("unavailable");
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facing } }), width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 10, max: 15 } }, audio: false,
      });
      if (version !== this.cameraVersion) { stopTracks(stream); return false; }
      this.camera = stream;
      for (const track of stream.getVideoTracks()) {
        const interrupted = () => {
          if (version === this.cameraVersion) { this.stopCamera(); this.options.onCamera("unavailable"); }
        };
        track.addEventListener("ended", interrupted, { once: true });
        track.addEventListener("mute", interrupted, { once: true });
      }
      const video = this.options.video;
      video.srcObject = stream;
      await video.play();
      if (version !== this.cameraVersion) return false;
      this.options.onCamera("on");
      this.cameraTimer = setInterval(() => void this.sample(version), Math.max(1000, this.options.sampleIntervalMs ?? 1000));
      return true;
    } catch (error) {
      if (version === this.cameraVersion) { this.stopCamera(); this.options.onCamera(permissionState(error)); }
      return false;
    }
  }

  private async sample(version: number) {
    const video = this.options.video;
    if (this.frameBusy || !this.camera || !this.options.canSend() || video.readyState < 2) return;
    const dimensions = captureDimensions(video.videoWidth, video.videoHeight);
    if (!dimensions) return;
    this.frameBusy = true;
    try {
      const { width, height } = dimensions;
      if (this.canvas.width !== width) this.canvas.width = width;
      if (this.canvas.height !== height) this.canvas.height = height;
      const context = this.canvas.getContext("2d");
      if (!context) return;
      context.drawImage(video, 0, 0, width, height);
      const capturedAt = Date.now();
      const image = await new Promise<Blob | null>(resolve => this.canvas.toBlob(resolve, "image/jpeg", 0.65));
      if (!image || image.type !== "image/jpeg" || image.size > 192 * 1024 || version !== this.cameraVersion || !this.options.canSend()) return;
      const bytes = new Uint8Array(await image.arrayBuffer());
      if (version === this.cameraVersion && this.options.canSend()) this.options.onImage(bytes, width, height, capturedAt);
    } catch {
      if (version === this.cameraVersion) { this.stopCamera(); this.options.onCamera("unavailable"); }
    } finally {
      this.frameBusy = false;
    }
  }

  stopCamera() {
    this.cameraVersion += 1;
    if (this.cameraTimer !== undefined) clearInterval(this.cameraTimer);
    this.cameraTimer = undefined;
    stopTracks(this.camera);
    this.camera = undefined;
    this.options.video.pause();
    this.options.video.srcObject = null;
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.options.onCamera("off");
  }

  async enableMicrophone(deviceId?: string) {
    this.stopMicrophone();
    const version = this.micVersion;
    this.options.onMicrophone("requesting");
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || typeof AudioContext === "undefined" || typeof AudioWorkletNode === "undefined") {
      this.options.onMicrophone("unavailable");
      return false;
    }
    try {
      const context = new AudioContext();
      this.context = context;
      // Resume from the explicit click before permission and module loading introduce delays.
      await context.resume();
      if (version !== this.micVersion) return false;
      if (!context.audioWorklet) throw new Error("AudioWorklet unavailable");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false,
      });
      if (version !== this.micVersion) { stopTracks(stream); return false; }
      this.microphone = stream;
      for (const track of stream.getAudioTracks()) {
        const interrupted = () => {
          if (version === this.micVersion) { this.stopMicrophone(); this.options.onMicrophone("unavailable"); }
        };
        track.addEventListener("ended", interrupted, { once: true });
        track.addEventListener("mute", interrupted, { once: true });
      }
      await context.audioWorklet.addModule("/live-pcm-worklet.js");
      if (version !== this.micVersion) return false;
      const input = context.createMediaStreamSource(stream);
      const processor = new AudioWorkletNode(context, "fixora-pcm", { channelCount: 1, channelCountMode: "explicit" });
      this.micSource = input;
      this.worklet = processor;
      processor.port.onmessage = ({ data }) => {
        if (version !== this.micVersion || !(data?.pcm instanceof ArrayBuffer) || data.pcm.byteLength !== 640 || typeof data.level !== "number") return;
        if (performance.now() - this.lastLevel >= 100) {
          this.lastLevel = performance.now();
          this.options.onLevel(Math.max(0, Math.min(1, data.level)));
        }
        if (this.options.canSend()) this.options.onAudio(new Uint8Array(data.pcm), Date.now() - 20);
      };
      processor.onprocessorerror = () => {
        if (version === this.micVersion) { this.stopMicrophone(); this.options.onMicrophone("unavailable"); }
      };
      input.connect(processor);
      // The worklet writes only zero-valued output. The user's microphone is never monitored.
      processor.connect(context.destination);
      context.onstatechange = () => {
        if (version === this.micVersion && context.state !== "running") { this.stopMicrophone(); this.options.onMicrophone("unavailable"); }
      };
      this.options.onMicrophone("on");
      return true;
    } catch (error) {
      if (version === this.micVersion) { this.stopMicrophone(); this.options.onMicrophone(permissionState(error)); }
      return false;
    }
  }

  stopMicrophone() {
    this.micVersion += 1;
    stopTracks(this.microphone);
    this.microphone = undefined;
    if (this.worklet) {
      this.worklet.port.onmessage = null;
      this.worklet.port.close();
      this.worklet.disconnect();
      this.worklet = undefined;
    }
    this.micSource?.disconnect();
    this.micSource = undefined;
    const context = this.context;
    this.context = undefined;
    if (context) { context.onstatechange = null; if (context.state !== "closed") void context.close().catch(() => {}); }
    this.options.onMicrophone("off");
    this.options.onLevel(0);
  }

  stop() {
    this.stopCamera();
    this.stopMicrophone();
  }
}

export class PcmPlayback {
  private context?: AudioContext;
  private nextAt = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private generation = 0;
  private readonly onStatus: (status: string) => void;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private mode: "test" | "ai" = "test";

  constructor(onStatus: (status: string) => void) { this.onStatus = onStatus; }

  isPrepared(mode: "test" | "ai") {
    return this.mode === mode && this.context?.state === "running";
  }

  async prepare(mode: "test" | "ai" = "test") {
    this.stop();
    this.mode = mode;
    const version = this.generation;
    try {
      const context = new AudioContext();
      this.context = context;
      await context.resume();
      if (version !== this.generation) return false;
      context.onstatechange = () => {
        if (version === this.generation && context.state !== "running") { this.stop(); this.onStatus("Audio playback interrupted"); }
      };
      this.onStatus(mode === "ai" ? "Ready for AI audio" : "Waiting for test audio");
      return true;
    } catch {
      if (version === this.generation) { this.stop(); this.onStatus("Audio playback unavailable"); }
      return false;
    }
  }

  enqueue(bytes: Uint8Array, sampleRate: LiveAudioSampleRate = AUDIO_SAMPLE_RATE) {
    const context = this.context;
    const ai = this.mode === "ai";
    const minimum = ai ? MIN_AI_AUDIO_BYTES : MIN_AUDIO_BYTES;
    const maximum = ai ? MAX_AI_AUDIO_BYTES : MAX_AUDIO_BYTES;
    if (!context || context.state !== "running" || sampleRate !== (ai ? AI_AUDIO_SAMPLE_RATE : AUDIO_SAMPLE_RATE) || bytes.byteLength < minimum || bytes.byteLength % 2 !== 0 || bytes.byteLength > maximum) return false;
    const start = Math.max(context.currentTime + 0.02, this.nextAt);
    if (start - context.currentTime > (ai ? 2 : 0.75)) return false;
    if (this.idle !== null) clearTimeout(this.idle);
    this.idle = null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const buffer = context.createBuffer(1, bytes.byteLength / 2, sampleRate);
    const data = buffer.getChannelData(0);
    for (let index = 0; index < data.length; index++) data[index] = view.getInt16(index * 2, true) / 32768;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      source.disconnect();
      if (this.sources.size === 0 && this.context === context) this.idle = setTimeout(() => {
        this.idle = null;
        if (this.sources.size === 0 && this.context === context) this.onStatus(ai ? "Ready for AI audio" : "Test audio played");
      }, 150);
    };
    source.start(start);
    this.nextAt = start + buffer.duration;
    this.onStatus(ai ? "Playing AI audio" : "Playing test audio");
    return true;
  }

  private clearSources() {
    if (this.idle !== null) clearTimeout(this.idle);
    this.idle = null;
    for (const source of this.sources) {
      source.onended = null;
      try { source.stop(); } catch { /* Already ended. */ }
      source.disconnect();
    }
    this.sources.clear();
    this.nextAt = 0;
  }

  /** Interrupt a response without losing the user-activated playback context. */
  clear() {
    this.clearSources();
    if (this.context?.state === "running") this.onStatus(this.mode === "ai" ? "Ready for AI audio" : "Waiting for test audio");
  }

  stop() {
    this.generation += 1;
    this.clearSources();
    const context = this.context;
    this.context = undefined;
    if (context) { context.onstatechange = null; if (context.state !== "closed") void context.close().catch(() => {}); }
    this.onStatus("Audio off");
  }
}
