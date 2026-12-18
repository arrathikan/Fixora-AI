import { toByteArray } from "base64-js";

export const clientId = "fixora-mobile";
export const callbackUri = "fixora-ai://auth/callback";
export const logoutUri = "fixora-ai://auth/logout";

export const roles = ["user", "technician", "supplier", "admin"] as const;
export const languages = ["en", "ta", "si"] as const;
export type Role = (typeof roles)[number];
export type Language = (typeof languages)[number];

export type UserProfile = {
  id: string;
  identity_issuer: string;
  identity_subject: string;
  email: string;
  display_name: string;
  preferred_language: Language;
  account_status: "active" | "disabled";
  created_at: string;
  updated_at: string;
  roles: Role[];
};
export type ProfilePatch = Pick<UserProfile, "display_name" | "preferred_language">;
export type AuthIntent = "login" | "register" | "forgot";

export class AuthError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

export type AuthConfiguration = {
  issuer: string;
  apiBaseUrl: string;
};

function isPrivateHost(host: string) {
  const hostname = host.toLowerCase();
  return (
    hostname === "localhost" ||
    hostname === "[::1]" ||
    hostname.endsWith(".local") ||
    /^127\.\d+\.\d+\.\d+$/.test(hostname) ||
    /^10\.\d+\.\d+\.\d+$/.test(hostname) ||
    /^192\.168\.\d+\.\d+$/.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(hostname)
  );
}

