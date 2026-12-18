import { cookieOptions, sessionCookieName, transactionCookieName, webOrigin } from "../../../../lib/auth/config";
import { providerLogout } from "../../../../lib/auth/oidc";
import { exactOrigin } from "../../../../lib/auth/policy";
import { redirectTo, rejectedRequest, unavailableResponse } from "../../../../lib/auth/responses";
import { sessionId, sessions } from "../../../../lib/auth/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let origin: URL;
  try {
    origin = webOrigin();
  } catch {
    console.warn("Web logout failed: origin configuration");
    return unavailableResponse();
  }
  if (!exactOrigin(request.headers.get("Origin"), origin.origin)) {
    console.warn("Web logout rejected: request origin");
    return rejectedRequest();
  }

  const id = await sessionId();
  if (!id) return redirectTo(origin);
  if (sessions.peek(id)) {
    const form = await request.formData().catch(() => null);
    if (!form || !sessions.validCsrf(id, form.get("csrf"))) {
      console.warn("Web logout rejected: CSRF validation");
      return rejectedRequest();
    }
  }
  const tokens = sessions.destroy(id);
  let destination = origin;
  try {
    destination = await providerLogout(tokens);
  } catch {
    console.warn("Web logout failed: identity provider logout");
    destination = new URL("/login?reason=logout", origin);
  }

  const response = redirectTo(destination);
  response.cookies.set(sessionCookieName(), "", cookieOptions(0));
  response.cookies.set(transactionCookieName(), "", cookieOptions(0));
  return response;
}
