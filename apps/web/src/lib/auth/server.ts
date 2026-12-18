import "server-only";

import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { cache } from "react";
import { requestAdminAccess, requestProfile, type BackendResult } from "./backend-client.ts";
import { sessionCookieName } from "./config.ts";
import { refreshAccess } from "./oidc.ts";
import { safeReturnPath } from "./policy.ts";
import type { Profile, ProfileUpdate } from "./profile.ts";
import { SessionStore, type SessionTokens } from "./session-store.ts";

const runtime = globalThis as typeof globalThis & { fixoraSessionStore?: SessionStore };
export const sessions = runtime.fixoraSessionStore ??= new SessionStore();

export type Viewer =
  | { kind: "authenticated"; profile: Profile; csrf: string }
  | { kind: "anonymous"; expired: boolean }
  | { kind: "forbidden"; csrf: string | null }
  | { kind: "unavailable"; csrf: string | null };

export async function sessionId(): Promise<string | undefined> {
  return (await cookies()).get(sessionCookieName())?.value;
}

export async function withAccessToken<T>(
  id: string,
  action: (tokens: SessionTokens) => Promise<BackendResult<T>>,
): Promise<BackendResult<T>> {
  const tokens = await sessions.resolve(id, refreshAccess);
  if (!tokens) return { kind: "unauthorized" };
  const result = await action(tokens);
  if (result.kind !== "unauthorized") return result;
  const refreshed = await sessions.resolve(id, refreshAccess, tokens.accessToken);
  if (!refreshed) return { kind: "unauthorized" };
  const retry = await action(refreshed);
  if (retry.kind === "unauthorized") sessions.destroy(id);
  return retry;
}

export const getViewer = cache(async (): Promise<Viewer> => {
  let id: string | undefined;
  try {
    id = await sessionId();
  } catch (error) {
    unstable_rethrow(error);
    console.warn("Web authentication failed: session cookie lookup");
    return { kind: "unavailable", csrf: null };
  }
  if (!id) return { kind: "anonymous", expired: false };

  const result = await withAccessToken(id, requestProfile);
  if (result.kind === "unauthorized") return { kind: "anonymous", expired: true };
  const csrf = sessions.csrf(id);
  if (result.kind === "forbidden") return { kind: "forbidden", csrf };
  if (result.kind !== "ok") return { kind: "unavailable", csrf };
  if (result.data.account_status !== "active") return { kind: "forbidden", csrf };
  if (!csrf) {
    console.warn("Web authentication rejected: session ended after profile lookup");
    return { kind: "anonymous", expired: true };
  }
  return { kind: "authenticated", profile: result.data, csrf };
});

export async function requireProfile(path: string): Promise<Extract<Viewer, { kind: "authenticated" }>> {
  const viewer = await getViewer();
  if (viewer.kind === "authenticated") return viewer;

  const query = new URLSearchParams({ returnTo: safeReturnPath(path) });
  if (viewer.kind === "anonymous" && viewer.expired) query.set("reason", "expired");
  else if (viewer.kind === "forbidden") query.set("reason", "forbidden");
  else if (viewer.kind === "unavailable") query.set("reason", "unavailable");
  redirect(`/login?${query}`);
}

export async function updateProfile(id: string, patch: ProfileUpdate): Promise<BackendResult<Profile>> {
  return withAccessToken(id, (tokens) => requestProfile(tokens, { patch }));
}

export async function verifyAdminAccess(): Promise<boolean> {
  const id = await sessionId();
  if (!id) return false;
  const result = await withAccessToken(id, requestAdminAccess);
  return result.kind === "ok" && result.data;
}
