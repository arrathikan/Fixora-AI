import {
  LiveConnection, liveSocketUrl, type LiveConnectionState, type LiveControl, type LiveEvent,
  type LiveSession, type LiveSessionCreate, type LiveStatus, type LiveTicket,
} from "@fixora/shared/live";
import type { LiveApi } from "./live-api.ts";

type Connection = Pick<LiveConnection, "start" | "stop" | "sendControl" | "canSendMedia" | "sendAudio" | "sendImage">;
type ConnectOptions = {
  sessionId: string; socketUrl: string; ticket: () => Promise<LiveTicket>;
  onEvent: (event: LiveEvent) => void; onAudio: (bytes: Uint8Array) => void;
  onState: (state: LiveConnectionState) => void;
};
type Audio = {
  startMicrophone(send: (bytes: Uint8Array, capturedAt: number) => void, level: (value: number) => void, failed: () => void): Promise<void>;
  preparePlayback(activity?: (playing: boolean) => void): Promise<void>;
  play(bytes: Uint8Array): boolean;
  close(): Promise<void>;
};

export function terminal(status: LiveStatus): boolean {
  return status === "completed" || status === "cancelled" || status === "expired" || status === "failed";
}

type Snapshot = {
  session: LiveSession | null;
  link: LiveConnectionState;
  camera: boolean;
  microphone: boolean;
  microphoneStarting: boolean;
  playback: "idle" | "waiting" | "playing";
  level: number;
  audioAcknowledged: number;
  imageAcknowledged: number;
  dropped: number;
  discontinuities: number;
  busy: boolean;
  error: string | null;
};

const initial: Snapshot = { session: null, link: "idle", camera: false, microphone: false, microphoneStarting: false,
  playback: "idle", level: 0, audioAcknowledged: 0, imageAcknowledged: 0, dropped: 0, discontinuities: 0, busy: false, error: null };

