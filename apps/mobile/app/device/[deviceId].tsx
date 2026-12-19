import { categoryLabels, deviceTitle, isUuid, matchLabels, recordLabels, type Passport } from "@fixora/shared/passport";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { useAuth } from "../../components/auth-provider";
import { LiveHistory } from "../../components/live-history";
import { DeviceEditor, RecordEditor, errorMessage } from "../../components/passport-forms";
import { ActionButton, Body, Panel, Screen, ScreenHeading, SectionTitle, StatusBadge } from "../../components/ui";

export default function DevicePassportScreen() {
  const { deviceId } = useLocalSearchParams<{ deviceId: string }>();
  const { passport } = useAuth();
  const router = useRouter();
  const [data, setData] = useState<Passport | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const active = useRef(false);
  const reload = useCallback(() => { setOffset(0); setRefresh(value => value + 1); }, []);
  useEffect(() => {
    let current = true;
    setData(null); setError(null);
    if (!isUuid(deviceId)) { setError("Invalid device identifier."); return; }
    void passport.getPassport(deviceId, offset).then(result => { if (current) setData(result); }).catch(error => { if (current) setError(errorMessage(error)); });
    return () => { current = false; };
  }, [passport, deviceId, offset, refresh]);
  async function remove(recordId?: string) {
    if (!isUuid(deviceId) || active.current) return;
    active.current = true; setBusy(true); setError(null);
    try {
      if (recordId) { await passport.deleteRecord(deviceId, recordId); reload(); setMessage("Record deleted."); }
      else { await passport.deleteDevice(deviceId); router.replace("/my-devices"); }
    } catch (error) { setError(errorMessage(error)); }
    finally { active.current = false; setBusy(false); }
  }
  function confirm(name: string, recordId?: string) {
    Alert.alert(recordId ? "Delete record?" : "Delete device?", recordId ? `Remove ${name}?` : `Remove ${name} and all its passport records?`, [{ text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: () => void remove(recordId) }]);
  }
  if (!data) return <Screen><ScreenHeading title="Device passport" description="View your device and its history." />{error ? <Panel><StatusBadge tone="danger" label={error} /><ActionButton title="Try again" onPress={reload} /><ActionButton title="Back to My Devices" onPress={() => router.replace("/my-devices")} /></Panel> : <Body>Loading passport…</Body>}</Screen>;
  const { device, records, total, limit } = data;
  return <Screen>
    <ScreenHeading title={deviceTitle(device)} description="Digital device passport" />
    {error && <StatusBadge label={error} tone="danger" />}{message && <StatusBadge label={message} tone="success" />}
    <Panel><SectionTitle>Device details</SectionTitle><Body>{device.manufacturer} {device.model}{device.variant ? ` · ${device.variant}` : ""}</Body><Body>{categoryLabels[device.category]}{device.purchase_date ? ` · Purchased ${device.purchase_date}` : ""}</Body><StatusBadge label={matchLabels[device.model_match]} tone="neutral" /><Body>Live guidance unavailable</Body></Panel>
    <ActionButton primary title="Start live session" onPress={() => router.push({ pathname: "/live-repair", params: { device: device.id } })} />
    <LiveHistory deviceId={device.id} label={deviceTitle(device)} />
    <SectionTitle>Passport history</SectionTitle>
    {records.length === 0 && <Panel><Body>No passport records yet.</Body></Panel>}
    {records.map(record => <Panel key={record.id}><SectionTitle>{record.title}</SectionTitle><Body>{record.occurred_on} · {recordLabels[record.kind]} · Owner reported</Body>{record.notes && <Body>{record.notes}</Body>}<ActionButton title="Delete record" disabled={busy} onPress={() => confirm(record.title, record.id)} /></Panel>)}
    {offset > 0 && <ActionButton title="Previous" onPress={() => setOffset(Math.max(0, offset - limit))} />}
    {offset + limit < total && <ActionButton title="Next" onPress={() => setOffset(offset + limit)} />}
    <RecordEditor save={async record => { await passport.createRecord(device.id, record); setMessage("Record saved."); reload(); }} />
    <DeviceEditor key={device.updated_at} device={device} save={async fields => { await passport.updateDevice(device.id, fields); setMessage("Device saved."); reload(); }} />
    <Panel><SectionTitle>Delete device</SectionTitle><Body>Remove the device and its passport history.</Body><ActionButton title="Delete device" disabled={busy} onPress={() => confirm(deviceTitle(device))} /></Panel>
  </Screen>;
}
