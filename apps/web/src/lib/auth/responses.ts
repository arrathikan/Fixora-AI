import { NextResponse } from "next/server";
import { webOrigin } from "./config.ts";

export const authHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

export function redirectTo(url: URL): NextResponse {
  return NextResponse.redirect(url, { status: 303, headers: authHeaders });
}

export function localRedirect(path: string, params?: Record<string, string>): NextResponse {
  const url = new URL(path, webOrigin());
  for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value);
  return redirectTo(url);
}

export function rejectedRequest(): Response {
  return new Response("Request could not be authorized.", { status: 403, headers: authHeaders });
}

export function unavailableResponse(): Response {
  return new Response("Authentication is temporarily unavailable.", { status: 503, headers: authHeaders });
}
