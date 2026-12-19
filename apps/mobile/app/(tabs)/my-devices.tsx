import { categoryLabels, deviceTitle, matchLabels, type DevicePage } from "@fixora/shared/passport";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { space } from "@fixora/shared/tokens";
import { useAuth } from "../../components/auth-provider";
import { DeviceEditor, errorMessage } from "../../components/passport-forms";
import { ActionButton, Body, NavCard, Panel, Screen, ScreenHeading, SectionTitle, StatusBadge } from "../../components/ui";

export default function MyDevicesScreen() {
  const { passport } = useAuth();
  const router = useRouter();
  const [page, setPage] = useState<DevicePage | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [registering, setRegistering] = useState(false);
  useFocusEffect(useCallback(() => {
    let active = true;
    setError(null); setPage(null);
    void passport.listDevices(offset).then(result => { if (active) setPage(result); }).catch(error => { if (active) setError(errorMessage(error)); });
    return () => { active = false; };
  }, [passport, offset, refresh]));
  return <Screen>
    <ScreenHeading title="My Devices" description="Manage your devices and their private digital passports." />
    <ActionButton primary title={registering ? "Close registration" : "Register device"} onPress={() => setRegistering(value => !value)} />
    {registering && <DeviceEditor save={async (fields, client_request_id) => {
      const device = await passport.createDevice({ ...fields, client_request_id });
      setRegistering(false); setOffset(0); setRefresh(value => value + 1);
      router.push({ pathname: "/device/[deviceId]", params: { deviceId: device.id } });
    }} />}
    <SectionTitle>Your devices</SectionTitle>
    {error ? <Panel><StatusBadge tone="danger" label={error} /><ActionButton title="Try again" onPress={() => setRefresh(value => value + 1)} /></Panel> : !page ? <Body>Loading devices…</Body> : <>
      {page.items.length === 0 && <Panel><Body>No device records. Register your first device to create its passport.</Body></Panel>}
      {page.items.map(device => <View key={device.id} style={{ gap: space.sm }}>
        <NavCard href={{ pathname: "/device/[deviceId]", params: { deviceId: device.id } }} title={deviceTitle(device)} summary={`${categoryLabels[device.category]} · ${device.manufacturer} ${device.model}\n${matchLabels[device.model_match]} · Guidance unavailable`} icon="devices" />
        <ActionButton title="Start live session" onPress={() => router.push({ pathname: "/live-repair", params: { device: device.id } })} />
      </View>)}
      {offset > 0 && <ActionButton title="Previous" onPress={() => setOffset(Math.max(0, offset - page.limit))} />}
      {offset + page.limit < page.total && <ActionButton title="Next" onPress={() => setOffset(offset + page.limit)} />}
    </>}
  </Screen>;
}
