"use client";

import Link from "next/link";
import type { KnowledgeResult } from "@fixora/shared/knowledge";
import { KnowledgePanel } from "./knowledge";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Camera, CameraOff, Mic, MicOff, Pause, Play, RotateCw, Volume2, Square } from "lucide-react";
import { AI_AUDIO_SAMPLE_RATE, AUDIO_SAMPLE_RATE, decodeLiveSession, decodeLiveTicket, LiveConnection, liveSocketUrl, type LiveConnectionState, type LiveEvent, type LiveLanguage, type LiveSession } from "@fixora/shared/live";
import { deviceTitle, type DeviceInfo } from "@fixora/shared/passport";
import { isTerminalSession, liveDuration, liveStatusLabel, liveTime } from "../lib/live-presentation";
import { PcmPlayback, WebCapture, type MediaState } from "../lib/live-media";
import { aiErrorMessage, appendTranscript, emptyTranscript, interruptTranscript } from "../lib/live-ai-presentation";

type Props = {
  devices: DeviceInfo[];
  initialDeviceId: string | null;
  initialSession: LiveSession | null;
  preferredLanguage: LiveLanguage;
  csrf: string;
  apiOrigin: string;
  allowInsecure: boolean;
  sampleIntervalMs: number;
};
type Counts = { images: number; audio: number; dropped: number; discontinuities: number };
const emptyCounts = { images: 0, audio: 0, dropped: 0, discontinuities: 0 };
const mediaLabels: Record<MediaState, string> = { off: "Off", requesting: "Requesting permission", on: "On", denied: "Permission denied", unavailable: "Unavailable" };
const errorMessages: Record<string, string> = {
  test_audio_unavailable: "The development test audio source is unavailable.", session_not_active: "Resume the session before requesting test audio.",
  permission_required: "Enable the media source before sending it.", rate_limited: "The media gateway is limiting traffic. Some data may be dropped.",
  invalid_server_message: "The live media connection returned an unsupported response.",
};
type AiState = "connecting" | "ready" | "listening" | "processing" | "speaking" | "paused" | "disconnected" | "unavailable" | "ended";
const aiLabels: Record<AiState, string> = {
  connecting: "Connecting to AI", ready: "AI ready", listening: "Listening", processing: "Processing response",
  speaking: "Speaking", paused: "AI paused", disconnected: "AI disconnected", unavailable: "AI unavailable", ended: "AI connection ended",
};
type Usage = Extract<LiveEvent, { type: "usage_update" }>;

function subscribeNetwork(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => { window.removeEventListener("online", notify); window.removeEventListener("offline", notify); };
}
function onlineSnapshot() { return navigator.onLine; }
function serverSnapshot() { return null; }

async function liveRequest(csrf: string, fields: object): Promise<unknown> {
  const response = await fetch("/api/live", {
    method: "POST", cache: "no-store", credentials: "same-origin", redirect: "error",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
    body: JSON.stringify(fields), signal: AbortSignal.timeout(10_000),
  });
  const data: unknown = await response.json();
  if (!response.ok) {
    const message = data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error : "The live session request could not be completed.";
    throw new Error(message);
  }
  return data;
}

type MediaInput = { id: string; label: string };
function inputOptions(devices: MediaDeviceInfo[], kind: "videoinput" | "audioinput", label: string): MediaInput[] {
  return devices.filter(device => device.kind === kind && device.deviceId).map((device, index) => ({ id: device.deviceId, label: device.label || `${label} ${index + 1}` }));
}