/** Owns exactly one connection and one native media engine for a focused screen. */
export class NativeLiveSession {
  private snapshot: Snapshot = { ...initial };
  private readonly listeners = new Set<() => void>();
  private readonly api: LiveApi;
  private readonly audio: Audio;
  private readonly origin: string;
  private readonly allowInsecure: boolean;
  private readonly connect: (options: ConnectOptions) => Connection;
  private connection: Connection | null = null;
  private foreground = false;
  private lifecycle = 0;
  private mediaGeneration = 0;
  private lastLevelAt = 0;
  private lastCountsAt = 0;
  private countsTimer: ReturnType<typeof setTimeout> | null = null;
  private counts = { audioAcknowledged: 0, imageAcknowledged: 0, dropped: 0, discontinuities: 0 };
  private playbackTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(api: LiveApi, audio: Audio, origin: string, allowInsecure: boolean,
    connect: (options: ConnectOptions) => Connection = options => new LiveConnection(options)) {
    this.api = api; this.audio = audio; this.origin = origin; this.allowInsecure = allowInsecure; this.connect = connect;
  }

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };

  private set(update: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...update };
    this.listeners.forEach(listener => listener());
  }

  private message(error: unknown, fallback: string) { return error instanceof Error ? error.message : fallback; }

  focus() { this.foreground = true; }

  private stopAudio() {
    const generation = ++this.mediaGeneration;
    if (this.playbackTimer !== null) clearTimeout(this.playbackTimer);
    this.playbackTimer = null;
    this.set({ microphone: false, microphoneStarting: false, playback: "idle", level: 0 });
    void this.audio.close().catch(() => { if (this.foreground && generation === this.mediaGeneration) this.set({ error: "Audio cleanup could not be confirmed." }); });
  }

  private stopMedia() {
    this.connection?.sendControl("camera_disabled");
    this.connection?.sendControl("microphone_disabled");
    this.set({ camera: false }); this.stopAudio();
  }

  private disconnect() {
    this.stopMedia();
    const old = this.connection; this.connection = null;
    old?.stop();
  }

  /** Backgrounding cancels the connection and all media. Returning requires a deliberate reconnect. */
  suspend() {
    this.foreground = false; this.lifecycle++;
    this.connection?.sendControl("pause");
    this.disconnect();
    this.set({ busy: false, link: this.snapshot.session && !terminal(this.snapshot.session.status) ? "disconnected" : this.snapshot.link });
  }

  leave() {
    const session = this.snapshot.session;
    if (session && !terminal(session.status)) this.connection?.sendControl("session_end");
    this.suspend();
    if (this.countsTimer !== null) clearTimeout(this.countsTimer);
    this.countsTimer = null;
    if (session && !terminal(session.status)) void this.api.end(session.id).catch(() => {});
  }

  async load(id: string) {
    const generation = ++this.lifecycle;
    this.disconnect();
    if (this.countsTimer !== null) clearTimeout(this.countsTimer);
    this.countsTimer = null; this.counts = { audioAcknowledged: 0, imageAcknowledged: 0, dropped: 0, discontinuities: 0 };
    this.set({ ...initial, busy: true });
    try {
      const session = await this.api.get(id);
      if (generation === this.lifecycle) this.set({ session, link: terminal(session.status) ? "ended" : "disconnected", busy: false });
    } catch (error) {
      if (generation === this.lifecycle) this.set({ busy: false, error: this.message(error, "The live session could not be loaded.") });
    }
  }

  async start(body: LiveSessionCreate) {
    if (!this.foreground || this.snapshot.busy || (this.snapshot.session && !terminal(this.snapshot.session.status))) return;
    // Reject invalid local transport configuration before creating a server record.
    try { liveSocketUrl(this.origin, body.device_id, this.allowInsecure); }
    catch (error) { this.set({ error: this.message(error, "Check the live media server address.") }); return; }
    const generation = ++this.lifecycle;
    this.disconnect(); this.counts = { audioAcknowledged: 0, imageAcknowledged: 0, dropped: 0, discontinuities: 0 };
    this.set({ ...initial, busy: true });
    try {
      const session = await this.api.create(body);
      if (generation !== this.lifecycle || !this.foreground) { void this.api.end(session.id).catch(() => {}); return; }
      this.set({ session, busy: false });
      this.openConnection(body.camera_consent, body.microphone_consent);
    } catch (error) {
      if (generation === this.lifecycle) this.set({ busy: false, error: this.message(error, "The live session could not be created.") });
    }
  }

  reconnect() { this.openConnection(false, false); }

  private openConnection(startCamera: boolean, startMicrophone: boolean) {
    const session = this.snapshot.session;
    if (!this.foreground || !session || terminal(session.status) || this.connection) return;
    let socketUrl: string;
    try { socketUrl = liveSocketUrl(this.origin, session.id, this.allowInsecure); }
    catch (error) { this.set({ error: this.message(error, "Check the live media server address.") }); return; }
    let captureOnReady = { camera: startCamera, microphone: startMicrophone };
    const candidate = this.connect({
      sessionId: session.id, socketUrl, ticket: () => this.api.ticket(session.id),
      onState: link => {
        if (this.connection !== candidate || !this.foreground) return;
        this.set({ link });
        if (link === "active") {
          const requested = captureOnReady; captureOnReady = { camera: false, microphone: false };
          if (requested.camera) this.setCamera(true);
          if (requested.microphone) void this.setMicrophone(true);
        } else if (link !== "connecting") {
          captureOnReady = { camera: false, microphone: false };
          this.stopMedia();
          if (link === "disconnected") void this.refreshSession(session.id);
          if (link === "ended" || link === "failed") {
            this.connection = null;
            candidate.stop();
            void this.refreshSession(session.id);
          }
        }
      },
      onEvent: event => { if (this.connection === candidate && this.foreground) this.receiveEvent(event); },
      onAudio: bytes => {
        if (this.connection !== candidate || !this.foreground || this.snapshot.link !== "active" || this.snapshot.playback === "idle") return;
        try { if (!this.audio.play(bytes)) this.set({ error: "Test audio buffer was full or unavailable." }); }
        catch { this.stopAudio(); this.set({ error: "Test audio could not be played." }); }
      },
    });
    this.connection = candidate;
    this.set({ error: null, link: "connecting" });
    candidate.start();
  }

  private async refreshSession(id: string) {
    try {
      const session = await this.api.get(id);
      const previous = this.snapshot.session;
      if (previous?.id === id && (!terminal(previous.status) || terminal(session.status))) {
        this.set({ session, ...(terminal(session.status) ? { link: "ended" } : {}) });
      }
    } catch { /* The connection state still reflects the loss of service. */ }
  }

  private receiveEvent(event: LiveEvent) {
    if (event.type === "media_acknowledgement") {
      if (event.media === "audio") this.counts.audioAcknowledged += Number(!event.dropped);
      else this.counts.imageAcknowledged += Number(!event.dropped);
      this.counts.dropped += Number(Boolean(event.dropped));
      this.counts.discontinuities += Number(Boolean(event.discontinuity));
      this.publishCounts();
    } else if (event.type === "session_end" && this.snapshot.session) {
      if (terminal(event.status)) this.set({ session: { ...this.snapshot.session, status: event.status } });
      void this.refreshSession(this.snapshot.session.id);
    } else if (event.type === "session_ready" && this.snapshot.session) {
      void this.refreshSession(this.snapshot.session.id);
    } else if (event.type === "error") {
      this.set({ error: event.code === "test_audio_unavailable" ? "Test audio is available only in development." : `Live service reported ${event.code.replaceAll("_", " ")}.` });
    }
  }

  private publishCounts() {
    const now = Date.now();
    if (now - this.lastCountsAt >= 250) {
      if (this.countsTimer !== null) clearTimeout(this.countsTimer);
      this.countsTimer = null; this.lastCountsAt = now; this.set({ ...this.counts });
    } else if (this.countsTimer === null) {
      this.countsTimer = setTimeout(() => { this.countsTimer = null; this.lastCountsAt = Date.now(); this.set({ ...this.counts }); }, 250);
    }
  }

  private active() { return this.foreground && this.snapshot.link === "active" && Boolean(this.connection); }

  setCamera(enabled: boolean) {
    if (!enabled) { this.connection?.sendControl("camera_disabled"); this.set({ camera: false }); return; }
    if (this.active() && this.snapshot.session?.camera_consent && this.connection?.sendControl("camera_enabled")) this.set({ camera: true });
  }

  cameraFailed(message: string) { this.setCamera(false); this.set({ error: message }); }

  sampleImage(bytes: Uint8Array, width: number, height: number, capturedAt: number) {
    if (this.active() && this.snapshot.camera) this.connection?.sendImage(bytes, width, height, capturedAt);
  }

  private control(type: LiveControl) { return Boolean(this.connection?.sendControl(type)); }

  async setMicrophone(enabled: boolean) {
    if (!enabled) { this.control("microphone_disabled"); this.stopAudio(); return; }
    if (!this.active() || !this.snapshot.session?.microphone_consent || this.snapshot.microphoneStarting || this.snapshot.microphone) return;
    this.stopAudio();
    const generation = ++this.mediaGeneration;
    const current = () => generation === this.mediaGeneration && this.active();
    this.set({ microphoneStarting: true, error: null });
    try {
      await this.audio.startMicrophone((bytes, capturedAt) => {
        if (current() && this.snapshot.microphone) this.connection?.sendAudio(bytes, capturedAt);
      }, level => {
        if (current() && this.snapshot.microphone && Date.now() - this.lastLevelAt >= 150) {
          this.lastLevelAt = Date.now(); this.set({ level });
        }
      }, () => {
        if (current()) { void this.setMicrophone(false); this.set({ error: "The microphone stream was interrupted." }); }
      });
      if (!current()) return;
      if (!this.control("microphone_enabled")) { this.stopAudio(); return; }
      this.set({ microphone: true, microphoneStarting: false });
    } catch (error) {
      if (current()) { this.stopAudio(); this.set({ error: this.message(error, "Microphone capture could not be started.") }); }
    }
  }

  async testAudio() {
    if (!this.active() || this.snapshot.playback !== "idle") return;
    this.control("microphone_disabled"); this.stopAudio();
    const generation = ++this.mediaGeneration;
    this.set({ playback: "waiting", error: null });
    try {
      await this.audio.preparePlayback(playing => {
        if (generation !== this.mediaGeneration || !this.active()) return;
        if (this.playbackTimer !== null) clearTimeout(this.playbackTimer);
        this.playbackTimer = null;
        if (playing) this.set({ playback: "playing" });
        else this.playbackTimer = setTimeout(() => { if (generation === this.mediaGeneration) this.stopAudio(); }, 300);
      });
      if (generation !== this.mediaGeneration || !this.active()) return;
      if (!this.control("test_audio")) { this.stopAudio(); return; }
      this.playbackTimer = setTimeout(() => {
        if (generation === this.mediaGeneration) { this.stopAudio(); this.set({ error: "No test audio was received." }); }
      }, 5_000);
    } catch (error) {
      if (generation === this.mediaGeneration) { this.stopAudio(); this.set({ error: this.message(error, "Playback could not start.") }); }
    }
  }

  stopPlayback() { if (this.snapshot.playback !== "idle") this.stopAudio(); }

  async pauseOrResume() {
    const session = this.snapshot.session;
    const paused = this.snapshot.link === "paused";
    if (!this.foreground || !session || this.snapshot.busy || (this.snapshot.link !== "active" && !paused)) return;
    this.set({ busy: true, error: null });
    if (!paused) this.stopMedia();
    try {
      this.control(paused ? "resume" : "pause");
      const result = await (paused ? this.api.resume(session.id) : this.api.pause(session.id));
      if (this.snapshot.session?.id === session.id) this.set({ session: result });
    } catch (error) { this.set({ error: this.message(error, "The session state could not be changed.") }); }
    finally { this.set({ busy: false }); }
  }

  async end() {
    const session = this.snapshot.session;
    if (!session || terminal(session.status) || this.snapshot.busy) return;
    this.set({ busy: true, error: null });
    this.stopMedia(); this.control("session_end"); this.disconnect();
    this.set({ link: "disconnected" });
    try { this.set({ session: await this.api.end(session.id), link: "ended" }); }
    catch (error) { this.set({ error: this.message(error, "The session could not be ended. Retry when connected.") }); }
    finally { this.set({ busy: false }); }
  }
}
