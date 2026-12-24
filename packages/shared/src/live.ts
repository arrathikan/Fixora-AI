import { isUuid } from "./passport.ts";
import { decodeKnowledgeResult, type KnowledgeResult } from "./knowledge.ts";

export const liveStatuses = ["created", "connecting", "active", "paused", "disconnected", "reconnecting", "completed", "cancelled", "failed", "expired"] as const;
export type LiveStatus = typeof liveStatuses[number];
export type LivePlatform = "web" | "ios" | "android";
export type LiveLanguage = "en" | "ta" | "si";
export type LiveSessionCreate = { device_id: string; client_platform: LivePlatform; camera_consent: boolean; microphone_consent: boolean; ai_consent?: boolean; ai_language?: LiveLanguage };
export type LiveSession = Omit<LiveSessionCreate, "ai_language"> & {
  id: string; status: LiveStatus; started_at: string; connected_at: string | null; ended_at: string | null;
  termination_reason: string | null; created_at: string; updated_at: string; expires_at: string;
  ai_language?: LiveLanguage | null; ai_provider?: string | null; ai_model?: string | null;
  ai_connections?: number; ai_input_tokens?: number; ai_output_tokens?: number; ai_total_tokens?: number;
};
export type LiveSessionPage = { items: LiveSession[]; total: number; limit: number; offset: number };
export type LiveTicket = { ticket: string; expires_at: string };
export type LiveControl = "camera_enabled" | "camera_disabled" | "microphone_enabled" | "microphone_disabled" | "pause" | "resume" | "heartbeat" | "session_end" | "test_audio";
export type LiveEvent =
  | { v: 1; type: "knowledge_result"; result: KnowledgeResult }
  | { v: 1; type: "session_ready" | "connection_status" | "session_end"; status: LiveStatus; session_id?: string }
  | { v: 1; type: "heartbeat" }
  | { v: 1; type: "media_acknowledgement"; media: "audio" | "image"; sequence: number; dropped?: boolean; discontinuity?: boolean }
  | { v: 1; type: "error"; code: string }
  | { v: 1; type: "ai_ready"; model?: string; language?: LiveLanguage; context_reset?: boolean }
  | { v: 1; type: "ai_unavailable" | "provider_error"; code: string }
  | { v: 1; type: "ai_status"; state: "listening" | "processing" | "speaking" }
  | { v: 1; type: "ai_interrupted" | "turn_completed" }
  | { v: 1; type: "ai_session_ended"; reason: string }
  | { v: 1; type: "input_transcription" | "output_transcription"; text: string; final: boolean }
  | { v: 1; type: "usage_update"; input_tokens: number; output_tokens: number; total_tokens: number; estimated_cost_usd?: number };
export type LiveConnectionState = "idle" | "connecting" | "active" | "paused" | "disconnected" | "reconnecting" | "ended" | "failed";

export const LIVE_PROTOCOL_VERSION = 1;
export const AUDIO_SAMPLE_RATE = 16_000;
export const AI_AUDIO_SAMPLE_RATE = 24_000;
export type LiveAudioSampleRate = typeof AUDIO_SAMPLE_RATE | typeof AI_AUDIO_SAMPLE_RATE;
export const MEDIA_HEADER_BYTES = 18;
export const MAX_IMAGE_BYTES = 192 * 1024;
export const MAX_IMAGE_WIDTH = 640;
export const MAX_IMAGE_HEIGHT = 480;
export const MAX_AUDIO_BYTES = 3200;
export const MIN_AUDIO_BYTES = 640;
export const MIN_AI_AUDIO_BYTES = 960;
export const MAX_AI_AUDIO_BYTES = 4800;
const MAX_BUFFERED_BYTES = 256 * 1024;
const HEARTBEAT_INTERVAL_MS = 10_000;
const HEARTBEAT_TIMEOUT_MS = 30_000;
const CONNECT_TIMEOUT_MS = 12_000;
const MAX_RECONNECT_ATTEMPTS = 5;

