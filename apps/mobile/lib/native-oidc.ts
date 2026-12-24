import * as AuthSession from "expo-auth-session";
import * as Crypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import { fetch as nativeFetch } from "expo/fetch";
import { requestKnowledge } from "./knowledge-transport";
import {
  AuthError, callbackUri, clientId, logoutUri, parseProfile,
  type AuthConfiguration, type AuthIntent, type ProfilePatch, type Session,
} from "./auth-contracts";
import type { AuthTransport } from "./session";

const networkTimeout = 10_000;

async function networkRequest<T>(request: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new AuthError(message)), networkTimeout);
      }),
    ]);
  } catch {
    throw new AuthError(message);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url: string, options: RequestInit = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), networkTimeout);
  try {
    const response = await fetch(url, {
      ...options,
      cache: "no-store",
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) {
      const messages: Record<number, string> = {
        401: "Your session is no longer valid.",
        403: "This account is unavailable. Verify your email or contact support.",
        404: "The requested device or record could not be found.",
        409: "This request was already used. Check your saved records and retry.",
        422: "Check the fields and try again.",
        429: "Too many requests. Wait briefly and try again.",
        503: "The service is temporarily unavailable. Please try again.",
      };
      throw new AuthError(messages[response.status] ?? "The service could not complete your request.", response.status);
    }
    return response.status === 204 ? undefined : await response.json();
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new AuthError("The service could not be reached. Check your connection.");
  } finally {
    clearTimeout(timer);
  }
}

type Discovery = {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  endSessionEndpoint: string;
  revocationEndpoint: string;
  requireResponseIssuer: boolean;
};

