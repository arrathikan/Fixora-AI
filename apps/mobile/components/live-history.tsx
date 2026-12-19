import { type LiveSessionPage } from "@fixora/shared/live";
import { deviceTitle } from "@fixora/shared/passport";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { useAuth } from "./auth-provider";
import { errorMessage } from "./passport-forms";
import { ActionButton, Body, Panel, SectionTitle, StatusBadge } from "./ui";

export function LiveHistory({ deviceId, label }: { deviceId?: string; label?: string }) {
  const { live, passport } = useAuth();
  const router = useRouter();
  const [page, setPage] = useState<LiveSessionPage | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    setPage(null); setError(null); setNames({});
    void live.list(offset, deviceId).then(async page => {
      if (!active) return;
      setPage(page);
      if (deviceId && label) { setNames({ [deviceId]: label }); return; }
      const ids = [...new Set(page.items.map(session => session.device_id))];
      const results = await Promise.all(ids.map(async id => {
        try { return [id, deviceTitle((await passport.getPassport(id)).device)] as const; }
        catch { return [id, "Registered device"] as const; }
      }));
      if (active) setNames(Object.fromEntries(results));
    }).catch(error => { if (active) setError(errorMessage(error)); });
    return () => { active = false; };
  }, [deviceId, label, live, passport, offset, revision]));

  return <>
    <SectionTitle>Live communication history</SectionTitle>
    <Body>Session records contain communication status and timing. They do not establish repair outcomes.</Body>
    {error ? <Panel><StatusBadge label={error} tone="danger" /><ActionButton title="Retry history" onPress={() => setRevision(value => value + 1)} /></Panel> : !page ? <Body>Loading live sessions…</Body> : <>
      {page.items.length === 0 && <Panel><Body>No live sessions have been recorded.</Body></Panel>}
      {page.items.map(session => <Panel key={session.id}>
        <SectionTitle>{names[session.device_id] ?? "Registered device"}</SectionTitle>
        <StatusBadge label={session.status} tone="neutral" />
        <Body>{new Date(session.started_at).toLocaleString()} · {session.client_platform}</Body>
        {session.ended_at && <Body>Ended: {new Date(session.ended_at).toLocaleString()}</Body>}
        <ActionButton title="Open live session" onPress={() => router.push({ pathname: "/live-repair", params: { session: session.id } })} />
      </Panel>)}
      {offset > 0 && <ActionButton title="Previous sessions" onPress={() => setOffset(Math.max(0, offset - page.limit))} />}
      {offset + page.limit < page.total && <ActionButton title="More sessions" onPress={() => setOffset(offset + page.limit)} />}
    </>}
  </>;
}
