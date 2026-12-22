import { webOrigin } from "../../../lib/auth/config";
import { exactOrigin } from "../../../lib/auth/policy";
import { parseProfileForm } from "../../../lib/auth/profile";
import { localRedirect, rejectedRequest, unavailableResponse } from "../../../lib/auth/responses";
import { sessionId, sessions, updateProfile } from "../../../lib/auth/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let origin: URL;
  try {
    origin = webOrigin();
  } catch {
    return unavailableResponse();
  }
  if (!exactOrigin(request.headers.get("Origin"), origin.origin)) return rejectedRequest();

  const id = await sessionId();
  if (!id || !sessions.peek(id)) return localRedirect("/login", { reason: "expired", returnTo: "/profile" });
  const form = await request.formData().catch(() => null);
  if (!form || !sessions.validCsrf(id, form.get("csrf"))) return rejectedRequest();

  const patch = parseProfileForm(form);
  if (!patch) return localRedirect("/profile", { result: "validation" });

  const result = await updateProfile(id, patch);
  if (result.kind === "ok") return localRedirect("/profile", { result: "saved" });
  if (result.kind === "unauthorized" || result.kind === "forbidden") {
    return localRedirect("/login", { reason: result.kind === "unauthorized" ? "expired" : "forbidden", returnTo: "/profile" });
  }
  return localRedirect("/profile", { result: result.kind === "rate-limited" ? "unavailable" : result.kind });
}
