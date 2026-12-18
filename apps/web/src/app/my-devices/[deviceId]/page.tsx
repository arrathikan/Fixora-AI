import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { categoryLabels, deviceTitle, isUuid, recordLabels } from "@fixora/shared/passport";
import { ConfirmDelete } from "../../../components/confirm-delete";
import { DeviceForm, MatchStatus, Pagination, PassportFeedback, RecordForm } from "../../../components/passport";
import { PageHeading } from "../../../components/ui";
import { requireProfile } from "../../../lib/auth/server";
import { readOffset } from "../../../lib/passport";
import { getPassport, requirePassportSession } from "../../../lib/passport-server";

export const metadata: Metadata = { title: "Device Passport" };

export default async function DevicePassportPage({ params, searchParams }: { params: Promise<{ deviceId: string }>; searchParams: Promise<{ offset?: string; result?: string }> }) {
  const { deviceId } = await params;
  if (!isUuid(deviceId)) notFound();
  const path = `/my-devices/${deviceId}`;
  const { csrf } = await requireProfile(path);
  const { offset, result } = await searchParams;
  const response = await getPassport(deviceId, readOffset(offset));
  requirePassportSession(response, path);
  if (response.kind === "not-found") notFound();
  if (response.kind !== "ok") return <div className="page-content"><PageHeading title="Device passport" description="View your device history." /><p className="auth-feedback" role="alert">The passport could not be loaded.</p><Link href="/my-devices">Back to My Devices</Link></div>;
  const { device, records, total, limit, offset: currentOffset } = response.data;
  const name = deviceTitle(device);
  return <div className="page-content">
    <Link href="/my-devices" className="button button-outline">Back to My Devices</Link>
    <PageHeading title={name} description="Digital device passport" />
    <PassportFeedback result={result} />
    <section className="panel passport-panel"><h2>Device details</h2><p>{device.manufacturer} {device.model}{device.variant ? ` · ${device.variant}` : ""}</p><p className="muted">{categoryLabels[device.category]}{device.purchase_date ? ` · Purchased ${device.purchase_date}` : ""}</p><MatchStatus device={device} /></section>
    <div className="passport-layout">
      <div className="stack">
        <section className="stack"><h2>Passport history</h2><p className="muted">These entries are your own observations and repair notes.</p>
          {records.length === 0 ? <div className="panel passport-panel"><p>No passport records yet.</p></div> : <ul className="passport-list" role="list">{records.map(record => <li className="panel passport-panel" key={record.id}>
            <h3>{record.title}</h3><p className="muted"><time dateTime={record.occurred_on}>{record.occurred_on}</time> · {recordLabels[record.kind]} · Owner reported</p>
            {record.notes && <p className="passport-notes">{record.notes}</p>}
            <ConfirmDelete csrf={csrf} deviceId={device.id} recordId={record.id} name={record.title} />
          </li>)}</ul>}
          <Pagination path={path} total={total} limit={limit} offset={currentOffset} />
        </section>
        <RecordForm csrf={csrf} deviceId={device.id} />
      </div>
      <div className="stack"><DeviceForm csrf={csrf} device={device} /><section className="panel passport-panel"><h2>Delete device</h2><p className="muted">Remove the device and its passport history.</p><ConfirmDelete csrf={csrf} deviceId={device.id} name={name} /></section></div>
    </div>
  </div>;
}
