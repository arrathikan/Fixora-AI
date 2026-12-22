import Link from "next/link";
import type { LiveSession } from "@fixora/shared/live";
import { isTerminalSession, liveDuration, liveStatusLabel, liveTime } from "../lib/live-presentation";

export function LiveHistory({ sessions, deviceNames, showDevice = true }: { sessions: LiveSession[]; deviceNames: Record<string, string>; showDevice?: boolean }) {
  if (!sessions.length) return <div className="panel live-panel"><p className="muted">No live media sessions yet.</p></div>;
  return <ul className="passport-list" role="list">{sessions.map(session => <li key={session.id} className="panel live-panel">
    <header className="live-heading-row"><h3>Live media session</h3><span className="live-status-tag" data-active={session.status === "active"}>{liveStatusLabel(session.status)}</span></header>
    {showDevice && <Link href={`/my-devices/${session.device_id}`} className="live-text-link">{deviceNames[session.device_id] ?? "Registered device passport"}</Link>}
    <dl className="live-details"><div><dt>Started</dt><dd>{liveTime(session.started_at)}</dd></div><div><dt>Ended</dt><dd>{liveTime(session.ended_at)}</dd></div><div><dt>Duration</dt><dd>{liveDuration(session.started_at, session.ended_at)}</dd></div><div><dt>Platform</dt><dd>{session.client_platform === "web" ? "Web" : session.client_platform === "ios" ? "iOS" : "Android"}</dd></div></dl>
    <p className="muted live-small">{session.ai_consent ? "AI processing requested" : "Media transport metadata"}{session.termination_reason ? ` · ${session.termination_reason.replaceAll("_", " ")}` : ""}</p>
    <Link className="button button-outline" href={`/live-repair?session=${session.id}`}>{isTerminalSession(session.status) ? "View session summary" : "View session"}</Link>
  </li>)}</ul>;
}
