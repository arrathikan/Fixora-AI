import type { Metadata } from "next";
import Link from "next/link";
import { categoryLabels, deviceTitle } from "@fixora/shared/passport";
import { PageHeading } from "../../components/ui";
import { DeviceForm, MatchStatus, Pagination, PassportFeedback } from "../../components/passport";
import { requireProfile } from "../../lib/auth/server";
import { readOffset } from "../../lib/passport";
import { getDevices, requirePassportSession } from "../../lib/passport-server";

export const metadata: Metadata = { title: "My Devices" };

export default async function DevicesPage({ searchParams }: { searchParams: Promise<{ offset?: string; result?: string }> }) {
  const { csrf } = await requireProfile("/my-devices");
  const { offset, result } = await searchParams;
  const response = await getDevices(readOffset(offset));
  requirePassportSession(response, "/my-devices");
  return <div className="page-content">
    <PageHeading title="My Devices" description="Manage registered devices and their private digital passports." />
    <PassportFeedback result={result} />
    <div className="passport-layout">
      <section className="stack">
        <h2>Your devices</h2>
        {response.kind !== "ok" ? <p role="alert" className="auth-feedback">Device records could not be loaded. <Link href="/my-devices">Try again</Link>.</p> : <>
          {response.data.items.length === 0 ? <div className="panel passport-panel"><h3>No device records</h3><p className="muted">Register a device to create its digital passport.</p></div> : <ul className="passport-list" role="list">
            {response.data.items.map(device => <li className="panel passport-panel" key={device.id}>
              <h3>{deviceTitle(device)}</h3><p>{device.manufacturer} {device.model}{device.variant ? ` · ${device.variant}` : ""}</p>
              <p className="muted">{categoryLabels[device.category]}</p><MatchStatus device={device} />
              <div className="auth-actions"><Link className="button button-outline" href={`/my-devices/${device.id}`} aria-label={`View passport for ${deviceTitle(device)}`}>View passport</Link><Link className="button button-primary" href={`/live-repair?device=${device.id}`} aria-label={`Start live session for ${deviceTitle(device)}`}>Start live session</Link></div>
            </li>)}
          </ul>}
          <Pagination path="/my-devices" {...response.data} />
        </>}
      </section>
      <DeviceForm csrf={csrf} />
    </div>
  </div>;
}
