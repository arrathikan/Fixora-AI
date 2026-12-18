import { cookies } from "next/headers";
import { cookieOptions, transactionCookieName, webOrigin } from "../../../../lib/auth/config";
import { startAuthorization } from "../../../../lib/auth/oidc";
import { exactOrigin, safeReturnPath } from "../../../../lib/auth/policy";
import { localRedirect, redirectTo, rejectedRequest, unavailableResponse } from "../../../../lib/auth/responses";
import { sessions } from "../../../../lib/auth/server";
import { TRANSACTION_MAX_AGE } from "../../../../lib/auth/session-store";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let expectedOrigin: string;
  try {
    expectedOrigin = webOrigin().origin;
  } catch {
    console.warn("Web authentication failed: origin configuration");
    return unavailableResponse();
  }
  if (!exactOrigin(request.headers.get("Origin"), expectedOrigin)) {
    console.warn("Web authentication rejected: request origin");
    return rejectedRequest();
  }

  const form = await request.formData().catch(() => null);
  const intent = form?.get("intent");
  if (intent !== "login" && intent !== "register" && intent !== "reset") {
    console.warn("Web authentication rejected: invalid form");
    return rejectedRequest();
  }
  const returnTo = safeReturnPath(form?.get("returnTo"));

  try {
    const { url, transaction } = await startAuthorization(intent, returnTo);
    const name = transactionCookieName();
    const previous = (await cookies()).get(name)?.value;
    if (previous) sessions.consume(previous);
    const id = sessions.begin(transaction);
    const response = redirectTo(url);
    response.cookies.set(name, id, cookieOptions(TRANSACTION_MAX_AGE));
    return response;
  } catch {
    console.warn("Web authentication failed: authorization initiation");
    return localRedirect("/login", { reason: "unavailable", returnTo });
  }
}
