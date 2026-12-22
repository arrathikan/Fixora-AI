import { decodeLiveSession, decodeLiveTicket } from "@fixora/shared/live";
import { requestBackend, type BackendResult } from "../../../lib/auth/backend-client";
import { webOrigin } from "../../../lib/auth/config";
import { exactOrigin } from "../../../lib/auth/policy";
import { authHeaders } from "../../../lib/auth/responses";
import { sessionId, sessions, withAccessToken } from "../../../lib/auth/server";
import { parseLiveMutation } from "../../../lib/live-api";

export const runtime = "nodejs";

function resultResponse(result: BackendResult<unknown>) {
  if (result.kind === "ok") return Response.json({ data: result.data, error: null }, { headers: authHeaders });
  const details = {
    unauthorized: [401, "Sign in again to continue the live session."],
    forbidden: [403, "This operation is not permitted."],
    validation: [422, "Check the live session options."],
    "not-found": [404, "The requested live session or device is unavailable."],
    conflict: [409, "An existing session may need to be ended first. Check Repair History."],
    "rate-limited": [429, "The live session reached a usage or rate limit. Try again later."],
    unavailable: [503, "The live session service is temporarily unavailable."],
  } as const;
  const [status, error] = details[result.kind];
  return Response.json({ error }, { status, headers: authHeaders });
}

export async function POST(request: Request) {
  let origin: URL;
  try { origin = webOrigin(); } catch { return resultResponse({ kind: "unavailable" }); }
  if (!exactOrigin(request.headers.get("Origin"), origin.origin)) return resultResponse({ kind: "forbidden" });
  const id = await sessionId();
  if (!id || !sessions.peek(id)) return resultResponse({ kind: "unauthorized" });
  if (!sessions.validCsrf(id, request.headers.get("X-CSRF-Token"))) return resultResponse({ kind: "forbidden" });
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") return resultResponse({ kind: "validation" });
  const operation = parseLiveMutation(await request.json().catch(() => null));
  if (!operation) return resultResponse({ kind: "validation" });
  const base = "/api/v1/live/sessions";
  if (operation.operation === "create") {
    return resultResponse(await withAccessToken(id, tokens => requestBackend(base, tokens, decodeLiveSession, { method: "POST", body: operation.body })));
  }
  if (operation.operation === "read") {
    return resultResponse(await withAccessToken(id, tokens => requestBackend(`${base}/${operation.id}`, tokens, decodeLiveSession)));
  }
  const action = operation.operation === "ticket" ? "connection-ticket" : operation.operation;
  const path = `${base}/${operation.id}/${action}`;
  if (operation.operation === "ticket") {
    return resultResponse(await withAccessToken(id, tokens => requestBackend(path, tokens, decodeLiveTicket, { method: "POST" })));
  }
  if (operation.operation === "end") {
    return resultResponse(await withAccessToken(id, tokens => requestBackend(path, tokens, decodeLiveSession, { method: "POST", body: { reason: operation.reason } })));
  }
  return resultResponse(await withAccessToken(id, tokens => requestBackend(path, tokens, decodeLiveSession, { method: "POST" })));
}