const platforms = ["web", "ios", "android"] as const;
export const liveLanguages = ["en", "ta", "si"] as const;
const terminalStatuses = new Set<LiveStatus>(["completed", "cancelled", "failed", "expired"]);

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isStatus(value: unknown): value is LiveStatus { return liveStatuses.some(status => status === value); }
function isPlatform(value: unknown): value is LivePlatform { return platforms.some(platform => platform === value); }
export function isLiveLanguage(value: unknown): value is LiveLanguage { return liveLanguages.some(language => language === value); }
function code(value: unknown): value is string { return typeof value === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(value); }
function modelName(value: unknown): value is string { return typeof value === "string" && /^[a-zA-Z0-9_./:-]{1,128}$/.test(value); }
function timestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}
function integer(value: unknown, minimum: number, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}
function invalid(): never { throw new Error("The live-media service returned an invalid response."); }
function envelope(value: unknown): Record<string, unknown> {
  if (!object(value) || value.error !== null || !object(value.data)) return invalid();
  return value.data;
}
function sessionValue(value: unknown): LiveSession {
  if (!object(value) || !isUuid(value.id) || !isUuid(value.device_id) || !isStatus(value.status) ||
    !isPlatform(value.client_platform) || typeof value.camera_consent !== "boolean" || typeof value.microphone_consent !== "boolean" ||
    !timestamp(value.started_at) || (value.connected_at !== null && !timestamp(value.connected_at)) ||
    (value.ended_at !== null && !timestamp(value.ended_at)) ||
    (value.termination_reason !== null && (typeof value.termination_reason !== "string" || value.termination_reason.length > 120)) ||
    !timestamp(value.created_at) || !timestamp(value.updated_at) || !timestamp(value.expires_at) ||
    (value.ai_consent !== undefined && typeof value.ai_consent !== "boolean") ||
    (value.ai_language !== undefined && value.ai_language !== null && !isLiveLanguage(value.ai_language)) ||
    (value.ai_provider !== undefined && value.ai_provider !== null && !modelName(value.ai_provider)) ||
    (value.ai_model !== undefined && value.ai_model !== null && !modelName(value.ai_model)) ||
    (value.ai_connections !== undefined && !integer(value.ai_connections, 0)) ||
    (value.ai_input_tokens !== undefined && !integer(value.ai_input_tokens, 0)) ||
    (value.ai_output_tokens !== undefined && !integer(value.ai_output_tokens, 0)) ||
    (value.ai_total_tokens !== undefined && !integer(value.ai_total_tokens, 0))) return invalid();
  return { id: value.id, device_id: value.device_id, status: value.status, client_platform: value.client_platform,
    camera_consent: value.camera_consent, microphone_consent: value.microphone_consent,
    started_at: value.started_at, connected_at: value.connected_at, ended_at: value.ended_at,
    termination_reason: value.termination_reason, created_at: value.created_at, updated_at: value.updated_at, expires_at: value.expires_at,
    ...(value.ai_consent !== undefined ? { ai_consent: value.ai_consent } : {}),
    ...(value.ai_language !== undefined ? { ai_language: value.ai_language } : {}),
    ...(value.ai_provider !== undefined ? { ai_provider: value.ai_provider } : {}),
    ...(value.ai_model !== undefined ? { ai_model: value.ai_model } : {}),
    ...(value.ai_connections !== undefined ? { ai_connections: value.ai_connections } : {}),
    ...(value.ai_input_tokens !== undefined ? { ai_input_tokens: value.ai_input_tokens } : {}),
    ...(value.ai_output_tokens !== undefined ? { ai_output_tokens: value.ai_output_tokens } : {}),
    ...(value.ai_total_tokens !== undefined ? { ai_total_tokens: value.ai_total_tokens } : {}) };
}
export function decodeLiveSession(value: unknown): LiveSession { return sessionValue(envelope(value)); }
export function decodeLiveSessions(value: unknown): LiveSessionPage {
  const data = envelope(value);
  if (!Array.isArray(data.items) || !integer(data.total, 0) || !integer(data.offset, 0) || !integer(data.limit, 1, 100) ||
    data.items.length > data.limit || data.items.length > data.total) return invalid();
  return { items: data.items.map(sessionValue), total: data.total, limit: data.limit, offset: data.offset };
}
export function decodeLiveTicket(value: unknown): LiveTicket {
  const data = envelope(value);
  if (typeof data.ticket !== "string" || !/^[A-Za-z0-9_-]{32,256}$/.test(data.ticket) || !timestamp(data.expires_at)) return invalid();
  return { ticket: data.ticket, expires_at: data.expires_at };
}

function privateHost(hostname: string) {
  return hostname === "localhost" || hostname === "[::1]" || /^127\.\d+\.\d+\.\d+$/.test(hostname) ||
    /^10\.\d+\.\d+\.\d+$/.test(hostname) || /^192\.168\.\d+\.\d+$/.test(hostname) || /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(hostname);
}
export function liveSocketUrl(apiOrigin: string, sessionId: string, allowInsecure = false): string {
  if (!isUuid(sessionId)) throw new Error("Invalid live session identifier.");
  const url = new URL(apiOrigin);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
    (url.protocol !== "https:" && !(allowInsecure && url.protocol === "http:" && privateHost(url.hostname)))) {
    throw new Error("Secure WebSocket configuration is required.");
  }
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = `/api/v1/live/ws/${sessionId}`;
  return url.href;
}

