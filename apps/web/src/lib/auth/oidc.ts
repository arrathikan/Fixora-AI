import * as oidc from "openid-client";
import { oidcSettings } from "./config.ts";
import type { AuthTransaction, SessionTokens } from "./session-store.ts";

let cachedConfiguration: Promise<oidc.Configuration> | undefined;

export function configuration(): Promise<oidc.Configuration> {
  if (!cachedConfiguration) {
    const settings = oidcSettings();
    cachedConfiguration = oidc.discovery(
      settings.issuer,
      settings.clientId,
      { client_secret: settings.clientSecret, id_token_signed_response_alg: "RS256" },
      oidc.ClientSecretPost(settings.clientSecret),
      {
        execute: [
          ...(settings.insecureIssuer ? [oidc.allowInsecureRequests] : []),
          oidc.enableNonRepudiationChecks,
        ],
        timeout: 5,
      },
    ).then((config) => {
      config.timeout = 5;
      return config;
    }).catch((error: unknown) => {
      cachedConfiguration = undefined;
      throw error;
    });
  }
  return cachedConfiguration;
}

export type LoginIntent = "login" | "register" | "reset";

export async function startAuthorization(intent: LoginIntent, returnTo: string) {
  const settings = oidcSettings();
  const config = await configuration();
  const transaction: AuthTransaction = {
    state: oidc.randomState(),
    nonce: oidc.randomNonce(),
    verifier: oidc.randomPKCECodeVerifier(),
    returnTo,
  };
  const parameters: Record<string, string> = {
    redirect_uri: settings.redirectUri.href,
    scope: "openid profile email",
    code_challenge: await oidc.calculatePKCECodeChallenge(transaction.verifier),
    code_challenge_method: "S256",
    state: transaction.state,
    nonce: transaction.nonce,
  };
  if (intent === "register") parameters.prompt = "create";

  const url = oidc.buildAuthorizationUrl(config, parameters);
  // Keycloak's supported reset-credentials endpoint accepts the same OIDC request.
  if (intent === "reset") {
    if (!url.pathname.endsWith("/auth")) throw new Error("Unexpected authorization endpoint");
    url.pathname = url.pathname.replace(/\/auth$/, "/forgot-credentials");
  }
  return { url, transaction };
}

export async function finishAuthorization(query: URLSearchParams, transaction: AuthTransaction): Promise<SessionTokens> {
  const settings = oidcSettings();
  const url = new URL(settings.redirectUri);
  url.search = query.toString();
  const tokens = await oidc.authorizationCodeGrant(await configuration(), url, {
    pkceCodeVerifier: transaction.verifier,
    expectedState: transaction.state,
    expectedNonce: transaction.nonce,
    idTokenExpected: true,
  });
  const claims = tokens.claims();
  const expiresIn = tokens.expiresIn();
  if (!claims?.sub || !expiresIn || expiresIn <= 0 || tokens.token_type.toLowerCase() !== "bearer") {
    throw new Error("Incomplete login response");
  }
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? null,
    accessExpiresAt: Date.now() + expiresIn * 1000,
    issuer: claims.iss,
    subject: claims.sub,
  };
}

export async function refreshAccess(tokens: SessionTokens): Promise<SessionTokens> {
  if (!tokens.refreshToken) throw new Error("Refresh unavailable");
  const response = await oidc.refreshTokenGrant(await configuration(), tokens.refreshToken);
  const claims = response.claims();
  const expiresIn = response.expiresIn();
  if (!expiresIn || expiresIn <= 0 || response.token_type.toLowerCase() !== "bearer" ||
    (claims && (claims.iss !== tokens.issuer || claims.sub !== tokens.subject))) {
    throw new Error("Invalid refresh response");
  }
  return {
    ...tokens,
    accessToken: response.access_token,
    refreshToken: response.refresh_token ?? tokens.refreshToken,
    accessExpiresAt: Date.now() + expiresIn * 1000,
  };
}

export async function providerLogout(tokens: SessionTokens | null): Promise<URL> {
  const settings = oidcSettings();
  const config = await configuration();
  if (tokens?.refreshToken) {
    try {
      await oidc.tokenRevocation(config, tokens.refreshToken, { token_type_hint: "refresh_token" });
    } catch {
      // Local logout has already completed. Attempt the provider logout separately.
    }
  }
  return oidc.buildEndSessionUrl(config, { post_logout_redirect_uri: new URL("/", settings.origin).href });
}
