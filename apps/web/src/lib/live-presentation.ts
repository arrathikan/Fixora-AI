import type { LiveStatus } from "@fixora/shared/live";

const terminalStatuses: LiveStatus[] = ["completed", "cancelled", "failed", "expired"];

export function isTerminalSession(status: LiveStatus): boolean {
  return terminalStatuses.includes(status);
}

export function liveStatusLabel(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export function liveTime(value: string | null) {
  return value ? `${new Date(value).toISOString().slice(0, 19).replace("T", " ")} UTC` : "—";
}

export function liveDuration(start: string, end: string | number | null) {
  if (end === null) return "—";
  const seconds = Math.max(0, Math.floor(((typeof end === "number" ? end : Date.parse(end)) - Date.parse(start)) / 1000));
  if (!Number.isFinite(seconds)) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours, minutes, seconds % 60].map(value => String(value).padStart(2, "0")).join(":");
}
