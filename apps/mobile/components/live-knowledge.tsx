import type { Citation, KnowledgeFigure, KnowledgeResult } from "@fixora/shared/knowledge";
import type { LiveLanguage } from "@fixora/shared/live";
import type { DeviceInfo } from "@fixora/shared/passport";
import { minimumTouchTarget, radius, space, type } from "@fixora/shared/tokens";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Images, NativeNitroImage, type Image } from "react-native-nitro-image";
import type { NativeLiveSession } from "../lib/live-session";
import { useAuth } from "./auth-provider";
import { useTheme } from "./providers";
import { ActionButton, Body, Panel, SectionTitle, StatusBadge } from "./ui";

const labels = {
  grounded: "Reviewed sources found", unsupported_device: "Unsupported device",
  insufficient_evidence: "Insufficient evidence", safety_stop: "Safety stop",
  unavailable: "Knowledge unavailable", confirm_code: "Confirm the error code",
};

function Diagram({ figure, title }: { figure: KnowledgeFigure; title: string }) {
  const { live } = useAuth();
  const [image, setImage] = useState<Image | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    let decoded: Image | undefined;
    void live.figure(figure.id, request.signal).then(async data => {
      if (request.signal.aborted) return;
      decoded = await Images.loadFromEncodedImageDataAsync(data);
      if (request.signal.aborted) decoded.dispose();
      else setImage(decoded);
    }).catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => { request.abort(); decoded?.dispose(); };
  }, [figure.id, live]);
  return <View style={styles.group} accessible accessibilityLabel={title + " · " + (figure.caption || figure.id)}>
    <Body>{title}{figure.page && ` · p. ${figure.page}`}</Body>
    <Body>{figure.caption || "Figure"} · {figure.id}</Body>
    {image ? <NativeNitroImage image={image} resizeMode="contain" style={styles.diagram} /> :
      <Body>{failed ? "The diagram is unavailable." : "Loading diagram…"}</Body>}
  </View>;
}

function Reference({ item }: { item: Citation }) {
  const [expanded, setExpanded] = useState(false);
  const [openFigure, setOpenFigure] = useState<string | null>(null);
  const { colors } = useTheme();
  const pages = item.page_start && item.page_end && item.page_end !== item.page_start
    ? ` · pp. ${item.page_start}–${item.page_end}` : item.page_start ? ` · p. ${item.page_start}` : "";
  return <View style={[styles.reference, { borderColor: colors.border }]}>
    <Text accessibilityRole="header" style={{ color: colors.text, fontWeight: type.semibold }}>{item.title} · {item.version}</Text>
    <Body>{item.section}{pages} · {item.risk === "maintenance" ? "Maintenance" : "Information"}</Body>
    {item.warning && <Text accessibilityRole="alert" style={{ color: colors.danger }}>{item.warning}</Text>}
    <ActionButton title={expanded ? "Close excerpt" : "Read reviewed excerpt"} onPress={() => { setExpanded(!expanded); setOpenFigure(null); }} />
    {expanded && <>
      <Text selectable style={{ color: colors.text, fontSize: type.body }}>{item.excerpt}</Text>
      <Body>Document {item.document_id} · Version {item.version_id} · Excerpt {item.chunk_id}</Body>
      {item.source_url && <Text selectable style={{ color: colors.muted }}>{item.source_url}</Text>}
      {item.figures.map((figure, index) => <View key={figure.id} style={styles.group}>
        <ActionButton title={openFigure === figure.id ? "Close diagram" : `View diagram ${index + 1} · ${figure.caption || item.section}`}
          onPress={() => setOpenFigure(openFigure === figure.id ? null : figure.id)} />
        {openFigure === figure.id && <Diagram figure={figure} title={item.title} />}
      </View>)}
    </>}
  </View>;
}

function Evidence({ result, device }: { result: KnowledgeResult; device: DeviceInfo }) {
  if (result.status === "grounded" && (result.manufacturer !== device.manufacturer || result.model !== device.model)) {
    return <StatusBadge label="Device details differ. Check the registered model." tone="danger" />;
  }
  return <View style={styles.group}>
    <StatusBadge label={labels[result.status]} tone={result.status === "grounded" ? "success" : result.status === "safety_stop" ? "danger" : "warning"} />
    <Body>{result.message}</Body>
    {result.status === "grounded" && result.citations.map(item => <Reference key={item.chunk_id} item={item} />)}
  </View>;
}

export function LiveKnowledge({ device, language, controller, state }: {
  device: DeviceInfo; language: LiveLanguage; controller: NativeLiveSession;
  state: ReturnType<NativeLiveSession["getSnapshot"]>;
}) {
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const [code, setCode] = useState("");
  const input = [styles.input, { color: colors.text, backgroundColor: colors.background, borderColor: colors.border }];
  const busy = state.searchState === "searching";
  const invalidCode = Boolean(code.trim()) && !/^[a-zA-Z0-9][a-zA-Z0-9./:_+-]{0,39}$/.test(code.trim());
  return <Panel>
    <SectionTitle>Device references</SectionTitle>
    <Body>{device.manufacturer} {device.model}{device.variant ? " · " + device.variant : ""}</Body>
    <Body>Ask about this model. Keep personal details out of your question.</Body>
    <TextInput accessibilityLabel="Device question" placeholder="What would you like to check?" placeholderTextColor={colors.muted}
      style={input} maxLength={512} value={query} onChangeText={value => { controller.clearKnowledge(); setQuery(value); }} />
    <TextInput accessibilityLabel="Exact error code, optional" placeholder="Exact error code (optional)" placeholderTextColor={colors.muted}
      style={input} autoCorrect={false} autoCapitalize="none" maxLength={40} value={code} onChangeText={value => { controller.clearKnowledge(); setCode(value); }} />
    {invalidCode && <Body>Enter the code exactly as displayed, without spaces.</Body>}
    <ActionButton title={busy ? "Searching reviewed sources…" : "Search device references"} disabled={busy || !query.trim() || invalidCode}
      onPress={() => void controller.ask(query, code, language)} />
    {state.searchState === "failed" && <StatusBadge label="Search unavailable. Try again later." tone="danger" />}
    {state.knowledge && <ScrollView nestedScrollEnabled style={styles.evidence} contentContainerStyle={styles.group}>
      <Evidence key={state.knowledge.citations.map(item => item.chunk_id).join()} result={state.knowledge} device={device} />
    </ScrollView>}
  </Panel>;
}

const styles = StyleSheet.create({
  group: { gap: space.sm },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radius.sm, fontSize: type.body, padding: space.sm },
  reference: { gap: space.sm, borderTopWidth: 1, paddingTop: space.sm },
  diagram: { width: "100%", height: 220 },
  evidence: { maxHeight: 340 },
});