export type MediaPacket = { kind: 1 | 2 | 3 | 4; sequence: number; captureAt: number; width: number; height: number; payload: Uint8Array };

function validMedia(kind: number, payload: Uint8Array, width: number, height: number) {
  if (kind === 2) return integer(width, 1, MAX_IMAGE_WIDTH) && integer(height, 1, MAX_IMAGE_HEIGHT) && payload.length > 0 && payload.length <= MAX_IMAGE_BYTES;
  if (width !== 0 || height !== 0 || payload.length % 2 !== 0) return false;
  if (kind === 4) return payload.length >= MIN_AI_AUDIO_BYTES && payload.length <= MAX_AI_AUDIO_BYTES;
  return (kind === 1 || kind === 3) && payload.length >= MIN_AUDIO_BYTES && payload.length <= MAX_AUDIO_BYTES;
}

export function encodeMedia(packet: MediaPacket): ArrayBuffer {
  if (!validMedia(packet.kind, packet.payload, packet.width, packet.height) || !integer(packet.sequence, 0, 0xffffffff) || !Number.isFinite(packet.captureAt) || packet.captureAt <= 0) throw new Error("Invalid media packet.");
  const buffer = new ArrayBuffer(MEDIA_HEADER_BYTES + packet.payload.byteLength);
  const view = new DataView(buffer);
  view.setUint8(0, LIVE_PROTOCOL_VERSION);
  view.setUint8(1, packet.kind);
  view.setUint32(2, packet.sequence);
  view.setFloat64(6, packet.captureAt);
  view.setUint16(14, packet.width);
  view.setUint16(16, packet.height);
  new Uint8Array(buffer, MEDIA_HEADER_BYTES).set(packet.payload);
  return buffer;
}

export function decodeMedia(buffer: ArrayBuffer): MediaPacket {
  if (buffer.byteLength <= MEDIA_HEADER_BYTES || buffer.byteLength > MAX_IMAGE_BYTES + MEDIA_HEADER_BYTES) throw new Error("Invalid media size.");
  const view = new DataView(buffer);
  const kind = view.getUint8(1);
  const sequence = view.getUint32(2);
  const captureAt = view.getFloat64(6);
  const width = view.getUint16(14);
  const height = view.getUint16(16);
  const payload = new Uint8Array(buffer, MEDIA_HEADER_BYTES);
  if (view.getUint8(0) !== LIVE_PROTOCOL_VERSION || (kind !== 1 && kind !== 2 && kind !== 3 && kind !== 4) ||
    !validMedia(kind, payload, width, height) || !Number.isFinite(captureAt) || captureAt <= 0) throw new Error("Invalid media packet.");
  return { kind, sequence, captureAt, width, height, payload };
}

export function decodeLiveEvent(raw: string): LiveEvent {
  if (raw.length > 256 * 1024) return invalid();
  const value: unknown = JSON.parse(raw);
  if (!object(value) || value.v !== 1) return invalid();
  const type = value.type;
  if (type === "knowledge_result") return { v: 1, type, result: decodeKnowledgeResult(value.result) };
  if (raw.length > 4096) return invalid();
  if (type === "heartbeat") return { v: 1, type };
  if ((type === "session_ready" || type === "connection_status" || type === "session_end") && isStatus(value.status) && (value.session_id === undefined || isUuid(value.session_id))) {
    return { v: 1, type, status: value.status, ...(value.session_id ? { session_id: value.session_id } : {}) };
  }
  if (type === "media_acknowledgement" && (value.media === "audio" || value.media === "image") && integer(value.sequence, 0, 0xffffffff) &&
    (value.dropped === undefined || typeof value.dropped === "boolean") && (value.discontinuity === undefined || typeof value.discontinuity === "boolean")) {
    return { v: 1, type, media: value.media, sequence: value.sequence, dropped: value.dropped, discontinuity: value.discontinuity };
  }
  if ((type === "error" || type === "ai_unavailable" || type === "provider_error") && code(value.code)) return { v: 1, type, code: value.code };
  if (type === "ai_ready" && (value.model === undefined || modelName(value.model)) &&
    (value.language === undefined || isLiveLanguage(value.language)) && (value.context_reset === undefined || typeof value.context_reset === "boolean")) {
    return { v: 1, type, model: value.model, language: value.language, context_reset: value.context_reset };
  }
  if (type === "ai_status" && (value.state === "listening" || value.state === "processing" || value.state === "speaking")) return { v: 1, type, state: value.state };
  if (type === "ai_interrupted" || type === "turn_completed") return { v: 1, type };
  if (type === "ai_session_ended" && code(value.reason)) return { v: 1, type, reason: value.reason };
  if ((type === "input_transcription" || type === "output_transcription") && typeof value.text === "string" && value.text.length <= 2000 &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value.text) && typeof value.final === "boolean") return { v: 1, type, text: value.text, final: value.final };
  if (type === "usage_update" && integer(value.input_tokens, 0) && integer(value.output_tokens, 0) && integer(value.total_tokens, 0) &&
    (value.estimated_cost_usd === undefined || (typeof value.estimated_cost_usd === "number" && Number.isFinite(value.estimated_cost_usd) && value.estimated_cost_usd >= 0))) {
    return { v: 1, type, input_tokens: value.input_tokens, output_tokens: value.output_tokens, total_tokens: value.total_tokens, estimated_cost_usd: value.estimated_cost_usd };
  }
  return invalid();
}

