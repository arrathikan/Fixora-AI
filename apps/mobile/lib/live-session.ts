import {
  AI_AUDIO_SAMPLE_RATE, AUDIO_SAMPLE_RATE, LiveConnection, liveSocketUrl, type LiveAudioSampleRate, type LiveConnectionState, type LiveControl, type LiveEvent,
  type LiveSession, type LiveSessionCreate, type LiveStatus, type LiveTicket,
} from "@fixora/shared/live";
import type { LiveApi } from "./live-api.ts";
import type { KnowledgeResult } from "@fixora/shared/knowledge";
import type { LiveLanguage } from "@fixora/shared/live";

type Connection = Pick<LiveConnection, "start" | "stop" | "sendControl" | "canSendMedia" | "sendAudio" | "sendImage">;
type ConnectOptions = {
  sessionId: string; socketUrl: string; ticket: () => Promise<LiveTicket>;
  onEvent: (event: LiveEvent) => void; onAudio: (bytes: Uint8Array, sampleRate?: LiveAudioSampleRate) => void;
  onState: (state: LiveConnectionState) => void;
};
type Audio = {
  startMicrophone(send: (bytes: Uint8Array, capturedAt: number) => void, level: (value: number) => void, failed: () => void, duplex?: boolean): Promise<void>;
  stopMicrophone(): Promise<void>;
  preparePlayback(activity?: (playing: boolean) => void, sampleRate?: LiveAudioSampleRate, failed?: () => void): Promise<void>;
  play(bytes: Uint8Array, sampleRate?: LiveAudioSampleRate): boolean;
  clearPlayback(): void;
  stopPlayback(): Promise<void>;
  close(): Promise<void>;
};

export function terminal(status: LiveStatus): boolean {
  return status === "completed" || status === "cancelled" || status === "expired" || status === "failed";
}

type Snapshot = {
  knowledge: KnowledgeResult | null;
  searchState: "idle" | "searching" | "failed";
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
  aiStatus: "off" | "connecting" | "ready" | "listening" | "processing" | "speaking" | "paused" | "unavailable" | "ended";
  aiSpeaking: boolean;
  aiNotice: string | null;
  transcript: TranscriptEntry[];
  usage: { input: number; output: number; total: number; estimate?: number } | null;
};

type TranscriptEntry = { id: number; speaker: "user" | "assistant"; text: string; final: boolean };
const MAX_TRANSCRIPT_ENTRIES = 20;
const MAX_TRANSCRIPT_LENGTH = 2000;
const MAX_PENDING_AI_BYTES = 24_000 * 2 * 3;

function providerMessage(code: string) {
  switch (code) {
    case "missing_api_key": case "missing_credentials": case "provider_not_configured": case "provider_disabled": case "ai_disabled": case "disabled": case "configuration_error":
      return "AI is unavailable because the service is disabled or its server configuration is incomplete.";
    case "unsupported_model": case "model_unavailable":
      return "The configured AI model is unavailable.";
    case "provider_authentication": case "provider_auth_failed": case "authentication_failed":
      return "The server could not authenticate with the AI provider.";
    case "quota_exhausted": case "rate_limited": case "usage_limit": case "provider_quota": case "daily_limit": case "capacity_exceeded":
      return "The AI service has reached its current usage limit.";
    case "provider_timeout": case "response_timeout": case "connection_timeout":
      return "The AI provider did not respond in time.";
    case "unsupported_media": case "invalid_audio_format": case "invalid_image_format":
      return "The AI service rejected the media format.";
    case "safety_blocked": case "response_withheld": case "unsafe_response":
      return "The AI response was withheld by Fixora’s observation-only safety policy.";
    case "expired": case "session_expired": case "duration_limit": return "The AI session has expired.";
    default: return "The AI service reported a provider issue. You can end the session or pause and resume to try again.";
  }
}