export function readConfiguration(
  issuerValue: string | undefined,
  apiValue: string | undefined,
  development: boolean,
): AuthConfiguration {
  function parseUrl(value: string | undefined, expectedPath: string) {
    let url: URL;
    try {
      url = new URL(value ?? "");
    } catch {
      throw new AuthError("Set valid sign-in and API addresses for this app.");
    }

    if (
      !url.hostname || !value || !/^https?:\/\/[^/?#@\s]+(?:\/[^?#\s]*)?$/.test(value) ||
      url.username || url.password || url.search || url.hash ||
      (url.pathname !== expectedPath && url.pathname !== expectedPath + "/") ||
      (url.protocol !== "https:" &&
        !(development && url.protocol === "http:" && isPrivateHost(url.hostname)))
    ) {
      throw new AuthError("Check the sign-in and API addresses. HTTPS is required in production.");
    }
    return url.origin + expectedPath;
  }

  return {
    issuer: parseUrl(issuerValue, "/realms/fixora"),
    apiBaseUrl: parseUrl(apiValue, ""),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isLanguage(value: unknown): value is Language {
  return languages.some((language) => language === value);
}

function isRole(value: unknown): value is Role {
  return roles.some((role) => role === value);
}

export function parseProfile(value: unknown): UserProfile {
  if (
    !isRecord(value) || value.error !== null || !isRecord(value.data)
  ) {
    throw new AuthError("The backend returned an invalid profile.");
  }
  const data = value.data;
  if (
    !nonempty(data.id) || !nonempty(data.identity_issuer) || !nonempty(data.identity_subject) ||
    !nonempty(data.email) || !nonempty(data.display_name) ||
    !isLanguage(data.preferred_language) ||
    (data.account_status !== "active" && data.account_status !== "disabled") ||
    !nonempty(data.created_at) || !nonempty(data.updated_at) ||
    !Array.isArray(data.roles) || !data.roles.every(isRole)
  ) {
    throw new AuthError("The backend returned an invalid profile.");
  }
  if (data.account_status !== "active") {
    throw new AuthError("This account is unavailable. Contact support or sign in again.", 403);
  }
  return {
    id: data.id,
    identity_issuer: data.identity_issuer,
    identity_subject: data.identity_subject,
    email: data.email,
    display_name: data.display_name,
    preferred_language: data.preferred_language,
    account_status: data.account_status,
    created_at: data.created_at,
    updated_at: data.updated_at,
    roles: data.roles,
  };
}

export type TokenResponse = {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  expiresIn?: number;
  tokenType?: string;
};

export type StoredCredential = {
  issuer: string;
  subject: string;
  nonce: string;
  refreshToken: string;
};

export type Session = {
  credential: StoredCredential;
  accessToken: string;
  expiresAt: number;
  idToken?: string;
};

function decodeJwtPart(encoded: string): unknown {
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) {
    throw new AuthError("Invalid identity response.");
  }
  const bytes = toByteArray(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "="));
  const encodedUtf8 = Array.from(bytes, (byte) => "%" + byte.toString(16).padStart(2, "0")).join("");
  return JSON.parse(decodeURIComponent(encodedUtf8));
}

/**
 * OIDC Core 3.1.3.7 permits TLS server validation in place of ID-token signature
 * validation when the token is returned directly by the token endpoint.
 * The backend independently validates access-token signatures and roles.
 */
export function validateIdentity(
  token: string,
  issuer: string,
  nonce: string,
  expectedSubject?: string,
  now = Date.now(),
): string {
  try {
    const [headerPart, payloadPart, signaturePart, ...extra] = token.split(".");
    if (extra.length || !signaturePart || token.length > 30000) throw new Error();
    const header = decodeJwtPart(headerPart);
    const claims = decodeJwtPart(payloadPart);
    if (!isRecord(header) || header.alg !== "RS256" || !isRecord(claims)) throw new Error();
    const audience = typeof claims.aud === "string" ? [claims.aud] : claims.aud;
    const seconds = Math.floor(now / 1000);
    if (
      claims.iss !== issuer || !nonempty(claims.sub) ||
      (expectedSubject !== undefined && claims.sub !== expectedSubject) ||
      !Array.isArray(audience) || !audience.every(nonempty) || !audience.includes(clientId) ||
      ((audience.length > 1 || claims.azp !== undefined) && claims.azp !== clientId) ||
      typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || claims.exp <= seconds ||
      typeof claims.iat !== "number" || !Number.isFinite(claims.iat) || claims.iat > seconds + 60 ||
      (claims.nbf !== undefined && (typeof claims.nbf !== "number" ||
        !Number.isFinite(claims.nbf) || claims.nbf > seconds + 60)) ||
      ((expectedSubject === undefined || claims.nonce !== undefined) && claims.nonce !== nonce)
    ) {
      throw new Error();
    }
    return claims.sub;
  } catch {
    throw new AuthError("The identity response could not be validated. Please sign in again.");
  }
}

export function establishSession(
  tokens: TokenResponse,
  issuer: string,
  nonce: string,
  previous?: StoredCredential,
  now = Date.now(),
): Session {
  const refreshToken = tokens.refreshToken ?? previous?.refreshToken;
  if (
    !nonempty(tokens.accessToken) || !nonempty(refreshToken) ||
    typeof tokens.expiresIn !== "number" || !Number.isFinite(tokens.expiresIn) ||
    tokens.expiresIn <= 0 || tokens.tokenType?.toLowerCase() !== "bearer"
  ) {
    throw new AuthError("The session response was incomplete. Please sign in again.");
  }

  if (!tokens.idToken && !previous) {
    throw new AuthError("The identity response was missing. Please sign in again.");
  }
  const subject = tokens.idToken
    ? validateIdentity(tokens.idToken, issuer, nonce, previous?.subject, now)
    : previous!.subject;
  return {
    credential: { issuer, subject, nonce, refreshToken },
    accessToken: tokens.accessToken,
    expiresAt: now + tokens.expiresIn * 1000,
    idToken: tokens.idToken,
  };
}

export function assertProfileIdentity(profile: UserProfile, credential: StoredCredential) {
  if (profile.identity_issuer !== credential.issuer || profile.identity_subject !== credential.subject) {
    throw new AuthError("The identity and profile did not match. Please sign in again.", 403);
  }
}

export function parseStoredCredential(raw: string | null): StoredCredential | null {
  if (!raw) return null;
  try {
    const record: unknown = JSON.parse(raw);
    if (
      isRecord(record) && nonempty(record.issuer) && nonempty(record.subject) &&
      nonempty(record.nonce) && nonempty(record.refreshToken)
    ) {
      return { issuer: record.issuer, subject: record.subject, nonce: record.nonce, refreshToken: record.refreshToken };
    }
  } catch {
    // Corrupted credentials must never be used.
  }
  return null;
}
