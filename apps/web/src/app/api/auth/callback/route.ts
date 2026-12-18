import { cookies } from "next/headers";
import { cookieOptions, sessionCookieName, transactionCookieName } from "../../../../lib/auth/config";
import { finishAuthorization } from "../../../../lib/auth/oidc";
import { localRedirect } from "../../../../lib/auth/responses";
import { sessions } from "../../../../lib/auth/server";
import { SESSION_MAX_AGE } from "../../../../lib/auth/session-store";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const cookieStore = await cookies();
  const name = transactionCookieName();
  const transactionId = cookieStore.get(name)?.value;
  const transaction = transactionId ? sessions.consume(transactionId) : null;

  if (!transaction) {
    console.warn("Web authentication rejected: missing or expired transaction");
    const response = localRedirect("/login", { reason: "authentication" });
    response.cookies.set(name, "", cookieOptions(0));
    return response;
  }

  try {
    const tokens = await finishAuthorization(new URL(request.url).searchParams, transaction);
    const sessionName = sessionCookieName();
    const existing = cookieStore.get(sessionName)?.value;
    if (existing) sessions.destroy(existing);

    const id = sessions.create(tokens);
    const response = localRedirect(transaction.returnTo);
    response.cookies.set(name, "", cookieOptions(0));
    response.cookies.set(sessionName, id, cookieOptions(SESSION_MAX_AGE));
    return response;
  } catch {
    // Error descriptions may contain identity-provider internals or credentials.
    console.warn("Web authentication failed: authorization callback");
    const response = localRedirect("/login", {
      reason: "authentication", returnTo: transaction.returnTo,
    });
    response.cookies.set(name, "", cookieOptions(0));
    return response;
  }
}