const initial: Snapshot = { session: null, link: "idle", camera: false, microphone: false, microphoneStarting: false,
  playback: "idle", level: 0, audioAcknowledged: 0, imageAcknowledged: 0, dropped: 0, discontinuities: 0, busy: false, error: null,
  aiStatus: "off", aiSpeaking: false, aiNotice: null, transcript: [], usage: null, knowledge: null, searchState: "idle" };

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
  private providerReady = false;
  private aiPlaybackGeneration = 0;
  private aiPlaybackReady = false;
  private aiPlaybackPreparing = false;
  private aiAcceptAudio = false;
  private pendingAiAudio: Uint8Array[] = [];
  private pendingAiBytes = 0;
  private transcriptId = 0;
  private search: AbortController | null = null;
  private awaitingEvidence = false;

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

  clearKnowledge() {
    this.search?.abort();
    this.search = null;
    this.awaitingEvidence = false;
    this.set({ knowledge: null, searchState: "idle" });
  }

  async ask(query: string, code: string, language: LiveLanguage) {
    const session = this.snapshot.session;
    if (!session || !this.active() || terminal(session.status) || this.snapshot.busy) return;
    this.clearKnowledge();
    const request = new AbortController();
    this.search = request;
    this.set({ searchState: "searching" });
    try {
      const knowledge = await this.api.searchKnowledge(session.device_id, language, query, code, request.signal);
      if (!request.signal.aborted && this.active()) this.set({ knowledge, searchState: "idle" });
    } catch {
      if (!request.signal.aborted && this.active()) this.set({ knowledge: null, searchState: "failed" });
    } finally {
      if (this.search === request) this.search = null;
    }
  }

  private stopAudio() {
    const generation = ++this.mediaGeneration;
    this.aiPlaybackGeneration++;
    this.aiPlaybackReady = false;
    this.aiPlaybackPreparing = false;
    this.aiAcceptAudio = false;
    this.pendingAiAudio = [];
    this.pendingAiBytes = 0;
    if (this.playbackTimer !== null) clearTimeout(this.playbackTimer);
    this.playbackTimer = null;
    this.set({ microphone: false, microphoneStarting: false, playback: "idle", aiSpeaking: false, level: 0 });
    void this.audio.close().catch(() => { if (this.foreground && generation === this.mediaGeneration) this.set({ error: "Audio cleanup could not be confirmed." }); });
  }

  private stopMedia() {
    this.clearKnowledge();
    this.connection?.sendControl("camera_disabled");
    this.connection?.sendControl("microphone_disabled");
    this.providerReady = false;
    this.set({ camera: false, transcript: [] }); this.stopAudio();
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
    this.set({ busy: false, link: this.snapshot.session && !terminal(this.snapshot.session.status) ? "disconnected" : this.snapshot.link,
      aiStatus: this.snapshot.session?.ai_consent ? "paused" : "off" });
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
      if (generation === this.lifecycle) this.set({ session, link: terminal(session.status) ? "ended" : "disconnected", busy: false,
        aiStatus: session.ai_consent ? "ended" : "off" });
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
      this.set({ session, busy: false, aiStatus: session.ai_consent ? "connecting" : "off" });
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
    const activateRequested = () => {
      if (!this.canCapture()) return;
      if (session.ai_consent) void this.prepareAiPlayback();
      const requested = captureOnReady;
      captureOnReady = { camera: false, microphone: false };
      if (requested.camera) this.setCamera(true);
      if (requested.microphone) void this.setMicrophone(true);
    };
    const candidate = this.connect({
      sessionId: session.id, socketUrl, ticket: () => this.api.ticket(session.id),
      onState: link => {
        if (this.connection !== candidate || !this.foreground) return;
        this.set({ link });
        if (link === "active") {
          if (session.ai_consent && !this.providerReady) this.set({ aiStatus: "connecting" });
          activateRequested();
        } else if (link !== "connecting") {
          captureOnReady = { camera: false, microphone: false };
          this.stopMedia();
          if (session.ai_consent) this.set({ aiStatus: link === "paused" ? "paused" : link === "reconnecting" ? "connecting" : "ended" });
          if (link === "disconnected") void this.refreshSession(session.id);
          if (link === "ended" || link === "failed") {
            this.connection = null;
            candidate.stop();
            void this.refreshSession(session.id);
          }
        }
      },
      onEvent: event => {
        if (this.connection !== candidate || !this.foreground) return;
        this.receiveEvent(event);
        if (event.type === "ai_ready") activateRequested();
      },
      onAudio: (bytes, sampleRate = AUDIO_SAMPLE_RATE) => {
        if (this.connection !== candidate || !this.active()) return;
        if (sampleRate === AI_AUDIO_SAMPLE_RATE) { this.receiveAiAudio(bytes); return; }
        if (session.ai_consent || this.snapshot.playback === "idle") return;
        try { if (!this.audio.play(bytes)) this.set({ error: "Test audio buffer was full or unavailable." }); }
        catch { this.stopAudio(); this.set({ error: "Test audio could not be played." }); }
      },
    });
    this.connection = candidate;
    this.set({ error: null, link: "connecting", aiStatus: session.ai_consent ? "connecting" : "off" });
    candidate.start();
  }

  private async refreshSession(id: string) {
    try {
      const session = await this.api.get(id);
      const previous = this.snapshot.session;
      if (previous?.id === id && (!terminal(previous.status) || terminal(session.status))) {
        if (terminal(session.status)) this.clearKnowledge();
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
      this.clearKnowledge();
      if (terminal(event.status)) this.set({ session: { ...this.snapshot.session, status: event.status } });
      void this.refreshSession(this.snapshot.session.id);
    } else if (event.type === "session_ready" && this.snapshot.session) {
      void this.refreshSession(this.snapshot.session.id);
    } else if (event.type === "error") {
      this.set({ error: event.code === "test_audio_unavailable" ? "Test audio is available only in development." : `Live service reported ${event.code.replaceAll("_", " ")}.` });
    } else if (this.snapshot.session?.ai_consent) {
      this.receiveAiEvent(event);
    }
  }

  private receiveAiEvent(event: LiveEvent) {
    switch (event.type) {
      case "ai_ready":
        if (event.context_reset) {
          this.clearKnowledge();
          this.clearAiPlayback();
        }
        this.providerReady = true;
        this.set({ aiStatus: "ready", aiNotice: event.context_reset ? "The AI connection restarted. Earlier conversation context may be lost." : null,
          ...(event.context_reset ? { transcript: [] } : {}) });
        break;
      case "ai_status":
        if (this.providerReady) this.set({ aiStatus: event.state });
        break;
      case "input_transcription":
        if (!this.providerReady || !this.active() || this.snapshot.busy) return;
        this.clearKnowledge();
        this.awaitingEvidence = event.final;
        this.appendTranscript("user", event.text, event.final);
        break;
      case "knowledge_result":
        if (!this.active() || !this.providerReady || !this.awaitingEvidence || this.snapshot.busy) return;
        this.awaitingEvidence = false;
        this.set({ knowledge: event.result });
        break;
      case "output_transcription":
        // The backend releases approved, complete transcripts before spoken output.
        if (!this.providerReady || !event.final || !event.text.trim()) return;
        if (this.aiAcceptAudio && this.snapshot.transcript.findLast(entry => entry.speaker === "assistant")?.text === event.text) return;
        this.clearAiPlayback();
        this.appendTranscript("assistant", event.text, true);
        this.aiAcceptAudio = true;
        this.set({ aiNotice: null });
        break;
      case "ai_interrupted":
        this.clearKnowledge();
        this.clearAiPlayback();
        this.set({ aiStatus: this.providerReady ? "ready" : this.snapshot.aiStatus });
        break;
      case "turn_completed":
        this.aiAcceptAudio = false;
        this.set({ aiStatus: this.providerReady ? "ready" : this.snapshot.aiStatus });
        break;
      case "usage_update":
        this.set({ usage: { input: event.input_tokens, output: event.output_tokens, total: event.total_tokens,
          estimate: event.estimated_cost_usd } });
        break;
      case "provider_error":
        this.clearKnowledge();
        this.clearAiPlayback();
        this.set({ aiNotice: providerMessage(event.code), aiStatus: this.providerReady ? "ready" : this.snapshot.aiStatus });
        break;
      case "ai_unavailable":
        this.stopMedia();
        this.set({ aiStatus: "unavailable", aiNotice: providerMessage(event.code) });
        break;
      case "ai_session_ended":
        this.stopMedia();
        this.set({ aiStatus: this.snapshot.link === "paused" || event.reason === "paused" ? "paused" : this.snapshot.aiStatus === "unavailable" ? "unavailable" : "ended",
          aiNotice: event.reason === "paused" ? null : providerMessage(event.reason) });
        break;
    }
  }

  /** Transcription deltas are unverified and kept only in a bounded screen-local list. */
  private appendTranscript(speaker: TranscriptEntry["speaker"], text: string, final: boolean) {
    const transcript = [...this.snapshot.transcript];
    const index = transcript.findLastIndex(entry => entry.speaker === speaker && !entry.final);
    if (index >= 0) {
      const previous = transcript[index];
      transcript[index] = { ...previous, text: (previous.text + text).slice(0, MAX_TRANSCRIPT_LENGTH), final };
    } else if (text.trim()) {
      transcript.push({ id: ++this.transcriptId, speaker, text: text.slice(0, MAX_TRANSCRIPT_LENGTH), final });
    }
    this.set({ transcript: transcript.slice(-MAX_TRANSCRIPT_ENTRIES) });
  }

  private clearAiPlayback() {
    this.aiAcceptAudio = false;
    this.pendingAiAudio = [];
    this.pendingAiBytes = 0;
    try { this.audio.clearPlayback(); }
    catch {
      this.aiPlaybackReady = false;
      this.aiPlaybackPreparing = false;
      const generation = ++this.aiPlaybackGeneration;
      void this.audio.stopPlayback().catch(() => {
        if (generation === this.aiPlaybackGeneration && this.active()) this.set({ aiNotice: "AI audio cleanup could not be confirmed." });
      });
    }
    this.set({ aiSpeaking: false });
  }

  stopAiPlayback() { this.clearAiPlayback(); }

  private async prepareAiPlayback() {
    if (!this.providerReady || !this.active() || this.aiPlaybackReady || this.aiPlaybackPreparing) return;
    const generation = ++this.aiPlaybackGeneration;
    const current = () => generation === this.aiPlaybackGeneration && this.providerReady && this.active();
    this.aiPlaybackPreparing = true;
    try {
      await this.audio.preparePlayback(playing => {
        if (current()) this.set({ aiSpeaking: playing });
      }, AI_AUDIO_SAMPLE_RATE, () => {
        if (current()) {
          this.aiPlaybackReady = false;
          this.clearAiPlayback();
          this.set({ aiNotice: "AI audio playback was interrupted by the device." });
        }
      });
      if (!current()) return;
      this.aiPlaybackReady = true;
      const pending = this.pendingAiAudio;
      this.pendingAiAudio = [];
      this.pendingAiBytes = 0;
      for (const bytes of pending) if (!this.playAiChunk(bytes)) break;
    } catch {
      if (current()) { this.clearAiPlayback(); this.set({ aiNotice: "AI audio playback could not be prepared." }); }
    } finally {
      if (generation === this.aiPlaybackGeneration) this.aiPlaybackPreparing = false;
    }
  }

  private receiveAiAudio(bytes: Uint8Array) {
    if (!this.snapshot.session?.ai_consent || !this.providerReady || !this.aiAcceptAudio || !this.active()) return;
    if (!this.aiPlaybackReady) {
      if (this.pendingAiBytes + bytes.byteLength <= MAX_PENDING_AI_BYTES) {
        this.pendingAiAudio.push(bytes);
        this.pendingAiBytes += bytes.byteLength;
        void this.prepareAiPlayback();
        return;
      }
    } else {
      this.playAiChunk(bytes);
      return;
    }
    this.clearAiPlayback();
    this.set({ aiNotice: "AI audio playback exceeded its buffer limit or could not be played." });
  }

  private playAiChunk(bytes: Uint8Array) {
    try { if (this.audio.play(bytes, AI_AUDIO_SAMPLE_RATE)) return true; } catch { /* Fail closed if playback is unavailable. */ }
    this.clearAiPlayback();
    this.set({ aiNotice: "AI audio playback exceeded its buffer limit or could not be played." });
    return false;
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
  private canCapture() { return this.active() && (!this.snapshot.session?.ai_consent || this.providerReady); }

  setCamera(enabled: boolean) {
    if (!enabled) { this.connection?.sendControl("camera_disabled"); this.set({ camera: false }); return; }
    if (this.canCapture() && this.snapshot.session?.camera_consent && this.connection?.sendControl("camera_enabled")) this.set({ camera: true });
  }

  cameraFailed(message: string) { this.setCamera(false); this.set({ error: message }); }

  sampleImage(bytes: Uint8Array, width: number, height: number, capturedAt: number) {
    if (this.canCapture() && this.snapshot.camera) this.connection?.sendImage(bytes, width, height, capturedAt);
  }

  private control(type: LiveControl) { return Boolean(this.connection?.sendControl(type)); }

  async setMicrophone(enabled: boolean) {
    if (!enabled) {
      this.control("microphone_disabled");
      if (this.snapshot.session?.ai_consent) {
        const generation = ++this.mediaGeneration;
        this.set({ microphone: false, microphoneStarting: false, level: 0 });
        try { await this.audio.stopMicrophone(); }
        catch { if (generation === this.mediaGeneration && this.foreground) this.set({ error: "Microphone cleanup could not be confirmed." }); }
      } else this.stopAudio();
      return;
    }
    if (!this.canCapture() || !this.snapshot.session?.microphone_consent || this.snapshot.microphoneStarting || this.snapshot.microphone) return;
    const duplex = Boolean(this.snapshot.session.ai_consent);
    if (!duplex) this.stopAudio();
    const generation = ++this.mediaGeneration;
    const current = () => generation === this.mediaGeneration && this.canCapture();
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
      }, duplex);
      if (!current()) return;
      if (!this.control("microphone_enabled")) { await this.setMicrophone(false); return; }
      this.set({ microphone: true, microphoneStarting: false });
    } catch (error) {
      if (current()) { await this.setMicrophone(false); this.set({ error: this.message(error, "Microphone capture could not be started.") }); }
    }
  }

  async testAudio() {
    if (!this.active() || this.snapshot.session?.ai_consent || this.snapshot.playback !== "idle") return;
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
    try { this.set({ session: await this.api.end(session.id), link: "ended", aiStatus: session.ai_consent ? "ended" : "off", aiNotice: null }); }
    catch (error) { this.set({ error: this.message(error, "The session could not be ended. Retry when connected.") }); }
    finally { this.set({ busy: false }); }
  }
}
