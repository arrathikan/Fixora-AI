import {
  assertProfileIdentity, AuthError, establishSession,
  type AuthIntent, type ProfilePatch, type Session, type StoredCredential, type TokenResponse,
  type UserProfile,
} from "./auth-contracts.ts";
import type { CredentialStore } from "./auth-storage.ts";
import type { PassportRequest } from "./passport-api.ts";
import type { LiveRequest } from "./live-api.ts";

type SessionSnapshot =
  | { phase: "loading" | "signed-out"; busy: "login" | "logout" | null; message: string | null }
  | { phase: "authenticated"; busy: null; message: null; profile: UserProfile; expiresAt: number };

export type AuthTransport = {
  signIn(intent: AuthIntent): Promise<{ nonce: string; tokens: TokenResponse } | null>;
  refresh(refreshToken: string): Promise<TokenResponse>;
  profile(accessToken: string): Promise<UserProfile>;
  updateProfile(accessToken: string, patch: ProfilePatch): Promise<UserProfile>;
  endSession(session: Session): Promise<void>;
  passportRequest?(accessToken: string, path: string, options?: PassportRequest): Promise<unknown>;
  liveRequest?(accessToken: string, path: string, options?: LiveRequest): Promise<unknown>;
};

const freshnessBuffer = 30_000;

export function canAccessWorkspace(state: SessionSnapshot, now = Date.now()) {
  return state.phase === "authenticated" && state.expiresAt > now;
}

function safeError(error: unknown, fallback: string) {
  return error instanceof AuthError ? error.message : fallback;
}

function sessionWasRejected(error: unknown) {
  return error instanceof AuthError && (error.status === 401 || error.status === 403);
}

/**
 * Serializes credential writes and discards the results of stale operations.
 * The generation counter prevents a late refresh from undoing logout.
 */
export class MobileSession {
  private readonly issuer: string;
  private readonly store: CredentialStore;
  private readonly transport: AuthTransport;
  private snapshot: SessionSnapshot = { phase: "loading", busy: null, message: null };
  private listeners = new Set<() => void>();
  private session: Session | null = null;
  private generation = 0;
  private restored = false;
  private operation: Promise<void> | null = null;
  private refreshFlight: Promise<Session> | null = null;
  private storeQueue: Promise<void> = Promise.resolve();

  constructor(issuer: string, store: CredentialStore, transport: AuthTransport) {
    this.issuer = issuer;
    this.store = store;
    this.transport = transport;
  }

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(snapshot: SessionSnapshot) {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }

  private assertCurrent(generation: number) {
    if (this.generation !== generation) throw new AuthError("The session ended. Sign in again.");
  }

  private writeStore(write: () => Promise<void>): Promise<void> {
    const task = this.storeQueue.then(write);
    this.storeQueue = task.catch(() => {});
    return task;
  }

  private async clear(generation: number, message: string | null, busy: "logout" | null = null) {
    if (this.generation !== generation) return false;

    const clearingGeneration = ++this.generation;
    this.session = null;
    this.refreshFlight = null;
    this.publish({ phase: "signed-out", busy, message });

    try {
      await this.writeStore(() => this.store.clear());
    } catch {
      if (this.generation === clearingGeneration) {
        this.publish({
          phase: "signed-out",
          busy,
          message: "Secure storage could not be cleared. Sign out again before closing the app.",
        });
      }
    }
    return true;
  }

  private async activate(session: Session, generation: number) {
    this.assertCurrent(generation);
    // Persist rotation before contacting the backend; the previous refresh token
    // may already be invalid. A failed or rejected profile clears the credential.
    await this.writeStore(async () => {
      this.assertCurrent(generation);
      await this.store.save(session.credential);
    });
    this.assertCurrent(generation);
    const profile = await this.transport.profile(session.accessToken);
    assertProfileIdentity(profile, session.credential);
    this.assertCurrent(generation);
    this.session = session;
    this.publish({ phase: "authenticated", busy: null, message: null, profile, expiresAt: session.expiresAt });
  }

  restore() {
    if (this.restored) return this.operation ?? Promise.resolve();
    this.restored = true;
    const generation = this.generation;
    this.operation = this.restoreSession(generation).finally(() => { this.operation = null; });
    return this.operation;
  }

  private async restoreSession(generation: number) {
    try {
      const credential = await this.store.load();
      this.assertCurrent(generation);
      if (!credential) {
        this.publish({ phase: "signed-out", busy: null, message: null });
        return;
      }
      if (credential.issuer !== this.issuer) {
        throw new AuthError("The saved session belongs to a different sign-in server. Please sign in again.");
      }
      await this.refreshCredential(credential, generation);
    } catch (error) {
      await this.clear(generation, safeError(error, "Your session could not be restored. Please sign in again."));
    }
  }

  signIn(intent: AuthIntent) {
    if (this.operation || this.snapshot.busy || this.snapshot.phase !== "signed-out") {
      return Promise.resolve();
    }

    const generation = ++this.generation;
    this.publish({ phase: "signed-out", busy: "login", message: null });
    this.operation = this.startSignIn(intent, generation).finally(() => { this.operation = null; });
    return this.operation;
  }

