import { deviceTitle, isUuid, type DeviceInfo, type DevicePage } from "@fixora/shared/passport";
import { liveLanguages, type LiveLanguage } from "@fixora/shared/live";
import { minimumTouchTarget, radius, space, type } from "@fixora/shared/tokens";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useCameraPermission } from "react-native-vision-camera";
import { useAuth } from "../components/auth-provider";
import { LiveCamera } from "../components/live-camera";
import { LiveKnowledge } from "../components/live-knowledge";
import { errorMessage } from "../components/passport-forms";
import { useTheme } from "../components/providers";
import { ActionButton, BackendBadge, Body, Panel, Screen, ScreenHeading, SectionTitle, StatusBadge } from "../components/ui";
import { NativeLiveAudio } from "../lib/native-live-audio";
import { NativeLiveSession, terminal } from "../lib/live-session";

const connectionLabels = {
  idle: "Not connected", connecting: "Connecting", active: "Connected", paused: "Paused", disconnected: "Disconnected",
  reconnecting: "Reconnecting", ended: "Connection ended", failed: "Connection failed",
};

const languageLabels: Record<LiveLanguage, string> = { en: "English", ta: "Tamil", si: "Sinhala" };
const aiLabels = {
  off: "Transport only", connecting: "Connecting to AI", ready: "AI ready", listening: "AI listening",
  processing: "AI processing", speaking: "AI responding", paused: "AI paused", unavailable: "AI unavailable", ended: "AI disconnected",
};

