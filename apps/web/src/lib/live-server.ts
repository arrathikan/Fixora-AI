import "server-only";

import { decodeLiveSession, decodeLiveSessions } from "@fixora/shared/live";
import { requestBackend } from "./auth/backend-client";
import { apiBase, webOrigin } from "./auth/config";
import { sessionId, withAccessToken } from "./auth/server";

export async function getLiveSessions(offset: number, device?: string) {
  const id = await sessionId();
  if (!id) return { kind: "unauthorized" } as const;
  const query = new URLSearchParams({ limit: "20", offset: String(offset) });
  if (device) query.set("device_id", device);
  return withAccessToken(id, tokens => requestBackend(`/api/v1/live/sessions?${query}`, tokens, decodeLiveSessions));
}

export async function getLiveSession(liveId: string) {
  const id = await sessionId();
  if (!id) return { kind: "unauthorized" } as const;
  return withAccessToken(id, tokens => requestBackend(`/api/v1/live/sessions/${liveId}`, tokens, decodeLiveSession));
}

export function liveConfig() {
  const origin = webOrigin();
  return {
    apiOrigin: process.env.FIXORA_WEB_LIVE_API_ORIGIN || process.env.NEXT_PUBLIC_API_BASE_URL || apiBase().origin,
    allowInsecure: origin.protocol === "http:" && process.env.FIXORA_WEB_ALLOW_INSECURE_HTTP === "true",
    sampleIntervalMs: Math.max(1000, Math.min(10000, Number(process.env.FIXORA_WEB_LIVE_SAMPLE_INTERVAL_MS) || 1000)),
  };
}