type LiveConnectionOptions = {
  sessionId: string;
  socketUrl: string;
  ticket: () => Promise<LiveTicket>;
  onEvent?: (event: LiveEvent) => void;
  onAudio?: (bytes: Uint8Array, sampleRate: LiveAudioSampleRate) => void;
  onState?: (state: LiveConnectionState) => void;
  socketFactory?: (url: string) => WebSocket;
};

/** Single socket, bounded retries and no replay queue. Capture is controlled by the client. */
export class LiveConnection {
  private options: LiveConnectionOptions;
  private socket: WebSocket | null = null;
  private state: LiveConnectionState = "idle";
  private running = false;
  private generation = 0;
  private attempts = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private lastReceived = 0;
  private audioSequence = 0;
  private imageSequence = 0;
  private outputSequence: number | null = null;
  private aiReady = false;
  private outstandingAudio = new Map<number, number>();
  private outstandingImages = new Map<number, number>();

  constructor(options: LiveConnectionOptions) { this.options = options; }

  private publish(state: LiveConnectionState) {
    if (this.state === state) return;
    this.state = state;
    this.options.onState?.(state);
  }

  private clearTimers() {
    if (this.timer !== null) clearTimeout(this.timer);
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.timer = null; this.heartbeat = null;
  }

  private closeSocket() {
    this.clearTimers();
    this.outstandingAudio.clear();
    this.outstandingImages.clear();
    this.outputSequence = null;
    this.aiReady = false;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = null; socket.onmessage = null; socket.onclose = null; socket.onerror = null;
      try { socket.close(); } catch { /* connection already closed */ }
    }
  }

  start() {
    if (this.running) return;
    this.running = true; this.attempts = 0; this.generation++;
    void this.connect(this.generation);
  }

  stop() { this.finish("ended"); }

  private finish(state: "ended" | "failed") {
    this.running = false; this.generation++;
    this.closeSocket(); this.publish(state);
  }

  private retry(generation: number) {
    if (!this.running || generation !== this.generation) return;
    this.closeSocket();
    this.publish("disconnected");
    if (this.attempts >= MAX_RECONNECT_ATTEMPTS) { this.finish("failed"); return; }
    const delay = Math.min(8000, 500 * 2 ** this.attempts) + Math.floor(Math.random() * 250);
    this.attempts++;
    this.timer = setTimeout(() => void this.connect(generation), delay);
  }

  private async connect(generation: number) {
    if (!this.running || generation !== this.generation) return;
    this.clearTimers();
    this.publish(this.attempts ? "reconnecting" : "connecting");
    let ticket: LiveTicket;
    try {
      ticket = await Promise.race([
        this.options.ticket(),
        new Promise<never>((_, reject) => { this.timer = setTimeout(() => reject(new Error("Ticket request timed out.")), CONNECT_TIMEOUT_MS); }),
      ]);
    } catch { this.retry(generation); return; }
    if (!this.running || generation !== this.generation) return;
    this.clearTimers();
    let socket: WebSocket;
    try { socket = this.options.socketFactory?.(this.options.socketUrl) ?? new WebSocket(this.options.socketUrl); }
    catch { this.retry(generation); return; }
    this.socket = socket;
    this.audioSequence = 0; this.imageSequence = 0;
    socket.binaryType = "arraybuffer";
    const current = () => this.running && generation === this.generation && this.socket === socket;
    this.timer = setTimeout(() => { if (current()) this.retry(generation); }, CONNECT_TIMEOUT_MS);
    socket.onopen = () => {
      if (!current()) return;
      try { socket.send(JSON.stringify({ v: 1, type: "authenticate", ticket: ticket.ticket })); }
      catch { this.retry(generation); }
    };
    socket.onmessage = event => {
      if (!current()) return;
      this.lastReceived = Date.now();
      try {
        if (typeof event.data === "string") this.handleEvent(decodeLiveEvent(event.data), generation);
        else if (event.data instanceof ArrayBuffer) {
          const packet = decodeMedia(event.data);
          if ((packet.kind === 3 || (packet.kind === 4 && this.aiReady)) && this.state === "active") {
            const difference = this.outputSequence === null ? 1 : (packet.sequence - this.outputSequence) >>> 0;
            if (difference !== 0 && difference < 0x80000000) {
              this.outputSequence = packet.sequence;
              this.options.onAudio?.(packet.payload, packet.kind === 4 ? AI_AUDIO_SAMPLE_RATE : AUDIO_SAMPLE_RATE);
            }
          }
        } else throw new Error("Unsupported server data.");
      } catch { this.options.onEvent?.({ v: 1, type: "error", code: "invalid_server_message" }); this.finish("failed"); }
    };
    socket.onerror = () => { if (current()) this.retry(generation); };
    socket.onclose = event => {
      if (!current()) return;
      if ([4403, 4409, 1008].includes(event.code)) this.finish("failed");
      else if (event.code === 4404) this.finish("ended");
      else this.retry(generation);
    };
  }

  private handleEvent(event: LiveEvent, generation: number) {
    if ("session_id" in event && event.session_id && event.session_id !== this.options.sessionId) throw new Error("Incorrect session.");
    if (event.type === "session_ready") {
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = null; this.attempts = 0;
      this.lastReceived = Date.now();
      if (this.heartbeat !== null) clearInterval(this.heartbeat);
      this.heartbeat = setInterval(() => {
        const oldest = Math.min(...this.outstandingAudio.values(), ...this.outstandingImages.values());
        if (Date.now() - this.lastReceived > HEARTBEAT_TIMEOUT_MS || Date.now() - oldest > HEARTBEAT_TIMEOUT_MS) this.retry(generation);
        else this.sendControl("heartbeat");
      }, HEARTBEAT_INTERVAL_MS);
    }
    if (event.type === "session_ready" || event.type === "connection_status" || event.type === "session_end") {
      if (terminalStatuses.has(event.status) || event.type === "session_end") {
        this.options.onEvent?.(event); this.finish(event.status === "failed" ? "failed" : "ended"); return;
      }
      if (event.status === "active" || event.status === "paused") this.publish(event.status);
    }
    if (event.type === "media_acknowledgement") {
      (event.media === "audio" ? this.outstandingAudio : this.outstandingImages).delete(event.sequence);
    }
    if (event.type === "ai_ready") this.aiReady = true;
    if (event.type === "ai_unavailable" || event.type === "ai_session_ended") this.aiReady = false;
    this.options.onEvent?.(event);
  }

  sendControl(type: LiveControl): boolean {
    if (!this.socket || this.socket.readyState !== 1 || !["active", "paused"].includes(this.state)) return false;
    try { this.socket.send(JSON.stringify({ v: 1, type })); return true; }
    catch { this.retry(this.generation); return false; }
  }

  canSendMedia() {
    if (this.state !== "active" || !this.socket || this.socket.readyState !== 1) return false;
    // React Native does not report bufferedAmount reliably. A bounded application
    // acknowledgement window limits native and browser in-flight media alike.
    const writable = !Number.isFinite(this.socket.bufferedAmount) || this.socket.bufferedAmount <= MAX_BUFFERED_BYTES;
    return writable && (this.outstandingAudio.size < 8 || this.outstandingImages.size < 1);
  }

  private sendMedia(packet: MediaPacket): boolean {
    if (!this.canSendMedia() || !this.socket) return false;
    const pending = packet.kind === 1 ? this.outstandingAudio : this.outstandingImages;
    if (pending.size >= (packet.kind === 1 ? 8 : 1)) return false;
    try { this.socket.send(encodeMedia(packet)); pending.set(packet.sequence, Date.now()); return true; }
    catch { return false; }
  }

  sendAudio(bytes: Uint8Array, captureAt = Date.now()): boolean {
    return this.sendMedia({ kind: 1, sequence: this.audioSequence++ >>> 0, captureAt, width: 0, height: 0, payload: bytes });
  }

  sendImage(bytes: Uint8Array, width: number, height: number, captureAt = Date.now()): boolean {
    return this.sendMedia({ kind: 2, sequence: this.imageSequence++ >>> 0, captureAt, width, height, payload: bytes });
  }
}
