import { decodeKnowledgeResult } from "@fixora/shared/knowledge";
import { requestBackend, type BackendResult } from "../../../lib/auth/backend-client";
import { webOrigin } from "../../../lib/auth/config";
import { exactOrigin } from "../../../lib/auth/policy";
import { authHeaders } from "../../../lib/auth/responses";
import { sessionId, sessions, verifyAdminAccess, withAccessToken } from "../../../lib/auth/server";
import { boundedBytes, knowledgeLimit, parseKnowledgeOperation, validPng } from "../../../lib/knowledge-api";

export const runtime = "nodejs";
const allowRequest = knowledgeLimit();

function failure(kind: Exclude<BackendResult<unknown>["kind"], "ok">) {
  const messages = {
    unauthorized: [401, "Sign in again to continue."],
    forbidden: [403, "You do not have access to this operation."],
    validation: [422, "Check the submitted fields, file format and size."],
    "not-found": [404, "The device or reference is unavailable."],
    conflict: [409, "Check for a duplicate or a change in review status. Refresh and try again."],
    "rate-limited": [429, "Too many requests. Try again in a minute."],
    unavailable: [503, "Knowledge service unavailable. Please try again later."],
  } as const;
  const [status, error] = messages[kind];
  return Response.json({ error }, { status, headers: authHeaders });
}

export async function POST(request: Request) {
  let origin: URL;
  try { origin = webOrigin(); } catch { return failure("unavailable"); }
  if (!exactOrigin(request.headers.get("Origin"), origin.origin)) return failure("forbidden");
  const id = await sessionId();
  const session = id && sessions.peek(id);
  if (!id || !session) return failure("unauthorized");
  if (!sessions.validCsrf(id, request.headers.get("X-CSRF-Token"))) return failure("forbidden");
  if (!allowRequest(session.subject)) return failure("rate-limited");
  if (request.headers.get("Content-Type")?.split(";")[0].trim() !== "application/json") return failure("validation");

  // Authorize large uploads before buffering any file bytes.
  const upload = request.headers.get("X-Knowledge-Upload") === "1";
  if (upload && !(await verifyAdminAccess())) return failure("forbidden");
  let input: unknown;
  try {
    const bytes = await boundedBytes(request, upload ? 8 * 1024 * 1024 + 32768 : 65536);
    if (!bytes) return failure("validation");
    input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch { return failure("validation"); }
  const operation = parseKnowledgeOperation(input);
  if (!operation || upload !== (operation.path === "/api/v1/admin/knowledge/documents" && operation.method === "POST")) return failure("validation");
  if (operation.admin && !upload && !(await verifyAdminAccess())) return failure("forbidden");
  const { path, method, body, image } = operation;
  if (image) {
    const result = await withAccessToken(id, tokens => requestBackend(path, tokens,
      value => value instanceof Response && value.status === 200 && value.headers.get("content-type") === "image/png" ? value : null,
      { image: true }));
    if (result.kind !== "ok") return failure(result.kind);
    const png = await boundedBytes(result.data, 8 * 1024 * 1024).catch(() => null);
    if (!validPng(png)) return failure("unavailable");
    return new Response(png.buffer, { headers: { ...authHeaders, "Content-Type": "image/png", "Content-Security-Policy": "default-src 'none'; sandbox" } });
  }
  const result = await withAccessToken(id, tokens => requestBackend(path, tokens, value => {
    if (value === undefined && operation.admin) return {};
    if (!value || typeof value !== "object" || !("data" in value) || !value.data || typeof value.data !== "object") return null;
    return operation.admin ? value.data : decodeKnowledgeResult(value.data);
  }, { method, body }));
  if (result.kind !== "ok") return failure(result.kind);
  return Response.json({ data: result.data, error: null }, { headers: authHeaders });
}
