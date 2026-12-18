import { apiBase } from "./config.ts";
import { envelopeProfile, type Profile, type ProfileUpdate } from "./profile.ts";
import type { SessionTokens } from "./session-store.ts";

export type BackendResult<T> =
  | { kind: "ok"; data: T }
  | { kind: "unauthorized" }
  | { kind: "forbidden" }
  | { kind: "validation" }
  | { kind: "unavailable" };

type BackendOptions = { patch?: ProfileUpdate; fetcher?: typeof fetch };

async function requestBackend<T>(
  path: string,
  tokens: SessionTokens,
  decode: (value: unknown) => T | null,
  { patch, fetcher = fetch }: BackendOptions = {},
): Promise<BackendResult<T>> {
  try {
    const response = await fetcher(new URL(path, apiBase()), {
      method: patch ? "PATCH" : "GET",
      headers: {
        Authorization: `Bearer ${tokens.accessToken}`,
        ...(patch ? { "Content-Type": "application/json" } : {}),
        Accept: "application/json",
      },
      ...(patch ? { body: JSON.stringify(patch) } : {}),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (response.status === 401) {
      console.warn("Web authentication rejected: backend HTTP 401");
      return { kind: "unauthorized" };
    }
    if (response.status === 403) {
      console.warn("Web authentication rejected: backend HTTP 403");
      return { kind: "forbidden" };
    }
    if (response.status === 422) return { kind: "validation" };
    if (!response.ok) return { kind: "unavailable" };

    const data = decode(await response.json());
    return data === null ? { kind: "unavailable" } : { kind: "ok", data };
  } catch {
    return { kind: "unavailable" };
  }
}

export async function requestProfile(
  tokens: SessionTokens,
  options?: BackendOptions,
): Promise<BackendResult<Profile>> {
  return requestBackend("/api/v1/users/me", tokens, (value) => {
    const profile = envelopeProfile(value);
    if (!profile || profile.identity_subject !== tokens.subject || profile.identity_issuer !== tokens.issuer) {
      return null;
    }
    return profile;
  }, options);
}

export async function requestAdminAccess(tokens: SessionTokens): Promise<BackendResult<boolean>> {
  return requestBackend("/api/v1/admin/access-check", tokens, (value) => {
    if (typeof value !== "object" || value === null || !("data" in value) ||
      typeof value.data !== "object" || value.data === null || !("allowed" in value.data)) return null;
    return value.data.allowed === true ? true : null;
  });
}
