import { isUuid } from "@fixora/shared/passport";
import { requestBackend, type BackendResult } from "../../../lib/auth/backend-client";
import { webOrigin } from "../../../lib/auth/config";
import { exactOrigin } from "../../../lib/auth/policy";
import { localRedirect, rejectedRequest, unavailableResponse } from "../../../lib/auth/responses";
import { sessionId, sessions, withAccessToken } from "../../../lib/auth/server";
import { decodeDevice, decodeRecord, readDeviceForm, readRecordForm, userDevicePath } from "../../../lib/passport";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let origin: URL;
  try { origin = webOrigin(); } catch { return unavailableResponse(); }
  if (!exactOrigin(request.headers.get("Origin"), origin.origin)) return rejectedRequest();
  const id = await sessionId();
  if (!id || !sessions.peek(id)) return localRedirect("/login", { reason: "expired", returnTo: "/my-devices" });
  const form = await request.formData().catch(() => null);
  if (!form || !sessions.validCsrf(id, form.get("csrf"))) return rejectedRequest();

  const operation = form.get("operation");
  const deviceId = form.get("device_id");
  const target = userDevicePath(deviceId);
  const requestId = form.get("client_request_id");
  const base = `/api/v1/devices`;
  let result: BackendResult<unknown>;
  let success = target;
  try {
    if (operation === "register" && isUuid(requestId)) {
      const body = { ...readDeviceForm(form), client_request_id: requestId };
      const created = await withAccessToken(id, tokens => requestBackend(base, tokens, decodeDevice, { method: "POST", body }));
      result = created;
      if (created.kind === "ok") success = userDevicePath(created.data.id);
    } else if (operation === "edit" && isUuid(deviceId)) {
      const body = readDeviceForm(form);
      result = await withAccessToken(id, tokens => requestBackend(`${base}/${deviceId}`, tokens, decodeDevice, { method: "PATCH", body }));
    } else if (operation === "add-record" && isUuid(deviceId) && isUuid(requestId)) {
      const body = { ...readRecordForm(form), client_request_id: requestId };
      result = await withAccessToken(id, tokens => requestBackend(`${base}/${deviceId}/passport/records`, tokens, decodeRecord, { method: "POST", body }));
    } else if (operation === "delete" && isUuid(deviceId)) {
      result = await withAccessToken(id, tokens => requestBackend(`${base}/${deviceId}`, tokens, value => value === undefined ? true : null, { method: "DELETE" }));
      success = "/my-devices";
    } else if (operation === "delete-record" && isUuid(deviceId) && isUuid(form.get("record_id"))) {
      result = await withAccessToken(id, tokens => requestBackend(`${base}/${deviceId}/passport/records/${form.get("record_id")}`, tokens, value => value === undefined ? true : null, { method: "DELETE" }));
    } else return rejectedRequest();
  } catch {
    return localRedirect(target, { result: "validation" });
  }
  if (result.kind === "ok") return localRedirect(success, { result: "saved" });
  if (result.kind === "unauthorized" || result.kind === "forbidden") {
    return localRedirect("/login", { reason: result.kind === "unauthorized" ? "expired" : "forbidden", returnTo: target });
  }
  return localRedirect(target, { result: result.kind === "rate-limited" ? "unavailable" : result.kind });
}
