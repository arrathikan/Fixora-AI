import type { Metadata } from "next";
import Link from "next/link";
import { deviceTitle } from "@fixora/shared/passport";
import { PageHeading } from "../../components/ui";
import { Pagination } from "../../components/passport";
import { LiveHistory } from "../../components/live-history";
import { requireProfile } from "../../lib/auth/server";
import { readOffset } from "../../lib/passport";
import { getDevice, requirePassportSession } from "../../lib/passport-server";
import { getLiveSessions } from "../../lib/live-server";

export const metadata: Metadata = { title: "Repair History" };

export default async function RepairHistoryPage({ searchParams }: { searchParams: Promise<{ offset?: string }> }) {
  await requireProfile("/repair-history");
  const offset = readOffset((await searchParams).offset);
  const result = await getLiveSessions(offset);
  requirePassportSession(result, "/repair-history");
  const items = result.kind === "ok" ? result.data.items : [];
  const deviceIds = [...new Set(items.map(item => item.device_id))];
  const entries = await Promise.all(deviceIds.map(async id => {
    const device = await getDevice(id);
    return [id, device.kind === "ok" ? deviceTitle(device.data) : "Registered device passport"] as const;
  }));
  return <div className="page-content">
    <PageHeading title="Repair History" description="Review your transport and AI-enabled live session metadata. Verified diagnosis and repair records will arrive in later stages." />
    <section className="stack"><h2>Live media sessions</h2>
      <p className="muted">A completed transport session does not record a successful repair. Owner-reported observations remain in My Devices.</p>
      {result.kind === "ok" ? <><LiveHistory sessions={items} deviceNames={Object.fromEntries(entries)} /><Pagination path="/repair-history" {...result.data} /></> : <p role="alert" className="auth-feedback">Live sessions could not be loaded. <Link href="/repair-history">Try again</Link>.</p>}
      <Link className="button button-primary" href="/live-repair">Prepare a live session</Link>
    </section>
  </div>;
}
