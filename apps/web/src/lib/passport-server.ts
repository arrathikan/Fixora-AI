import "server-only";

import { redirect } from "next/navigation";
import { requestBackend, type BackendResult } from "./auth/backend-client";
import { sessionId, withAccessToken } from "./auth/server";
import { decodeDevice, decodeDevices, decodePassport } from "./passport";

export async function getDevices(offset: number) {
  const id = await sessionId();
  if (!id) return { kind: "unauthorized" } as const;
  return withAccessToken(id, tokens => requestBackend(`/api/v1/devices?limit=20&offset=${offset}`, tokens, decodeDevices));
}

export async function getPassport(deviceId: string, offset: number) {
  const id = await sessionId();
  if (!id) return { kind: "unauthorized" } as const;
  return withAccessToken(id, tokens => requestBackend(`/api/v1/devices/${deviceId}/passport?limit=20&offset=${offset}`, tokens, decodePassport));
}

export async function getDevice(deviceId: string) {
  const id = await sessionId();
  if (!id) return { kind: "unauthorized" } as const;
  return withAccessToken(id, tokens => requestBackend(`/api/v1/devices/${deviceId}`, tokens, decodeDevice));
}

export function requirePassportSession(result: BackendResult<unknown>, target: string) {
  if (result.kind === "unauthorized" || result.kind === "forbidden") {
    redirect(`/login?${new URLSearchParams({ returnTo: target, reason: result.kind === "unauthorized" ? "expired" : "forbidden" })}`);
  }
}