  private async startSignIn(intent: AuthIntent, generation: number) {
    try {
      const result = await this.transport.signIn(intent);
      this.assertCurrent(generation);
      if (!result) {
        this.publish({ phase: "signed-out", busy: null, message: null });
        return;
      }
      await this.activate(establishSession(result.tokens, this.issuer, result.nonce), generation);
    } catch (error) {
      await this.clear(generation, safeError(error, "Sign-in could not be completed. Please try again."));
    }
  }

  private async refreshCredential(credential: StoredCredential, generation: number) {
    const tokens = await this.transport.refresh(credential.refreshToken);
    this.assertCurrent(generation);
    const next = establishSession(tokens, this.issuer, credential.nonce, credential);
    // A refreshed response may omit the ID token. Retain the prior in-memory
    // token only as an end-session hint; its claims never authorize a request.
    next.idToken ??= this.session?.idToken;
    await this.activate(next, generation);
    this.assertCurrent(generation);
    return next;
  }

  private async freshSession(force = false): Promise<Session> {
    // Refresh may still be in progress when the device resumes after expiration.
    // Hide protected screens until we have renewed the session and its profile.
    if (this.snapshot.phase === "authenticated" && !canAccessWorkspace(this.snapshot)) {
      this.publish({ phase: "loading", busy: null, message: null });
    }
    if (this.refreshFlight) return this.refreshFlight;
    const current = this.session;
    if (!current) throw new AuthError("Sign in first.", 401);
    if (!force && current.expiresAt - Date.now() > freshnessBuffer) return current;

    const generation = this.generation;
    const promise = this.refreshCredential(current.credential, generation)
      .catch(async (error: unknown) => {
        await this.clear(generation, safeError(error, "Your session expired. Please sign in again."));
        throw new AuthError("Your session expired. Please sign in again.", 401);
      })
      .finally(() => {
        if (this.refreshFlight === promise) this.refreshFlight = null;
      });
    this.refreshFlight = promise;
    return promise;
  }

  async keepFresh() {
    if (!this.session) return;
    try {
      await this.freshSession();
    } catch {
      // The refresh path has already cleared the unusable session.
    }
  }

  private async authorizedRequest(request: (accessToken: string) => Promise<unknown>) {
    const generation = this.generation;
    let session = await this.freshSession();
    this.assertCurrent(generation);
    try {
      let result: unknown;
      try {
        result = await request(session.accessToken);
      } catch (error) {
        if (!(error instanceof AuthError) || error.status !== 401) throw error;
        session = await this.freshSession(true);
        this.assertCurrent(generation);
        result = await request(session.accessToken);
      }
      this.assertCurrent(generation);
      return result;
    } catch (error) {
      if (sessionWasRejected(error)) await this.clear(generation, safeError(error, "Access to this account was denied."));
      throw error;
    }
  }

  async requestPassport(path: string, options?: PassportRequest) {
    if (!this.transport.passportRequest) throw new AuthError("The device service is unavailable.");
    return this.authorizedRequest(token => this.transport.passportRequest!(token, path, options));
  }

  async requestLive(path: string, options?: LiveRequest) {
    if (!this.transport.liveRequest) throw new AuthError("The live service is unavailable.");
    return this.authorizedRequest(token => this.transport.liveRequest!(token, path, options));
  }

  async updateProfile(patch: ProfilePatch) {
    const generation = this.generation;
    let session = await this.freshSession();
    this.assertCurrent(generation);
    let profile: UserProfile;

    try {
      profile = await this.transport.updateProfile(session.accessToken, patch);
    } catch (error) {
      if (error instanceof AuthError && error.status === 401 && this.generation === generation) {
        session = await this.freshSession(true);
        this.assertCurrent(generation);
        try {
          profile = await this.transport.updateProfile(session.accessToken, patch);
        } catch (retryError) {
          if (sessionWasRejected(retryError)) {
            await this.clear(generation, safeError(retryError, "Access to this account was denied."));
          }
          throw retryError;
        }
      } else {
        if (sessionWasRejected(error)) {
          await this.clear(generation, safeError(error, "Access to this account was denied."));
        }
        throw error;
      }
    }

    this.assertCurrent(generation);
    try {
      assertProfileIdentity(profile, session.credential);
    } catch (error) {
      await this.clear(generation, safeError(error, "The authenticated profile did not match."));
      throw error;
    }
    this.publish({ phase: "authenticated", busy: null, message: null, profile, expiresAt: this.session!.expiresAt });
    return profile;
  }

  async signOut() {
    if (this.snapshot.busy === "logout") return;
    const current = this.session;
    await this.clear(this.generation, null, "logout");
    // Serialize remote browser activity with the local logout state. A late
    // refresh cannot reactivate this session or overwrite the removed credential.
    const generation = this.generation;
    let message = this.snapshot.message;
    if (current) {
      try {
        await this.transport.endSession(current);
      } catch {
        message ??= "Signed out locally. Browser sign-out could not be confirmed.";
      }
    }
    if (this.generation === generation) {
      this.publish({ phase: "signed-out", busy: null, message });
    }
  }
}
