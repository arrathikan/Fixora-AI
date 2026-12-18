import { categories, categoryLabels, recordKinds, recordLabels, requestIdentity, todayUtc, validateDevice, validateRecord, type DeviceFields, type DeviceFormValues, type DeviceInfo, type RecordCreate, type RecordFormValues, type RequestIdentity } from "@fixora/shared/passport";
import { minimumTouchTarget, radius, space, type } from "@fixora/shared/tokens";
import * as Crypto from "expo-crypto";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTheme } from "./providers";
import { ActionButton, Panel, SectionTitle, StatusBadge } from "./ui";

export function errorMessage(error: unknown) { return error instanceof Error ? error.message : "The request could not be completed."; }

function Field({ label, value, update, maxLength, multiline = false, date = false, disabled }: { label: string; value: string; update: (value: string) => void; maxLength: number; multiline?: boolean; date?: boolean; disabled: boolean }) {
  const { colors } = useTheme();
  return <View style={styles.field}><Text style={[styles.label, { color: colors.text }]}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={update} maxLength={maxLength} editable={!disabled}
      multiline={multiline} placeholder={date ? "YYYY-MM-DD" : undefined} placeholderTextColor={colors.muted}
      autoCorrect={multiline} style={[styles.input, multiline && styles.notes, { borderColor: colors.border, color: colors.text, backgroundColor: colors.background }]} />
  </View>;
}

function Choices<T extends string>({ label, options, labels, current, select, disabled }: { label: string; options: readonly T[]; labels: Record<T, string>; current: T; select: (value: T) => void; disabled: boolean }) {
  const { colors } = useTheme();
  return <View style={styles.field}><Text style={[styles.label, { color: colors.text }]}>{label}</Text>
    <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel={label}>{options.map(option => <Pressable key={option} accessibilityRole="radio" accessibilityState={{ checked: current === option, disabled }} disabled={disabled} onPress={() => select(option)} style={[styles.choice, { borderColor: current === option ? colors.primary : colors.border, backgroundColor: current === option ? colors.primaryTint : colors.surface }]}><Text style={{ color: colors.text }}>{labels[option]}</Text></Pressable>)}</View>
  </View>;
}

export function DeviceEditor({ device, save }: { device?: DeviceInfo; save: (fields: DeviceFields, requestId: string) => Promise<void> }) {
  const [form, setForm] = useState<DeviceFormValues>({ category: device?.category ?? "monitor", manufacturer: device?.manufacturer ?? "", model: device?.model ?? "", variant: device?.variant ?? "", nickname: device?.nickname ?? "", purchase_date: device?.purchase_date ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previous = useRef<RequestIdentity | null>(null);
  const active = useRef(false);
  function set<K extends keyof DeviceFormValues>(key: K, value: DeviceFormValues[K]) { setForm(current => ({ ...current, [key]: value })); }
  async function submit() {
    if (active.current) return;
    active.current = true; setBusy(true); setError(null);
    try {
      const data = validateDevice(form);
      const request = requestIdentity(data, previous.current, Crypto.randomUUID);
      previous.current = request;
      await save(data, request.id);
      previous.current = null;
    } catch (error) { setError(errorMessage(error)); }
    finally { active.current = false; setBusy(false); }
  }
  return <Panel><SectionTitle>{device ? "Edit device" : "Register device"}</SectionTitle>
    <Choices label="Category" options={categories} labels={categoryLabels} current={form.category} select={value => set("category", value)} disabled={busy} />
    <Field label="Manufacturer" value={form.manufacturer} update={value => set("manufacturer", value)} maxLength={100} disabled={busy} />
    <Field label="Model" value={form.model} update={value => set("model", value)} maxLength={120} disabled={busy} />
    <Field label="Variant (optional)" value={form.variant} update={value => set("variant", value)} maxLength={120} disabled={busy} />
    <Field label="Nickname (optional)" value={form.nickname} update={value => set("nickname", value)} maxLength={120} disabled={busy} />
    <Field label="Purchase date (optional, YYYY-MM-DD)" value={form.purchase_date} update={value => set("purchase_date", value)} maxLength={10} date disabled={busy} />
    {error && <StatusBadge label={error} tone="danger" />}
    <ActionButton title={busy ? "Saving…" : device ? "Save changes" : "Register device"} primary disabled={busy} onPress={() => void submit()} />
  </Panel>;
}

export function RecordEditor({ save }: { save: (record: RecordCreate) => Promise<void> }) {
  const [form, setForm] = useState<RecordFormValues>({ kind: "maintenance", title: "", notes: "", occurred_on: todayUtc() });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previous = useRef<RequestIdentity | null>(null);
  const active = useRef(false);
  function set<K extends keyof RecordFormValues>(key: K, value: RecordFormValues[K]) { setForm(current => ({ ...current, [key]: value })); }
  async function submit() {
    if (active.current) return;
    active.current = true; setBusy(true); setError(null);
    try {
      const data = validateRecord(form);
      const request = requestIdentity(data, previous.current, Crypto.randomUUID);
      previous.current = request;
      await save({ ...data, client_request_id: request.id });
      previous.current = null;
      setForm({ kind: "maintenance", title: "", notes: "", occurred_on: todayUtc() });
    } catch (error) { setError(errorMessage(error)); }
    finally { active.current = false; setBusy(false); }
  }
  return <Panel><SectionTitle>Add passport record</SectionTitle>
    <Choices label="Record type" options={recordKinds} labels={recordLabels} current={form.kind} select={value => set("kind", value)} disabled={busy} />
    <Field label="Title" value={form.title} update={value => set("title", value)} maxLength={120} disabled={busy} />
    <Field label="Date (YYYY-MM-DD)" value={form.occurred_on} update={value => set("occurred_on", value)} maxLength={10} date disabled={busy} />
    <Field label="Notes (optional)" value={form.notes} update={value => set("notes", value)} maxLength={1000} multiline disabled={busy} />
    {error && <StatusBadge label={error} tone="danger" />}
    <ActionButton primary title={busy ? "Saving…" : "Add record"} disabled={busy} onPress={() => void submit()} />
  </Panel>;
}

const styles = StyleSheet.create({
  field: { gap: space.xs }, label: { fontSize: type.body, fontWeight: type.semibold },
  input: { minHeight: minimumTouchTarget, borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: type.body },
  notes: { minHeight: 92, textAlignVertical: "top" }, options: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  choice: { minHeight: minimumTouchTarget, justifyContent: "center", borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
});