function isCallback(url: string, expected: string) {
  return url.split(/[?#]/, 1)[0] === expected;
}

export function createAuthTransport(config: AuthConfiguration): AuthTransport {
  const protocolBase = config.issuer + "/protocol/openid-connect";
  let discoveryPromise: Promise<Discovery> | null = null;

  async function discover(): Promise<Discovery> {
    if (discoveryPromise) return discoveryPromise;
    discoveryPromise = (async () => {
      const metadata = await fetchJson(config.issuer + "/.well-known/openid-configuration");
      const discovery = {
        authorizationEndpoint: protocolBase + "/auth",
        tokenEndpoint: protocolBase + "/token",
        endSessionEndpoint: protocolBase + "/logout",
        revocationEndpoint: protocolBase + "/revoke",
        requireResponseIssuer: metadata.authorization_response_iss_parameter_supported === true,
      };
      if (
        metadata.issuer !== config.issuer ||
        metadata.authorization_endpoint !== discovery.authorizationEndpoint ||
        metadata.token_endpoint !== discovery.tokenEndpoint ||
        metadata.end_session_endpoint !== discovery.endSessionEndpoint ||
        metadata.revocation_endpoint !== discovery.revocationEndpoint ||
        !Array.isArray(metadata.code_challenge_methods_supported) ||
        !metadata.code_challenge_methods_supported.includes("S256")
      ) {
        throw new AuthError("The sign-in server configuration could not be verified.");
      }
      return discovery;
    })().catch((error: unknown) => {
      discoveryPromise = null;
      throw error instanceof AuthError ? error : new AuthError("The sign-in server could not be reached.");
    });
    return discoveryPromise;
  }

  async function profileRequest(accessToken: string, patch?: ProfilePatch) {
    return parseProfile(await fetchJson(config.apiBaseUrl + "/api/v1/users/me", {
      method: patch ? "PATCH" : "GET",
      headers: {
        Accept: "application/json",
        Authorization: "Bearer " + accessToken,
        ...(patch ? { "Content-Type": "application/json" } : {}),
      },
      ...(patch ? { body: JSON.stringify(patch) } : {}),
    }));
  }

  async function openSignIn(intent: AuthIntent) {
    const discovery = await discover();
    const nonce = Crypto.randomUUID();
    const state = Crypto.randomUUID();
    const request = new AuthSession.AuthRequest({
      clientId,
      responseType: AuthSession.ResponseType.Code,
      redirectUri: callbackUri,
      scopes: ["openid", "profile", "email"],
      usePKCE: true,
      codeChallengeMethod: AuthSession.CodeChallengeMethod.S256,
      state,
      extraParams: { nonce, ...(intent === "register" ? { prompt: "create" } : {}) },
      // Explicitly authenticate on login even if a previous browser SSO logout failed.
      ...(intent === "login" ? { prompt: AuthSession.Prompt.Login } : {}),
    });
    const authorizationEndpoint = intent === "forgot"
      ? protocolBase + "/forgot-credentials"
      : discovery.authorizationEndpoint;
    const result = await request.promptAsync({ authorizationEndpoint });
    if (result.type === "cancel" || result.type === "dismiss") return null;
    if (
      result.type !== "success" || !isCallback(result.url, callbackUri) ||
      result.params.state !== state || !result.params.code || !request.codeVerifier ||
      ((discovery.requireResponseIssuer || result.params.iss !== undefined) &&
        result.params.iss !== config.issuer)
    ) {
      throw new AuthError("The authorization response could not be validated. Please try again.");
    }

    const tokens = await networkRequest(AuthSession.exchangeCodeAsync({
      clientId,
      code: result.params.code,
      redirectUri: callbackUri,
      extraParams: { code_verifier: request.codeVerifier },
    }, discovery), "The sign-in server could not complete authentication.");
    return { nonce, tokens };
  }

  async function endSession(session: Session) {
    const discovery = await discover();
    // Refresh-token revocation is best effort. RP-initiated browser logout clears the
    // Keycloak SSO session, and local credentials have already been removed.
    try {
      await networkRequest(AuthSession.revokeAsync({
        clientId,
        token: session.credential.refreshToken,
        tokenTypeHint: AuthSession.TokenTypeHint.RefreshToken,
      }, discovery), "The remote session could not be revoked.");
    } catch {
      // Continue to RP-initiated logout.
    }

    const state = Crypto.randomUUID();
    const query = new URLSearchParams({
      client_id: clientId,
      post_logout_redirect_uri: logoutUri,
      state,
      ...(session.idToken ? { id_token_hint: session.idToken } : {}),
    });
    const result = await WebBrowser.openAuthSessionAsync(discovery.endSessionEndpoint + "?" + query.toString(), logoutUri);
    if (result.type !== "success" || !isCallback(result.url, logoutUri)) {
      throw new AuthError("Browser sign-out could not be confirmed.");
    }
    const returnedState = new URLSearchParams(result.url.split("?")[1]?.split("#")[0] ?? "").get("state");
    if (returnedState !== state) throw new AuthError("Browser sign-out could not be confirmed.");
  }

  return {
    signIn: openSignIn,
    async refresh(refreshToken) {
      const discovery = await discover();
      return networkRequest(AuthSession.refreshAsync({ clientId, refreshToken }, discovery),
        "Your session could not be refreshed. Please sign in again.");
    },
    profile(accessToken) { return profileRequest(accessToken); },
    updateProfile(accessToken, patch) { return profileRequest(accessToken, patch); },
    passportRequest(accessToken, path, options) {
      if (!/^\/api\/v1\/devices(?:$|[/?])/.test(path)) throw new AuthError("Invalid device service request.");
      return fetchJson(config.apiBaseUrl + path, {
        method: options?.method ?? "GET",
        headers: { Authorization: "Bearer " + accessToken, Accept: "application/json", ...(options?.body ? { "Content-Type": "application/json" } : {}) },
        ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
      });
    },
    liveRequest(accessToken, path, options) {
      if (path.startsWith("/api/v1/knowledge/")) {
        return requestKnowledge(nativeFetch, config.apiBaseUrl, accessToken, path, options);
      }
      if (!/^\/api\/v1\/live\/sessions(?:$|[/?])/.test(path)) throw new AuthError("Invalid live service request.");
      return fetchJson(config.apiBaseUrl + path, {
        method: options?.method ?? "GET",
        headers: { Authorization: "Bearer " + accessToken, Accept: "application/json", ...(options?.body ? { "Content-Type": "application/json" } : {}) },
        ...(options?.body ? { body: JSON.stringify(options.body) } : {}),
      });
    },
    endSession,
  };
}
