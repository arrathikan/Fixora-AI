import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isUuid } from "@fixora/shared/passport";
import { PageHeading } from "../../components/ui";
import { LiveSessionPanel } from "../../components/live-session";
import { Pagination } from "../../components/passport";
import { requireProfile } from "../../lib/auth/server";
import { readOffset } from "../../lib/passport";
import { getDevice, getDevices, requirePassportSession } from "../../lib/passport-server";
import { getLiveSession, liveConfig } from "../../lib/live-server";

export const metadata: Metadata = { title: "Live Repair" };

export default async function LiveRepairPage({ searchParams }: { searchParams: Promise<{ device?: string; session?: string; offset?: string }> }) {
  const { csrf, profile } = await requireProfile("/live-repair");
  const query = await searchParams;
  const offset = readOffset(query.offset);
  const existing = isUuid(query.session) ? await getLiveSession(query.session) : null;
  if (existing) {
    requirePassportSession(existing, "/live-repair");
    if (existing.kind === "not-found") notFound();
  }
  const session = existing?.kind === "ok" ? existing.data : null;
  const selected = session?.device_id ?? (isUuid(query.device) ? query.device : null);
  const devices = await getDevices(offset);
  requirePassportSession(devices, "/live-repair");
  if (devices.kind !== "ok" || (existing && existing.kind !== "ok")) return <div className="page-content"><PageHeading title="Fixora Live" description="Prepare an authenticated live media session." /><p className="auth-feedback" role="alert">The live session or registered devices could not be loaded.</p><Link href="/live-repair" className="button button-outline">Try again</Link></div>;

  const items = [...devices.data.items];
  if (selected && !items.some(item => item.id === selected)) {
    const result = await getDevice(selected);
    requirePassportSession(result, "/live-repair");
    if (result.kind === "not-found") notFound();
    if (result.kind !== "ok") return <div className="page-content"><PageHeading title="Fixora Live" description="Prepare an authenticated live media session." /><p className="auth-feedback" role="alert">The selected device could not be loaded.</p><Link href="/live-repair" className="button button-outline">Choose another device</Link></div>;
    items.unshift(result.data);
  }
  return <div className="page-content">
    <PageHeading title="Fixora Live" description="Create an authenticated live session for your registered device. Opt in separately to AI voice conversation and visual observations." />
    <LiveSessionPanel key={`${session?.id ?? "new"}:${selected ?? "choose"}:${offset}`} devices={items} initialDeviceId={selected} initialSession={session} preferredLanguage={profile.preferred_language} csrf={csrf} {...liveConfig()} />
    {!session && <Pagination path="/live-repair" {...devices.data} />}
  </div>;
}