export function LiveSessionPanel({ devices, initialDeviceId, initialSession, preferredLanguage, csrf, apiOrigin, allowInsecure, sampleIntervalMs }: Props) {
  const [session, setSession] = useState(initialSession);
  const sessionRef = useRef(initialSession);
  const [selectedId, setSelectedId] = useState(initialSession?.device_id ?? initialDeviceId ?? devices[0]?.id ?? "");
  const [cameraConsent, setCameraConsent] = useState(initialSession?.camera_consent ?? false);
  const [microphoneConsent, setMicrophoneConsent] = useState(initialSession?.microphone_consent ?? false);
  const [aiConsent, setAiConsent] = useState(initialSession?.ai_consent ?? false);
  const [aiLanguage, setAiLanguage] = useState<LiveLanguage>(initialSession?.ai_language ?? preferredLanguage);
  const [aiState, setAiState] = useState<AiState>("disconnected");
  const [aiModel, setAiModel] = useState<string | null>(initialSession?.ai_model ?? null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  // A new turn remounts the evidence panel, aborting any older search or private image request.
  const [evidence, setEvidence] = useState<{ turn: number; result: KnowledgeResult | null }>({ turn: 0, result: null });
  const awaitingSpeechResult = useRef(false);
  const clearEvidence = useCallback(() => {
    awaitingSpeechResult.current = false;
    setEvidence(previous => ({ turn: previous.turn + 1, result: null }));
  }, []);
  const [transcript, setTranscript] = useState(emptyTranscript);
  const [usage, setUsage] = useState<Usage | null>(null);
  const aiReadyRef = useRef(false);
  const aiSpeakingRef = useRef(false);
  const [camera, setCamera] = useState<MediaState>("off");
  const [microphone, setMicrophone] = useState<MediaState>("off");
  const [micUsed, setMicUsed] = useState(false);
  const cameraRef = useRef<MediaState>("off");
  const micRef = useRef<MediaState>("off");
  const cameraAuthorized = useRef(false);
  const micAuthorized = useRef(false);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [cameraId, setCameraId] = useState("");
  const [micId, setMicId] = useState("");
  const [cameraInputs, setCameraInputs] = useState<MediaInput[]>([]);
  const [microphoneInputs, setMicrophoneInputs] = useState<MediaInput[]>([]);
  const [level, setLevel] = useState(0);
  const [playbackStatus, setPlaybackStatus] = useState("Audio off");
  const [connectionState, setConnectionState] = useState<LiveConnectionState>("idle");
  const [counts, setCounts] = useState<Counts>(emptyCounts);
  const countsRef = useRef<Counts>({ ...emptyCounts });
  const [time, setTime] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [audioBusy, setAudioBusy] = useState(false);
  const audioBusyRef = useRef(false);
  const audioTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generation = useRef(0);
  const mounted = useRef(false);
  const video = useRef<HTMLVideoElement>(null);
  const capture = useRef<WebCapture | null>(null);
  const playback = useRef<PcmPlayback | null>(null);
  const connection = useRef<LiveConnection | null>(null);
  const online = useSyncExternalStore(subscribeNetwork, onlineSnapshot, serverSnapshot);

  const device = devices.find(item => item.id === selectedId);
  const terminal = Boolean(session && isTerminalSession(session.status));
  const connected = connectionState === "active" || connectionState === "paused";
  const canEnableMedia = !terminal && (!session || (session.status === "active" && connectionState === "active" &&
    (!session.ai_consent || ["ready", "listening", "processing", "speaking"].includes(aiState))));
  const aiEnabled = session ? session.ai_consent === true : aiConsent;
  const latestFinalTranscript = transcript.entries.findLast(entry => entry.final);

  const publishSession = useCallback((next: LiveSession | null) => {
    sessionRef.current = next;
    if (mounted.current) setSession(next);
  }, []);

  const refreshInputs = useCallback(async () => {
    try {
      const available = await navigator.mediaDevices?.enumerateDevices();
      if (!available || !mounted.current) return;
      setCameraInputs(inputOptions(available, "videoinput", "Camera"));
      setMicrophoneInputs(inputOptions(available, "audioinput", "Microphone"));
    } catch { /* Permission status is reflected by the capture control. */ }
  }, []);

  const stopMedia = useCallback(() => {
    cameraAuthorized.current = false;
    micAuthorized.current = false;
    capture.current?.stop();
    playback.current?.stop();
    audioBusyRef.current = false;
    if (audioTimeout.current !== null) clearTimeout(audioTimeout.current);
    audioTimeout.current = null;
    if (mounted.current) setAudioBusy(false);
  }, []);

  const stopConnection = useCallback(() => {
    const previous = connection.current;
    connection.current = null;
    previous?.stop();
    aiReadyRef.current = false;
    aiSpeakingRef.current = false;
    if (mounted.current) clearEvidence();
    if (mounted.current && sessionRef.current?.ai_consent) {
      setAiState("disconnected");
      setTranscript(emptyTranscript);
    }
    if (mounted.current) setConnectionState("disconnected");
  }, [clearEvidence]);

  useEffect(() => {
    mounted.current = true;
    function hide() {
      if (document.visibilityState === "hidden") {
        clearEvidence();
        if (sessionRef.current?.ai_consent || (!sessionRef.current && busyRef.current)) leave();
        else stopMedia();
      }
    }
    function leave() {
      generation.current += 1;
      stopMedia(); stopConnection();
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
    function offline() {
      clearEvidence();
      if (sessionRef.current?.ai_consent || (!sessionRef.current && busyRef.current)) leave();
      else stopMedia();
    }
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", leave);
    window.addEventListener("offline", offline);
    navigator.mediaDevices?.addEventListener("devicechange", refreshInputs);
    const discover = setTimeout(() => void refreshInputs(), 0);
    return () => {
      mounted.current = false;
      generation.current += 1;
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("offline", offline);
      navigator.mediaDevices?.removeEventListener("devicechange", refreshInputs);
      clearTimeout(discover);
      stopMedia(); stopConnection();
      capture.current = null; playback.current = null;
    };
  }, [stopMedia, stopConnection, refreshInputs, clearEvidence]);

  useEffect(() => {
    if (!session || terminal) return;
    const interval = setInterval(() => {
      setTime(Date.now());
      setCounts({ ...countsRef.current });
    }, 1000);
    return () => clearInterval(interval);
  }, [session, terminal]);

  function ensureCapture() {
    if (capture.current) return capture.current;
    if (!video.current) return null;
    capture.current = new WebCapture({
      video: video.current,
      sampleIntervalMs,
      onCamera: state => {
        const wasOn = cameraRef.current === "on";
        cameraRef.current = state;
        if (state === "on" || wasOn) cameraAuthorized.current = connection.current?.sendControl(state === "on" ? "camera_enabled" : "camera_disabled") === true && state === "on";
        if (mounted.current) setCamera(state);
        if (state === "on") void refreshInputs();
      },
      onMicrophone: state => {
        const wasOn = micRef.current === "on";
        micRef.current = state;
        if (state === "on" || wasOn) micAuthorized.current = connection.current?.sendControl(state === "on" ? "microphone_enabled" : "microphone_disabled") === true && state === "on";
        if (mounted.current) { setMicrophone(state); if (state === "on") setMicUsed(true); }
        if (state === "on") void refreshInputs();
      },
      onLevel: value => { if (mounted.current) setLevel(value); },
      canSend: () => document.visibilityState === "visible" && sessionRef.current?.status === "active" &&
        (!sessionRef.current.ai_consent || aiReadyRef.current) && connection.current?.canSendMedia() === true,
      onImage: (bytes, width, height, capturedAt) => { if (cameraAuthorized.current) connection.current?.sendImage(bytes, width, height, capturedAt); },
      onAudio: (bytes, capturedAt) => { if (micAuthorized.current) connection.current?.sendAudio(bytes, capturedAt); },
    });
    return capture.current;
  }

  async function refreshSession(id: string) {
    try {
      const next = decodeLiveSession(await liveRequest(csrf, { operation: "read", id }));
      if (mounted.current && sessionRef.current?.id === id) publishSession(next);
    } catch { if (mounted.current) setNotice("Session details could not be refreshed. Check Repair History for the latest status."); }
  }

  function ensurePlayback() {
    return playback.current ?? (playback.current = new PcmPlayback(status => {
      if (!mounted.current) return;
      setPlaybackStatus(status);
      if (["Test audio played", "Audio playback unavailable", "Audio playback interrupted"].includes(status)) {
        audioBusyRef.current = false; setAudioBusy(false);
        if (audioTimeout.current !== null) clearTimeout(audioTimeout.current);
        audioTimeout.current = null;
      }
    }));
  }

  async function prepareAiAudio() {
    if (document.visibilityState !== "visible") return;
    const player = ensurePlayback();
    if (!player.isPrepared("ai")) await player.prepare("ai");
  }

  function handleEvent(event: LiveEvent, active: LiveConnection, id: string) {
    if (connection.current !== active || !mounted.current) return;
    if (event.type === "media_acknowledgement") {
      if (!event.dropped) {
        if (event.media === "image") countsRef.current.images++;
        else countsRef.current.audio++;
      } else countsRef.current.dropped++;
      if (event.discontinuity) countsRef.current.discontinuities++;
      return;
    }
    if (event.type === "error") {
      if (event.code === "test_audio_unavailable" || event.code === "session_not_active") cancelPlayback();
      setNotice(errorMessages[event.code] ?? `The media gateway reported ${event.code.replaceAll("_", " ")}.`);
      return;
    }
    if (event.type === "session_ready" || event.type === "connection_status" || event.type === "session_end") {
      const existing = sessionRef.current;
      if (existing?.id !== id) return;
      if (event.status !== "active") clearEvidence();
      if (existing.status !== event.status) publishSession({ ...existing, status: event.status });
      if (event.type === "session_ready" && event.status === "active") {
        cameraAuthorized.current = cameraRef.current === "on" && active.sendControl("camera_enabled");
        micAuthorized.current = micRef.current === "on" && active.sendControl("microphone_enabled");
      }
      if (event.type === "session_end" || isTerminalSession(event.status)) {
        stopMedia(); setCounts({ ...countsRef.current });
        aiReadyRef.current = false; aiSpeakingRef.current = false; setAiState("ended"); clearEvidence(); setTranscript(emptyTranscript);
        void refreshSession(id);
      }
      return;
    }
    if (!sessionRef.current?.ai_consent) return;
    switch (event.type) {
      case "knowledge_result":
        if (awaitingSpeechResult.current && aiReadyRef.current && sessionRef.current.id === id &&
          sessionRef.current.status === "active" && document.visibilityState === "visible" && !busyRef.current) {
          awaitingSpeechResult.current = false;
          setEvidence(previous => ({ turn: previous.turn + 1, result: event.result }));
        }
        break;
      case "ai_ready":
        aiReadyRef.current = true;
        aiSpeakingRef.current = false;
        setAiModel(event.model ?? sessionRef.current.ai_model ?? null);
        if (event.language) setAiLanguage(event.language);
        setAiState("ready");
        setAiNotice(event.context_reset ? "A new AI connection started. Earlier conversation context may have been lost." : null);
        if (event.context_reset) {
          playback.current?.clear();
          clearEvidence(); setTranscript(emptyTranscript);
        }
        break;
      case "ai_status":
        if (aiReadyRef.current) {
          aiSpeakingRef.current = event.state === "speaking";
          setAiState(event.state);
        }
        break;
      case "ai_interrupted":
        clearEvidence();
        aiSpeakingRef.current = false;
        playback.current?.clear(); setTranscript(interruptTranscript);
        if (aiReadyRef.current) setAiState("listening");
        break;
      case "input_transcription":
        if (aiReadyRef.current) {
          clearEvidence();
          awaitingSpeechResult.current = event.final && sessionRef.current.status === "active" && !busyRef.current;
          setTranscript(previous => appendTranscript(previous, "user", event.text, event.final));
        }
        break;
      case "output_transcription":
        if (aiReadyRef.current && event.final) {
          setTranscript(previous => appendTranscript(previous, "assistant", event.text, true));
          setAiNotice(previous => previous === aiErrorMessage("safety_blocked") ? null : previous);
        }
        break;
      case "turn_completed":
        aiSpeakingRef.current = false;
        if (aiReadyRef.current) setAiState("ready");
        break;
      case "usage_update":
        setUsage(event);
        break;
      case "provider_error":
        clearEvidence();
        aiSpeakingRef.current = false;
        setAiNotice(aiErrorMessage(event.code));
        playback.current?.clear();
        setTranscript(interruptTranscript);
        break;
      case "ai_unavailable":
        aiReadyRef.current = false; aiSpeakingRef.current = false;
        stopMedia();
        setAiState("unavailable"); setAiNotice(aiErrorMessage(event.code));
        clearEvidence(); setTranscript(emptyTranscript);
        break;
      case "ai_session_ended":
        aiReadyRef.current = false; aiSpeakingRef.current = false;
        stopMedia();
        setAiState(event.reason === "paused" ? "paused" : "ended");
        if (event.reason !== "paused") setAiNotice(aiErrorMessage(event.reason));
        clearEvidence(); setTranscript(emptyTranscript);
        break;
    }
  }

  function connect(next: LiveSession) {
    if (connection.current) stopConnection();
    if (next.ai_consent) setAiState(next.status === "paused" ? "paused" : "connecting");
    const active = new LiveConnection({
      sessionId: next.id, socketUrl: liveSocketUrl(apiOrigin, next.id, allowInsecure),
      ticket: async () => decodeLiveTicket(await liveRequest(csrf, { operation: "ticket", id: next.id })),
      onEvent: event => handleEvent(event, active, next.id),
      onAudio: (bytes, rate) => {
        if (connection.current !== active || sessionRef.current?.status !== "active" || document.visibilityState !== "visible") return;
        if (sessionRef.current.ai_consent) {
          if (rate === AI_AUDIO_SAMPLE_RATE && aiReadyRef.current && aiSpeakingRef.current) playback.current?.enqueue(bytes, rate);
        } else if (rate === AUDIO_SAMPLE_RATE && audioBusyRef.current) playback.current?.enqueue(bytes, rate);
      },
      onState: state => {
        if (connection.current !== active || !mounted.current) return;
        setConnectionState(state);
        if (["paused", "disconnected", "reconnecting", "ended", "failed"].includes(state)) {
          clearEvidence(); stopMedia();
          if (sessionRef.current?.ai_consent) {
            aiReadyRef.current = false; aiSpeakingRef.current = false;
            setAiState(state === "paused" ? "paused" : state === "ended" ? "ended" : "disconnected");
            setTranscript(emptyTranscript);
          }
        }
        if (state === "failed") setNotice("The connection could not be restored. Reconnect manually or end this session.");
      },
    });
    connection.current = active;
    active.start();
  }

  async function startSession() {
    if (busyRef.current || !device || (!cameraConsent && !microphoneConsent)) return;
    const version = generation.current;
    busyRef.current = true; setBusy(true); setNotice(null);
    let created: LiveSession | null = null;
    try {
      liveSocketUrl(apiOrigin, device.id, allowInsecure);
      if (aiConsent) {
        clearEvidence(); setTranscript(emptyTranscript); setAiNotice(null); setUsage(null);
        await prepareAiAudio();
      }
      if (!mounted.current || version !== generation.current || document.visibilityState !== "visible") {
        playback.current?.stop();
        return;
      }
      created = decodeLiveSession(await liveRequest(csrf, {
        operation: "create", device_id: device.id, camera_consent: cameraConsent, microphone_consent: microphoneConsent,
        ...(aiConsent ? { ai_consent: true, ai_language: aiLanguage } : {}),
      }));
      if (!mounted.current || version !== generation.current || document.visibilityState !== "visible") {
        void liveRequest(csrf, { operation: "end", id: created.id, reason: "cancelled" }).catch(() => {});
        return;
      }
      countsRef.current = { ...emptyCounts }; setCounts({ ...emptyCounts }); setTime(Date.parse(created.started_at));
      publishSession(created); connect(created);
    } catch (error) {
      if (mounted.current && version === generation.current) setNotice(error instanceof Error ? error.message : "Unable to start the live session.");
      if (created) stopMedia();
      else if (aiConsent) playback.current?.stop();
    } finally {
      if (version === generation.current) { busyRef.current = false; if (mounted.current) setBusy(false); }
    }
  }

  async function reconnect() {
    const current = sessionRef.current;
    if (!current || isTerminalSession(current.status) || busyRef.current) return;
    setNotice(null);
    const version = generation.current;
    busyRef.current = true; setBusy(true);
    try {
      if (current.ai_consent && current.status === "active") {
        stopMedia();
        await prepareAiAudio();
      }
      if (mounted.current && version === generation.current) connect(current);
    } catch (error) {
      playback.current?.stop(); setNotice(error instanceof Error ? error.message : "Unable to reconnect.");
    } finally {
      if (version === generation.current) { busyRef.current = false; if (mounted.current) setBusy(false); }
    }
  }

  async function changeSession(operation: "pause" | "resume" | "end") {
    const current = sessionRef.current;
    if (!current || busyRef.current) return;
    const version = generation.current;
    busyRef.current = true; setBusy(true); setNotice(null);
    if (operation !== "resume") stopMedia();
    if (operation !== "resume") { aiReadyRef.current = false; aiSpeakingRef.current = false; clearEvidence(); setTranscript(emptyTranscript); }
    if (operation === "end") { stopConnection(); clearEvidence(); setTranscript(emptyTranscript); }
    try {
      if (operation === "resume" && current.ai_consent) {
        setAiState("connecting");
        await prepareAiAudio();
        if (!mounted.current || version !== generation.current) return;
      }
      const next = decodeLiveSession(await liveRequest(csrf, { operation, id: current.id }));
      if (!mounted.current || version !== generation.current) return;
      publishSession(next);
      if (isTerminalSession(next.status)) { stopMedia(); stopConnection(); setCounts({ ...countsRef.current }); clearEvidence(); setTranscript(emptyTranscript); }
    } catch (error) {
      if (current.ai_consent && operation === "resume") { playback.current?.stop(); setAiState("paused"); }
      if (mounted.current && version === generation.current) setNotice(error instanceof Error ? error.message : "Unable to change the session.");
    } finally {
      if (version === generation.current) { busyRef.current = false; if (mounted.current) setBusy(false); }
    }
  }

  function resetSession() {
    stopMedia(); stopConnection(); capture.current = null; playback.current = null;
    publishSession(null); setConnectionState("idle"); setNotice(null); setCameraConsent(false); setMicrophoneConsent(false); setMicUsed(false);
    setAiConsent(false); setAiLanguage(preferredLanguage); setAiState("disconnected"); setAiModel(null); setAiNotice(null); clearEvidence(); setTranscript(emptyTranscript); setUsage(null);
    countsRef.current = { ...emptyCounts }; setCounts({ ...emptyCounts });
  }

  function toggleCamera() {
    if (camera === "on" || camera === "requesting") capture.current?.stopCamera();
    else if (cameraConsent && canEnableMedia && document.visibilityState === "visible") void ensureCapture()?.enableCamera(facing, cameraId || undefined);
  }
  function switchCamera() {
    const next = facing === "environment" ? "user" : "environment";
    setFacing(next); setCameraId("");
    if (camera === "on" && cameraConsent && canEnableMedia) void ensureCapture()?.enableCamera(next);
  }
  function toggleMicrophone() {
    if (microphone === "on" || microphone === "requesting") capture.current?.stopMicrophone();
    else if (microphoneConsent && canEnableMedia && document.visibilityState === "visible") void ensureCapture()?.enableMicrophone(micId || undefined);
  }

  async function testAudio() {
    if (!connection.current || sessionRef.current?.ai_consent || connectionState !== "active" || audioBusyRef.current) return;
    audioBusyRef.current = true; setAudioBusy(true); setNotice(null);
    // Stop microphone capture while a test tone may play through the device speakers.
    capture.current?.stopMicrophone();
    const player = ensurePlayback();
    if (!await player.prepare() || !audioBusyRef.current || !connection.current?.sendControl("test_audio")) { cancelPlayback(); return; }
    audioTimeout.current = setTimeout(() => { cancelPlayback(); setNotice("The test tone did not finish. Try again to check playback."); }, 5000);
  }

  function cancelPlayback() {
    playback.current?.stop(); audioBusyRef.current = false;
    if (audioTimeout.current !== null) clearTimeout(audioTimeout.current);
    audioTimeout.current = null;
    if (mounted.current) setAudioBusy(false);
  }

  if (terminal && session) return <section className="panel live-panel">
    <h2 data-testid="live-summary">Session summary</h2>
    <p className="muted">{session.ai_consent ? "AI processing was requested." : "Media transport session."} Repair verification is a separate step.</p>
    <dl className="live-details">
      <div><dt>Device</dt><dd>{device ? deviceTitle(device) : "Registered device"}</dd></div>
      <div><dt>Started</dt><dd>{liveTime(session.started_at)}</dd></div>
      <div><dt>Ended</dt><dd>{liveTime(session.ended_at)}</dd></div>
      <div><dt>Duration</dt><dd>{liveDuration(session.started_at, session.ended_at)}</dd></div>
      <div><dt>Status</dt><dd>{liveStatusLabel(session.status)}</dd></div>
      {session.ai_consent && <><div><dt>AI provider</dt><dd>OpenRouter</dd></div><div><dt>Requested model</dt><dd>{session.ai_model ?? "—"}</dd></div></>}
      <div><dt>Reason</dt><dd>{session.termination_reason?.replaceAll("_", " ") ?? "—"}</dd></div>
    </dl>
    {notice && <p className="auth-feedback" role="status">{notice}</p>}
    <div className="auth-actions"><Link href="/repair-history" className="button button-outline">Repair History</Link><button type="button" onClick={resetSession} className="button button-primary">Prepare another session</button></div>
  </section>;

  if (!devices.length) return <section className="panel live-panel"><h2>Register a device to start</h2><p className="muted">A live session must belong to one of your registered devices.</p><Link href="/my-devices" className="button button-primary">My Devices</Link></section>;

  return <div className="live-layout">
    <div className="stack live-workspace">
      <section className="panel live-panel" aria-labelledby="preview-title">
        <header className="live-heading-row"><h2 id="preview-title">Camera preview</h2><span className="live-status-tag" data-active={camera === "on"}>{camera === "on" ? (session && connectionState === "active" ? "Camera on · Sampling" : "Camera on · Local preview") : "Camera off"}</span></header>
        <div className="live-preview" data-camera={camera}>
          <video ref={video} autoPlay muted playsInline aria-label="Live camera preview" />
          {camera !== "on" && <div className="live-preview-message"><CameraOff size={28} aria-hidden="true" /><p>{camera === "requesting" ? "Waiting for camera permission" : "Camera preview is off"}</p></div>}
          {session && <span className="live-preview-timer"><span className="live-dot" aria-hidden="true" />{liveDuration(session.started_at, time ?? Date.parse(session.started_at))}</span>}
        </div>
        <div className="auth-actions">
          <button type="button" className="button button-outline" disabled={!cameraConsent || !canEnableMedia || busy} onClick={toggleCamera}>{camera === "on" ? <CameraOff size={18} aria-hidden="true" /> : <Camera size={18} aria-hidden="true" />}{camera === "on" ? "Disable camera" : camera === "requesting" ? "Cancel camera request" : "Enable camera"}</button>
          <button type="button" className="button button-outline" disabled={!cameraConsent || !canEnableMedia || camera === "requesting" || busy} onClick={switchCamera}><RotateCw size={17} aria-hidden="true" />Switch camera</button>
        </div>
        <div className="live-inputs">
          <div className="auth-field"><label htmlFor="camera-facing">Camera facing</label><select id="camera-facing" value={facing} disabled={!canEnableMedia || busy} onChange={event => { capture.current?.stopCamera(); setFacing(event.target.value as "user" | "environment"); setCameraId(""); }}><option value="environment">Rear / environment</option><option value="user">Front / user</option></select></div>
          <div className="auth-field"><label htmlFor="camera-source">Camera input</label><select id="camera-source" value={cameraId} disabled={!canEnableMedia || busy} onChange={event => { capture.current?.stopCamera(); setCameraId(event.target.value); }}><option value="">Automatic</option>{cameraInputs.map(input => <option key={input.id} value={input.id}>{input.label}</option>)}</select></div>
        </div>
        <p className="muted live-small">One compressed frame approximately every {sampleIntervalMs / 1000} second(s), up to 640 × 480. A local preview does not upload before authorization.</p>
      </section>
      <section className="panel live-panel" aria-labelledby="microphone-title">
        <header className="live-heading-row"><h2 id="microphone-title">Microphone</h2><span className="live-status-tag" data-active={microphone === "on"}>{mediaLabels[microphone]}</span></header>
        <div className="live-level"><label htmlFor="mic-level">Microphone level</label><meter id="mic-level" min={0} max={1} value={level} /></div>
        <div className="auth-field"><label htmlFor="microphone-source">Microphone input</label><select id="microphone-source" value={micId} disabled={!canEnableMedia || busy} onChange={event => { capture.current?.stopMicrophone(); setMicId(event.target.value); }}><option value="">Automatic</option>{microphoneInputs.map(input => <option key={input.id} value={input.id}>{input.label}</option>)}</select></div>
        <div className="auth-actions"><button type="button" className="button button-outline" disabled={!microphoneConsent || !canEnableMedia || busy || audioBusy} onClick={toggleMicrophone}>{microphone === "on" ? <MicOff size={18} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}{microphone === "on" ? "Mute microphone" : microphone === "requesting" ? "Cancel microphone request" : micUsed ? "Unmute microphone" : "Enable microphone"}</button></div>
        <p className="muted live-small">16 kHz mono PCM16 · 20 ms chunks · actual input level</p>
      </section>
      <section className="panel live-panel" aria-labelledby="session-tools-title">
        <h2 id="session-tools-title">Session controls</h2>
        <div className="auth-actions">
          {!session ? <button className="button button-primary" type="button" onClick={() => void startSession()} disabled={busy || online === false || !device || (!cameraConsent && !microphoneConsent)}><Play size={18} aria-hidden="true" />{busy ? "Starting session…" : "Start Live Session"}</button> : <>
            {connected && session.status !== "paused" ? <button type="button" className="button button-outline" disabled={busy} onClick={() => void changeSession("pause")}><Pause size={18} aria-hidden="true" />Pause session</button> : connected && session.status === "paused" ? <button type="button" className="button button-primary" disabled={busy} onClick={() => void changeSession("resume")}><Play size={18} aria-hidden="true" />Resume session</button> : null}
            {(["idle", "failed", "ended"].includes(connectionState) || connectionState === "disconnected") && <button type="button" className="button button-outline" disabled={busy || online === false} onClick={() => void reconnect()}>Connect session</button>}
            {["connecting", "reconnecting", "disconnected"].includes(connectionState) && <button type="button" className="button button-outline" disabled={busy} onClick={() => { stopMedia(); stopConnection(); }}>Cancel reconnect</button>}
            <button type="button" className="button live-end-button" disabled={busy} onClick={() => void changeSession("end")}><Square size={17} aria-hidden="true" />End session</button>
          </>}
        </div>
        {notice && <p role="status" className="auth-feedback">{notice}</p>}
        {connectionState === "paused" && <p className="muted">Session paused. Camera, microphone and playback are off. Enable media again after resuming.</p>}
        {["disconnected", "reconnecting", "failed"].includes(connectionState) && <p className="muted">Media capture is off. You can enable it after an authenticated connection resumes.</p>}
      </section>
      {aiEnabled && <section className="panel live-panel" aria-labelledby="transcript-title">
        <header className="live-heading-row"><h2 id="transcript-title">Live conversation</h2><span className="muted live-small">Current connection only</span></header>
        {transcript.entries.length === 0 && <p className="muted">Your speech and AI responses will appear here during the conversation.</p>}
        <p className="muted live-small">Speech transcripts can contain recognition errors. Observations and AI statements require independent verification.</p>
        <ol className="live-transcript" role="list" data-testid="live-ai-transcript" aria-live="off">
          {transcript.entries.map(entry => <li key={entry.id} data-speaker={entry.speaker}>
            <header className="live-heading-row"><strong>{entry.speaker === "user" ? "You" : "Fixora AI"}</strong>{!entry.final && <span className="muted live-small">In progress</span>}</header>
            <p lang={entry.speaker === "assistant" ? aiLanguage : undefined}>{entry.text}</p>
          </li>)}
        </ol>
        <span className="live-announcement" role="status">{latestFinalTranscript && <>{latestFinalTranscript.speaker === "user" ? "You: " : "Fixora AI: "}<span lang={latestFinalTranscript.speaker === "assistant" ? aiLanguage : undefined}>{latestFinalTranscript.text}</span></>}</span>
      </section>}
    </div>
    <aside className="stack live-sidebar">
      {session?.status === "active" && connectionState === "active" && online !== false && !busy && device && session.device_id === device.id &&
        <KnowledgePanel key={`${session.id}-${device.id}-${evidence.turn}`} csrf={csrf} deviceId={device.id} manufacturer={device.manufacturer} model={device.model}
          language={aiEnabled ? aiLanguage : preferredLanguage} onManualInput={() => { awaitingSpeechResult.current = false; }} speech={aiEnabled} incoming={aiEnabled ? evidence.result : null} />}
      <section className="panel live-panel" aria-labelledby="device-title">
        <h2 id="device-title">Registered device</h2>
        <div className="auth-field"><label htmlFor="live-device">Device</label><select id="live-device" value={selectedId} disabled={Boolean(session) || busy} onChange={event => { stopMedia(); setSelectedId(event.target.value); }}>
          <option value="" disabled>Select a device</option>{devices.map(item => <option key={item.id} value={item.id}>{deviceTitle(item)}</option>)}
        </select></div>
        {device && <><p>{device.manufacturer} {device.model}{device.variant ? ` · ${device.variant}` : ""}</p><Link href={`/my-devices/${device.id}`} className="button button-outline">View device passport</Link></>}
        <fieldset className="live-consent" disabled={Boolean(session) || busy}><legend>Media consent</legend>
          <p className="muted live-small" id="live-media-privacy">Only enable media needed for this session. Fixora processes camera samples and microphone audio transiently. Avoid capturing people, private documents or personal information.</p>
          <label className="live-check" htmlFor="live-camera-consent"><input id="live-camera-consent" type="checkbox" checked={cameraConsent} aria-describedby="live-media-privacy" onChange={event => { setCameraConsent(event.target.checked); if (!event.target.checked) capture.current?.stopCamera(); }} />Allow camera streaming</label>
          <label className="live-check" htmlFor="live-mic-consent"><input id="live-mic-consent" type="checkbox" checked={microphoneConsent} aria-describedby="live-media-privacy" onChange={event => { setMicrophoneConsent(event.target.checked); if (!event.target.checked) capture.current?.stopMicrophone(); }} />Allow microphone streaming</label>
        </fieldset>
        <fieldset className="live-consent" disabled={Boolean(session) || busy}><legend>AI processing (optional)</legend>
          <p className="muted live-small" id="live-ai-privacy">With your permission, Fixora sends selected camera images, microphone audio, device context and language through OpenRouter to Google Gemini Live. Fixora keeps raw media and transcripts transiently. Fixora uses final speech transcripts to search reviewed references for this device. External data use and retention depend on the provider, routing and service tier, including free and paid services. Avoid sharing personal or sensitive details.</p>
          <p className="live-small"><a className="live-text-link" href="https://openrouter.ai/privacy" target="_blank" rel="noreferrer">OpenRouter data collection</a> · <a className="live-text-link" href="https://aistudio.google.com/docs/terms" target="_blank" rel="noreferrer">Google terms</a></p>
          <label className="live-check" htmlFor="live-ai-consent"><input id="live-ai-consent" data-testid="live-ai-consent" type="checkbox" checked={aiConsent} aria-describedby="live-ai-privacy" onChange={event => setAiConsent(event.target.checked)} />Allow AI processing through OpenRouter and Google</label>
          <div className="auth-field">
            <label htmlFor="live-ai-language">Conversation language</label>
            <select id="live-ai-language" data-testid="live-ai-language" value={aiLanguage} disabled={!aiConsent} aria-describedby="live-ai-language-help" onChange={event => setAiLanguage(event.target.value as LiveLanguage)}><option value="en">English</option><option value="ta" lang="ta">தமிழ் (Tamil)</option><option value="si" lang="si">සිංහල (Sinhala)</option></select>
            <p id="live-ai-language-help" className="muted live-small">Uses your preferred language by default. This model is optimized for English. Tamil and Sinhala quality is still unverified.</p>
          </div>
        </fieldset>
      </section>
      <section className="panel live-panel" aria-labelledby="connection-title"><h2 id="connection-title">Connection</h2>
        <dl className="live-details">
          <div><dt>Network</dt><dd>{online === null ? "Checking" : online ? "Online" : "Offline"}</dd></div>
          <div><dt>Session connection</dt><dd data-testid="live-connection" className="live-status-tag" data-active={connectionState === "active"}>{liveStatusLabel(connectionState)}</dd></div>
          <div><dt>Camera permission</dt><dd>{mediaLabels[camera]}</dd></div><div><dt>Microphone permission</dt><dd>{mediaLabels[microphone]}</dd></div>
          <div><dt>Accepted image frames</dt><dd data-testid="live-frames-received">{counts.images}</dd></div><div><dt>Accepted audio chunks</dt><dd data-testid="live-audio-received">{counts.audio}</dd></div>
          <div><dt>Reported dropped packets</dt><dd>{counts.dropped}</dd></div><div><dt>Audio discontinuities</dt><dd>{counts.discontinuities}</dd></div>
        </dl>
      </section>
      {aiEnabled ? <section className="panel live-panel" aria-labelledby="guidance-title"><h2 id="guidance-title">AI guidance and audio</h2>
        <div className="live-heading-row"><h3>OpenRouter · Google Gemini Live</h3><span data-testid="live-ai-status" role="status" className="live-status-tag" data-active={["ready", "listening", "processing", "speaking"].includes(aiState)}>{session ? aiLabels[aiState] : "Waiting for session"}</span></div>
        {aiModel && <p className="muted live-small">{aiModel}</p>}
        <p className="muted live-small">AI responses are checked before audio playback. Use the conversation for symptom collection and visual observations. Seek qualified help for hazardous repairs.</p>
        <div role="status">{aiNotice && <p className="auth-feedback">{aiNotice}</p>}</div>
        <div className="live-heading-row"><h3>AI voice</h3><span data-testid="live-playback" role="status" className="muted">{playbackStatus}</span></div>
        <p className="muted live-small">24 kHz playback. Keep the microphone enabled to speak or interrupt. Use headphones if available.</p>
        <div className="auth-actions"><button type="button" className="button button-outline" disabled={connectionState !== "active" || busy || !session?.ai_consent || ["Ready for AI audio", "Playing AI audio"].includes(playbackStatus)} onClick={() => void prepareAiAudio()}><Volume2 size={17} aria-hidden="true" />Enable AI audio</button><button type="button" className="button button-outline" disabled={playbackStatus === "Audio off"} onClick={cancelPlayback}>Stop playback</button></div>
        {usage && <dl className="live-details"><div><dt>AI tokens reported</dt><dd>{usage.total_tokens.toLocaleString()}</dd></div>{usage.estimated_cost_usd !== undefined && <div><dt>Estimated AI cost (USD)</dt><dd>{usage.estimated_cost_usd.toFixed(4)}</dd></div>}</dl>}
      </section> : <section className="panel live-panel" aria-labelledby="guidance-title"><h2 id="guidance-title">Guidance and audio</h2><p className="muted">Media transport mode. Enable optional AI processing before starting a session for voice conversation and visual observations.</p>
        <div className="live-heading-row"><h3>Development test audio</h3><span data-testid="live-playback" role="status" className="muted">{playbackStatus}</span></div>
        <p className="muted live-small">A known test tone validates inbound audio playback. Microphone capture stops before tone playback.</p>
        <div className="auth-actions"><button type="button" className="button button-outline" disabled={connectionState !== "active" || audioBusy || busy} onClick={() => void testAudio()}><Volume2 size={17} aria-hidden="true" />Play test audio</button><button type="button" className="button button-outline" disabled={playbackStatus === "Audio off" && !audioBusy} onClick={cancelPlayback}>Stop playback</button></div>
      </section>}
    </aside>
  </div>;
}
