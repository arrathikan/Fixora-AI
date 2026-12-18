import Link from "next/link";
import { randomUUID } from "node:crypto";
import { categories, categoryLabels, matchLabels, recordKinds, recordLabels, todayUtc, type DeviceInfo } from "@fixora/shared/passport";

export function DeviceFields({ device }: { device?: DeviceInfo }) {
  return <>
    <div className="auth-field"><label htmlFor="category">Category</label><select id="category" name="category" defaultValue={device?.category ?? "monitor"} required>{categories.map(category => <option key={category} value={category}>{categoryLabels[category]}</option>)}</select></div>
    <div className="auth-field"><label htmlFor="manufacturer">Manufacturer</label><input id="manufacturer" name="manufacturer" defaultValue={device?.manufacturer ?? ""} maxLength={100} required /></div>
    <div className="auth-field"><label htmlFor="model">Model</label><input id="model" name="model" defaultValue={device?.model ?? ""} maxLength={120} spellCheck={false} required /></div>
    <div className="auth-field"><label htmlFor="variant">Variant (optional)</label><input id="variant" name="variant" defaultValue={device?.variant ?? ""} maxLength={120} spellCheck={false} /></div>
    <div className="auth-field"><label htmlFor="nickname">Nickname (optional)</label><input id="nickname" name="nickname" defaultValue={device?.nickname ?? ""} maxLength={120} /></div>
    <div className="auth-field"><label htmlFor="purchase-date">Purchase date (optional)</label><input id="purchase-date" name="purchase_date" type="date" max={todayUtc()} defaultValue={device?.purchase_date ?? ""} /></div>
  </>;
}

export function DeviceForm({ csrf, device }: { csrf: string; device?: DeviceInfo }) {
  return <section className="panel passport-panel">
    <h2 id="device-form-title">{device ? "Edit device" : "Register device"}</h2>
    <form action="/api/devices" method="post" className="passport-form" aria-labelledby="device-form-title">
      <input type="hidden" name="csrf" value={csrf} />
      <input type="hidden" name="operation" value={device ? "edit" : "register"} />
      {device ? <input type="hidden" name="device_id" value={device.id} /> : <input type="hidden" name="client_request_id" value={randomUUID()} />}
      <DeviceFields device={device} />
      <button className="button button-primary" type="submit">{device ? "Save changes" : "Register device"}</button>
    </form>
  </section>;
}

export function RecordForm({ csrf, deviceId }: { csrf: string; deviceId: string }) {
  return <section className="panel passport-panel">
    <h2 id="record-form-title">Add passport record</h2>
    <form action="/api/devices" method="post" className="passport-form" aria-labelledby="record-form-title">
      <input type="hidden" name="csrf" value={csrf} /><input type="hidden" name="device_id" value={deviceId} />
      <input type="hidden" name="operation" value="add-record" /><input type="hidden" name="client_request_id" value={randomUUID()} />
      <div className="auth-field"><label htmlFor="record-kind">Record type</label><select name="kind" id="record-kind" required>{recordKinds.map(kind => <option key={kind} value={kind}>{recordLabels[kind]}</option>)}</select></div>
      <div className="auth-field"><label htmlFor="record-title">Title</label><input name="title" id="record-title" maxLength={120} required /></div>
      <div className="auth-field"><label htmlFor="record-date">Date</label><input name="occurred_on" id="record-date" type="date" max={todayUtc()} defaultValue={todayUtc()} required /></div>
      <div className="auth-field"><label htmlFor="record-notes">Notes (optional)</label><p id="notes-hint" className="muted">Describe your own observation without personal identifiers.</p><textarea name="notes" id="record-notes" aria-describedby="notes-hint" rows={4} maxLength={1000} /></div>
      <button className="button button-primary" type="submit">Add record</button>
    </form>
  </section>;
}

export function MatchStatus({ device }: { device: DeviceInfo }) {
  return <p className="muted">{matchLabels[device.model_match]} · Live guidance unavailable</p>;
}

export function PassportFeedback({ result }: { result: unknown }) {
  const messages: Record<string, string> = {
    saved: "Changes saved.", validation: "Check the fields and try again.", conflict: "This request was already used. Review saved records and retry.",
    "not-found": "The requested device or record could not be found.", unavailable: "The device service is temporarily unavailable. Check your saved records before retrying.",
  };
  if (typeof result !== "string" || !Object.hasOwn(messages, result)) return null;
  return <p className={result === "saved" ? "auth-feedback auth-feedback-success" : "auth-feedback"} role={result === "saved" ? "status" : "alert"}>{messages[result]}</p>;
}

export function Pagination({ path, total, offset, limit }: { path: string; total: number; offset: number; limit: number }) {
  if (total <= limit && offset === 0) return null;
  return <nav className="auth-actions" aria-label="Results pages">
    {offset > 0 && <Link className="button button-outline" href={`${path}?offset=${Math.max(0, offset - limit)}`}>Previous</Link>}
    {offset + limit < total && <Link className="button button-outline" href={`${path}?offset=${offset + limit}`}>Next</Link>}
  </nav>;
}