function formatDuration(startAt: string, endAt: string | null, now: number) {
  const seconds = Math.max(0, Math.floor(((endAt ? Date.parse(endAt) : now) - Date.parse(startAt)) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function LiveRepairScreen() {
  const { live, passport, state: authState } = useAuth();
  const router = useRouter();
  const params = useLocalSearchParams<{ device?: string; session?: string }>();
  const { colors } = useTheme();
  const cameraPermission = useCameraPermission();
  const controller = useMemo(() => new NativeLiveSession(live, new NativeLiveAudio(), process.env.EXPO_PUBLIC_API_BASE_URL ?? "", __DEV__), [live]);
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  const foregroundRef = useRef(foreground);
  const [selected, setSelected] = useState<DeviceInfo | null>(null);
  const [page, setPage] = useState<DevicePage | null>(null);
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [loadingError, setLoadingError] = useState<string | null>(null);
  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [permissionBusy, setPermissionBusy] = useState(false);
  const [cameraConsent, setCameraConsent] = useState(false);
  const [microphoneConsent, setMicrophoneConsent] = useState(false);
  const [aiConsent, setAiConsent] = useState(false);
  const [aiLanguage, setAiLanguage] = useState<LiveLanguage>(authState.phase === "authenticated" ? authState.profile.preferred_language : "en");
  const [preview, setPreview] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [facing, setFacing] = useState<"front" | "back">("back");
  const [now, setNow] = useState(Date.now());
  const mountedRef = useRef(false);

  useFocusEffect(useCallback(() => {
    mountedRef.current = true;
    foregroundRef.current = AppState.currentState === "active";
    setForeground(foregroundRef.current);
    if (foregroundRef.current) controller.focus();
    if (isUuid(params.session)) void controller.load(params.session);
    const subscription = AppState.addEventListener("change", next => {
      const active = next === "active";
      foregroundRef.current = active; setForeground(active);
      if (active) controller.focus();
      else { setPreview(false); setCameraReady(false); controller.suspend(); }
    });
    return () => { mountedRef.current = false; foregroundRef.current = false; subscription.remove(); controller.leave(); };
  }, [controller, params.session]));

  useEffect(() => {
    if (state.session || params.session) return;
    let current = true; setLoadingError(null); setPage(null);
    void passport.listDevices(offset).then(result => { if (current) setPage(result); })
      .catch(error => { if (current) setLoadingError(errorMessage(error)); });
    return () => { current = false; };
  }, [passport, offset, reload, params.session, state.session]);

  const targetId = state.session?.device_id ?? params.device;
  useEffect(() => {
    if (!isUuid(targetId)) return;
    let current = true;
    void passport.getPassport(targetId).then(result => { if (current) setSelected(result.device); })
      .catch(error => { if (current) setLoadingError(errorMessage(error)); });
    return () => { current = false; };
  }, [passport, targetId]);

  useEffect(() => {
    if (!state.session || terminal(state.session.status)) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [state.session]);

  const cameraFailure = useCallback((message: string) => {
    setPreview(false); setCameraReady(false); setPermissionError(message); controller.cameraFailed(message);
  }, [controller]);
  const onCameraReady = useCallback(() => setCameraReady(true), []);
  const sample = useCallback((bytes: Uint8Array, width: number, height: number, capturedAt: number) =>
    controller.sampleImage(bytes, width, height, capturedAt), [controller]);

  async function allowCamera() {
    if (permissionBusy) return;
    setPermissionBusy(true); setPermissionError(null);
    try {
      const granted = cameraPermission.hasPermission || (cameraPermission.canRequestPermission && await cameraPermission.requestPermission());
      if (!mountedRef.current) return;
      if (!granted) { setPermissionError("Camera access is denied. Grant it in system settings to enable the camera."); return; }
      if (state.session) {
        if (foregroundRef.current) controller.setCamera(true);
      } else {
        setCameraConsent(true); setPreview(foregroundRef.current);
      }
    } catch (error) { if (mountedRef.current) setPermissionError(errorMessage(error)); }
    finally { if (mountedRef.current) setPermissionBusy(false); }
  }

  async function allowMicrophone() {
    if (permissionBusy) return;
    setPermissionBusy(true); setPermissionError(null);
    try {
      const granted = await NativeLiveAudio.requestMicrophone();
      if (!mountedRef.current) return;
      if (!granted) { setPermissionError("Microphone access is denied. Grant it in system settings to enable the microphone."); return; }
      if (state.session) { if (foregroundRef.current) await controller.setMicrophone(true); }
      else setMicrophoneConsent(true);
    } catch (error) { if (mountedRef.current) setPermissionError(errorMessage(error)); }
    finally { if (mountedRef.current) setPermissionBusy(false); }
  }

  const session = state.session;
  const finished = session ? terminal(session.status) : false;
  const connected = state.link === "active";
  const aiReady = state.aiStatus === "ready" || state.aiStatus === "listening" || state.aiStatus === "processing" || state.aiStatus === "speaking";
  const mediaEnabled = connected && (!session?.ai_consent || aiReady);
  const compatibleSession = session?.client_platform === Platform.OS;
  const showCamera = foreground && cameraPermission.hasPermission && (session ? state.camera && connected : preview);

  useEffect(() => { if (!showCamera) setCameraReady(false); }, [showCamera]);
  useEffect(() => {
    if (state.camera && !cameraPermission.hasPermission) {
      controller.setCamera(false); setPermissionError("Camera permission was withdrawn.");
    }
  }, [cameraPermission.hasPermission, controller, state.camera]);

  return <Screen>
    <ScreenHeading title="Fixora Live" description="Secure camera and voice communication for your device." />
    <Panel><SectionTitle>Connection</SectionTitle><BackendBadge /><StatusBadge label={connectionLabels[state.link]} tone={connected ? "success" : state.link === "failed" ? "danger" : "neutral"} />
      <StatusBadge label={aiLabels[state.aiStatus]} tone={state.aiStatus === "unavailable" ? "danger" : aiReady ? "success" : "neutral"} />
      <Body>{session?.ai_consent || (!session && aiConsent) ? "Opt-in AI observation and symptom collection through OpenRouter and Gemini Live." : "Camera and microphone transport with a development-only test tone."}</Body></Panel>
    {state.error && <StatusBadge tone="danger" label={state.error} />}
    {permissionError && <Panel><StatusBadge label={permissionError} tone="danger" /><ActionButton title="Open device settings" onPress={() => { void Linking.openSettings().catch(() => {}); }} /></Panel>}
    {loadingError && <Panel><StatusBadge label={loadingError} tone="danger" /><ActionButton title="Try again" onPress={() => { if (isUuid(params.session)) void controller.load(params.session); else setReload(value => value + 1); }} /></Panel>}

    {!session && !params.session && <>
      <SectionTitle>Select device</SectionTitle>
      {selected && <Panel><SectionTitle>{deviceTitle(selected)}</SectionTitle><Body>{selected.manufacturer} {selected.model}{selected.variant ? ` · ${selected.variant}` : ""}</Body></Panel>}
      {page ? <View accessibilityRole="radiogroup" accessibilityLabel="Registered devices" style={styles.list}>
        {page.items.map(device => <Pressable key={device.id} accessibilityRole="radio" accessibilityState={{ checked: selected?.id === device.id }} onPress={() => setSelected(device)} style={[styles.device, { backgroundColor: selected?.id === device.id ? colors.primaryTint : colors.surface, borderColor: selected?.id === device.id ? colors.primary : colors.border }]}>
          <Text style={{ color: colors.text, fontWeight: type.semibold }}>{deviceTitle(device)}</Text><Text style={{ color: colors.muted }}>{device.manufacturer} {device.model}</Text></Pressable>)}
        {page.total === 0 && <Body>Register a device before starting a live session.</Body>}
        {offset > 0 && <ActionButton title="Previous devices" onPress={() => setOffset(Math.max(0, offset - page.limit))} />}
        {offset + page.limit < page.total && <ActionButton title="More devices" onPress={() => setOffset(offset + page.limit)} />}
      </View> : <Body>Loading devices…</Body>}
      <ActionButton title="My Devices" onPress={() => router.push("/my-devices")} />
      <Panel><SectionTitle>Media privacy and preparation</SectionTitle>
        <Body>Camera and microphone access are optional. Preview stays on this device until you start an authorized session. Fixora processes media transiently. Ending or leaving releases capture and playback.</Body>
        <Body>Keep bystanders, private screens and sensitive documents outside the camera view and conversation.</Body>
        <StatusBadge label={`Camera permission: ${cameraPermission.hasPermission ? "granted" : cameraPermission.status}`} tone="neutral" />
        <ActionButton title={cameraConsent ? "Remove camera consent" : "Allow camera and preview"} disabled={permissionBusy} onPress={() => { if (cameraConsent) { setCameraConsent(false); setPreview(false); setCameraReady(false); } else void allowCamera(); }} />
        <StatusBadge label={microphoneConsent ? "Microphone permission granted for this session" : "Microphone permission not requested for this session"} tone="neutral" />
        <ActionButton title={microphoneConsent ? "Remove microphone consent" : "Allow microphone"} disabled={permissionBusy} onPress={() => { if (microphoneConsent) setMicrophoneConsent(false); else void allowMicrophone(); }} />
        {cameraConsent && !preview && <ActionButton title="Open camera preview" disabled={permissionBusy || !foreground} onPress={() => void allowCamera()} />}
      </Panel>
      <Panel><SectionTitle>Optional AI conversation</SectionTitle>
        <Body>Enabling AI sends the permitted camera samples, microphone audio and relevant device passport context through OpenRouter to Google’s Gemini Live model. External retention and processing depend on endpoint, account settings and applicable free or paid service terms. Fixora keeps no raw media or transcript history.</Body>
        <Body>Fixora uses final speech transcripts to search reviewed references for this device. Read the safety warnings before using a reviewed excerpt.</Body>
        <Body>AI replies are restricted to device observations, symptom collection and safe clarifying questions. Checked replies may be buffered briefly before playback. For hazardous repairs seek qualified professional help.</Body>
        <ActionButton title="OpenRouter privacy policy" onPress={() => { void Linking.openURL("https://openrouter.ai/privacy").catch(() => {}); }} />
        <ActionButton title="Google AI service terms" onPress={() => { void Linking.openURL("https://ai.google.dev/gemini-api/terms").catch(() => {}); }} />
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: aiConsent, disabled: state.busy }} disabled={state.busy} onPress={() => setAiConsent(value => !value)} style={[styles.device, { backgroundColor: aiConsent ? colors.primaryTint : colors.surface, borderColor: aiConsent ? colors.primary : colors.border }]}>
          <Text style={{ color: colors.text, fontWeight: type.semibold }}>{aiConsent ? "✓ " : ""}I consent to external AI processing</Text>
          <Text style={{ color: colors.muted }}>{aiConsent ? "AI processing enabled for this session" : "Transport only (external AI processing off)"}</Text>
        </Pressable>
        {aiConsent && <>
          <Body>Conversation language</Body>
          <View accessibilityRole="radiogroup" accessibilityLabel="AI conversation language" style={styles.list}>
            {liveLanguages.map(language => <Pressable key={language} accessibilityRole="radio" accessibilityState={{ checked: aiLanguage === language }} onPress={() => setAiLanguage(language)} style={[styles.device, { backgroundColor: aiLanguage === language ? colors.primaryTint : colors.surface, borderColor: aiLanguage === language ? colors.primary : colors.border }]}>
              <Text style={{ color: colors.text, fontWeight: type.semibold }}>{languageLabels[language]}</Text>
            </Pressable>)}
          </View>
          <Body>The selected model is optimized for English. Tamil and Sinhala are available as language preferences; their recognition and speech quality still need validation.</Body>
        </>}
      </Panel>
    </>}

    {showCamera && <Panel><SectionTitle>{session ? "Live camera" : "Camera preview"}</SectionTitle>
      <LiveCamera key={facing} facing={facing} sending={Boolean(session && state.camera && connected)} sample={sample} failed={cameraFailure} ready={onCameraReady} />
      <Body>{cameraReady ? (session ? "Sampling enabled" : "Local preview only") : "Opening camera…"}</Body>
      <ActionButton title={`Switch to ${facing === "back" ? "front" : "rear"} camera`} onPress={() => { setCameraReady(false); setFacing(value => value === "back" ? "front" : "back"); }} />
    </Panel>}

    {foreground && session && connected && !finished && !state.busy && selected?.id === session.device_id &&
      <LiveKnowledge key={session.id} device={selected} controller={controller} state={state} language={session.ai_language ?? aiLanguage} />}

    {!session && !params.session && <ActionButton primary title={state.busy ? "Creating session…" : "Start Live Session"}
      disabled={!foreground || state.busy || permissionBusy || !selected || (!cameraConsent && !microphoneConsent) || (cameraConsent && !cameraPermission.hasPermission)}
      onPress={() => { if (selected && (Platform.OS === "ios" || Platform.OS === "android")) { setPreview(false); setCameraReady(false); void controller.start({ device_id: selected.id, client_platform: Platform.OS, camera_consent: cameraConsent, microphone_consent: microphoneConsent, ai_consent: aiConsent, ...(aiConsent ? { ai_language: aiLanguage } : {}) }); } }} />}

    {session && <>
      <Panel><SectionTitle>{finished ? "Session summary" : "Live session"}</SectionTitle>
        <Body>{selected ? deviceTitle(selected) : "Registered device"}</Body>
        <Body>{selected && `${selected.manufacturer} ${selected.model}`}</Body>
        <Body>Session status: {session.status}</Body><Body>Started: {new Date(session.started_at).toLocaleString()}</Body>
        {session.ended_at && <Body>Ended: {new Date(session.ended_at).toLocaleString()}</Body>}
        <Body>Duration: {formatDuration(session.started_at, session.ended_at, now)}</Body>
        {session.termination_reason && <Body>Termination: {session.termination_reason.replaceAll("_", " ")}</Body>}
        {!finished && <Body>Camera {session.camera_consent ? "allowed" : "off"} · Microphone {session.microphone_consent ? "allowed" : "off"} · AI {session.ai_consent ? "allowed" : "off"}</Body>}
        {session.ai_consent && <Body>AI language {languageLabels[session.ai_language ?? "en"]}</Body>}
      </Panel>
      {!finished && <>
        <Panel><SectionTitle>Media controls</SectionTitle>
          <Body>{state.camera ? "Camera active" : "Camera off"} · {state.microphone ? "Microphone active" : "Microphone muted"}</Body>
          <ActionButton title={state.camera ? "Disable camera" : "Enable camera"} disabled={!mediaEnabled || !session.camera_consent || permissionBusy} onPress={() => { if (state.camera) { setCameraReady(false); controller.setCamera(false); } else void allowCamera(); }} />
          {!state.camera && <ActionButton title={`Select ${facing === "back" ? "front" : "rear"} camera`} onPress={() => setFacing(value => value === "back" ? "front" : "back")} />}
          <ActionButton title={state.microphoneStarting ? "Enabling microphone…" : state.microphone ? "Mute microphone" : "Unmute microphone"} disabled={!mediaEnabled || !session.microphone_consent || permissionBusy || state.microphoneStarting} onPress={() => { if (state.microphone) void controller.setMicrophone(false); else void allowMicrophone(); }} />
          <Text accessibilityLabel={`Microphone level ${Math.round(state.level * 100)} percent`} style={{ color: colors.muted }}>Microphone level {Math.round(state.level * 100)}%</Text>
          <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(state.level * 100) }} style={[styles.level, { backgroundColor: colors.subtle }]}><View style={[styles.levelFill, { width: `${state.level * 100}%`, backgroundColor: colors.primary }]} /></View>
          <Body>Received acknowledgements: {state.imageAcknowledged} images and {state.audioAcknowledged} audio chunks. Dropped: {state.dropped}; discontinuities: {state.discontinuities}.</Body>
          {__DEV__ && !session.ai_consent && <><ActionButton title={state.playback === "idle" ? "Play test audio" : "Stop test audio"} disabled={!connected} onPress={() => { if (state.playback === "idle") void controller.testAudio(); else controller.stopPlayback(); }} />
            <Body>{state.playback === "playing" ? "Playing development test tone" : state.playback === "waiting" ? "Waiting for test audio" : "Playback idle"}. Starting the test tone mutes the microphone.</Body></>}
        </Panel>
        {!compatibleSession && <Body>This session was started on {session.client_platform}. Reopen it on that platform to reconnect.</Body>}
        {state.link === "disconnected" || state.link === "failed" || state.link === "ended" ? <ActionButton title="Reconnect session" primary onPress={() => controller.reconnect()} disabled={!foreground || state.busy || !compatibleSession} /> :
          <ActionButton title={state.link === "paused" ? "Resume session" : "Pause session"} primary disabled={state.busy || (state.link !== "paused" && !connected)} onPress={() => void controller.pauseOrResume()} />}
        <ActionButton title={state.busy ? "Updating session…" : "End session"} disabled={state.busy} onPress={() => void controller.end()} />
        {session.ai_consent && <Panel><SectionTitle>AI conversation</SectionTitle>
          <StatusBadge label={state.aiSpeaking ? "AI audio playing" : aiLabels[state.aiStatus]} tone={state.aiSpeaking || aiReady ? "success" : state.aiStatus === "unavailable" ? "danger" : "neutral"} />
          {state.aiNotice && <Body>{state.aiNotice}</Body>}
          {aiReady && <><Body>Speak during a reply to interrupt it. Use headphones if speaker audio is picked up by the microphone.</Body>
            <ActionButton title="Stop AI playback" disabled={!state.aiSpeaking && state.aiStatus !== "speaking"} onPress={() => controller.stopAiPlayback()} /></>}
          <Body>Auto-transcribed speech may be inaccurate. Observations and reported symptoms are unverified.</Body>
          {state.transcript.length === 0 ? <Body>Spoken conversation will appear here when transcription is received.</Body> : state.transcript.map(entry => <View key={entry.id} style={[styles.transcript, { borderColor: colors.border, backgroundColor: entry.speaker === "user" ? colors.primaryTint : colors.surface }]}>
            <Text style={{ color: colors.text, fontWeight: type.semibold }}>{entry.speaker === "user" ? "You" : "AI"}{entry.final ? "" : " · partial"}</Text>
            <Body>{entry.text}</Body>
          </View>)}
          {state.usage && <Body>Reported usage {state.usage.total.toLocaleString()} tokens{state.usage.estimate === undefined ? "" : ` · estimated US$${state.usage.estimate.toFixed(4)}`}</Body>}
          <Body>Transcripts are kept only for this active connection.</Body>
        </Panel>}
      </>}
      {finished && <><Body>Session completion records communication metadata. A repair outcome has not been verified.</Body><ActionButton title="Open device passport" onPress={() => router.replace({ pathname: "/device/[deviceId]", params: { deviceId: session.device_id } })} /><ActionButton title="Session history" onPress={() => router.replace("/repair-history")} /></>}
    </>}
    {params.session && !session && <Body>{state.busy ? "Loading live session…" : "Session details are unavailable."}</Body>}
  </Screen>;
}

const styles = StyleSheet.create({
  list: { gap: space.sm }, device: { borderWidth: 1, borderRadius: radius.md, minHeight: minimumTouchTarget, padding: space.md, gap: space.xs },
  level: { height: 12, borderRadius: radius.pill, overflow: "hidden" }, levelFill: { height: "100%" },
  transcript: { borderWidth: 1, borderRadius: radius.md, padding: space.sm, gap: space.xs },
});
