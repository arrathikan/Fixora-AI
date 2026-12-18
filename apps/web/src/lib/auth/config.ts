import { isIP } from "node:net";

const developmentOrigin = "http://localhost:3000";
const developmentIssuer = "http://localhost:8082/realms/fixora";

function privateHost(host: string): boolean {
  if (host === "localhost" || host === "[::1]") return true;
  if (isIP(host) !== 4) return false;
  const [first, second] = host.split(".").map(Number);
  return first === 127 || first === 10 || (first === 192 && second === 168) ||
    (first === 172 && second >= 16 && second <= 31);
}

function parseUrl(value: string): URL {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || !["http:", "https:"].includes(url.protocol)) {
    throw new Error("Invalid service URL");
  }
  return url;
}

export function webOrigin(): URL {
  const url = parseUrl(process.env.FIXORA_WEB_ORIGIN || developmentOrigin);
  if (url.pathname !== "/") throw new Error("FIXORA_WEB_ORIGIN must be an origin");
  return url;
}

function requireSecure(url: URL): void {
  if (url.protocol === "https:") return;
  if (process.env.FIXORA_WEB_ALLOW_INSECURE_HTTP !== "true" || !privateHost(url.hostname)) {
    throw new Error("HTTPS is required for authentication services");
  }
}

export function oidcSettings() {
  const origin = webOrigin();
  const issuer = parseUrl(process.env.FIXORA_OIDC_ISSUER || developmentIssuer);
  requireSecure(origin);
  requireSecure(issuer);

  const clientSecret = process.env.FIXORA_WEB_CLIENT_SECRET;
  if (!clientSecret) throw new Error("Missing confidential client configuration");

  const redirectUri = new URL("/api/auth/callback", origin);
  return {
    origin,
    issuer,
    clientSecret,
    redirectUri,
    insecureIssuer: issuer.protocol !== "https:",
    clientId: "fixora-web",
  };
}

export function apiBase(): URL {
  const url = parseUrl(process.env.FIXORA_API_BASE_URL || process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1:8000");
  if (url.pathname !== "/") throw new Error("Backend API URL must be an origin");
  requireSecure(url);
  return url;
}

export function sessionCookieName(): string {
  return webOrigin().protocol === "https:" ? "__Host-fixora-session" : "fixora-session";
}

export function transactionCookieName(): string {
  return webOrigin().protocol === "https:" ? "__Host-fixora-oauth" : "fixora-oauth";
}

export function cookieOptions(maxAge: number) {
  return {
    path: "/",
    httpOnly: true,
    secure: webOrigin().protocol === "https:",
    sameSite: "lax" as const,
    maxAge,
  };
}
