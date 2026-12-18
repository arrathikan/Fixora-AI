import assert from "node:assert/strict";
import test from "node:test";
import { AuthError } from "../lib/auth-contracts.ts";
import { createCredentialStore, credentialKey } from "../lib/auth-storage.ts";
import { canAccessWorkspace, MobileSession } from "../lib/session.ts";

const issuer = "https://id.example.com/realms/fixora";
const nonce = "fixture-nonce";
const subject = "fixture-subject";
const profile = {
  id: "fixture-profile",
  identity_issuer: issuer,
  identity_subject: subject,
  email: "user@example.com",
  display_name: "Fixora User",
  preferred_language: "en",
  account_status: "active",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  roles: ["user"],
};
const savedCredential = { issuer, subject, nonce, refreshToken: "fixture-refresh" };

function tokens(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (part) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const idToken = [
    encode({ alg: "RS256" }),
    encode({ iss: issuer, aud: "fixora-mobile", sub: subject, nonce, iat: now, exp: now + 300 }),
    "fixture-signature",
  ].join(".");
  return {
    accessToken: "fixture-access",
    refreshToken: savedCredential.refreshToken,
    idToken,
    expiresIn: 300,
    tokenType: "Bearer",
    ...overrides,
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function harness({ credential = null, transport = {} } = {}) {
  const storage = new Map(credential ? [[credentialKey, JSON.stringify(credential)]] : []);
  const store = createCredentialStore({
    async getItemAsync(key) { return storage.get(key) ?? null; },
    async setItemAsync(key, value) { storage.set(key, value); },
    async deleteItemAsync(key) { storage.delete(key); },
  });
  const calls = { signIn: [], refresh: [], profile: [], update: [], endSession: [] };
  const session = new MobileSession(issuer, store, {
    async signIn(intent) {
      calls.signIn.push(intent);
      return { nonce, tokens: tokens() };
    },
    async refresh(refreshToken) {
      calls.refresh.push(refreshToken);
      return tokens({ refreshToken: "fixture-rotated", accessToken: "fixture-new-access" });
    },
    async profile(accessToken) {
      calls.profile.push(accessToken);
      return profile;
    },
    async updateProfile(accessToken, patch) {
      calls.update.push({ accessToken, patch });
      return { ...profile, ...patch };
    },
    async endSession(current) { calls.endSession.push(current.credential.refreshToken); },
    ...transport,
  });
  return { session, calls, store, storage };
}

test("workspace access follows restoration, hosted registration and logout", async () => {
  const { session, calls, storage } = harness();
  const states = [];
  const unsubscribe = session.subscribe(() => states.push(session.getSnapshot().phase));
  assert.equal(session.getSnapshot().phase, "loading");
  assert.equal(canAccessWorkspace(session.getSnapshot()), false);

  await session.restore();
  assert.equal(session.getSnapshot().phase, "signed-out");
  assert.equal(canAccessWorkspace(session.getSnapshot()), false);
  await session.signIn("register");
  const state = session.getSnapshot();
  assert.equal(state.phase, "authenticated");
  assert.deepEqual(state.profile, profile);
  assert.equal(canAccessWorkspace(state, state.expiresAt - 1), true);
  assert.equal(canAccessWorkspace(state, state.expiresAt), false);
  assert.deepEqual(calls.signIn, ["register"]);
  assert.deepEqual(calls.profile, ["fixture-access"]);
  assert.deepEqual([...storage], [[credentialKey, JSON.stringify(savedCredential)]]);

  await session.signOut();
  assert.deepEqual(calls.endSession, [savedCredential.refreshToken]);
  assert.equal(canAccessWorkspace(session.getSnapshot()), false);
  assert.equal(storage.size, 0);
  assert.deepEqual(states, ["signed-out", "signed-out", "authenticated", "signed-out", "signed-out"]);
  unsubscribe();
});

test("hosted password recovery cancellation leaves the app signed out", async () => {
  let intent;
  const { session, storage, calls } = harness({ transport: {
    async signIn(value) { intent = value; return null; },
  } });
  await session.restore();
  await session.signIn("forgot");
  assert.equal(intent, "forgot");
  assert.deepEqual(session.getSnapshot(), { phase: "signed-out", busy: null, message: null });
  assert.equal(storage.size, 0);
  assert.deepEqual(calls.profile, []);
});

test("restoration rotates the secure refresh credential and revalidates the backend profile", async () => {
  const { session, calls, store } = harness({ credential: savedCredential });
  await Promise.all([session.restore(), session.restore()]);
  assert.equal(canAccessWorkspace(session.getSnapshot()), true);
  assert.deepEqual(calls.refresh, [savedCredential.refreshToken]);
  assert.deepEqual(calls.profile, ["fixture-new-access"]);
  assert.deepEqual(await store.load(), { ...savedCredential, refreshToken: "fixture-rotated" });
});

test("a credential for a different issuer is removed without being sent to that server", async () => {
  const { session, calls, storage } = harness({ credential: { ...savedCredential, issuer: "https://other.example.com/realms/fixora" } });
  await session.restore();
  assert.equal(session.getSnapshot().phase, "signed-out");
  assert.deepEqual(calls.refresh, []);
  assert.equal(storage.size, 0);
});

test("restoration fails closed when the backend profile belongs to another identity", async () => {
  const { session, storage } = harness({ credential: savedCredential, transport: {
    async profile() { return { ...profile, identity_subject: "other-subject" }; },
  } });
  await session.restore();
  assert.equal(session.getSnapshot().phase, "signed-out");
  assert.equal(canAccessWorkspace(session.getSnapshot()), false);
  assert.equal(storage.size, 0);
});

test("expiration removes workspace access while a single refresh is in progress", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const pending = deferred();
  let refreshes = 0;
  const { session, store } = harness({ transport: {
    async refresh() { refreshes += 1; return pending.promise; },
  } });
  await session.restore();
  await session.signIn("login");
  now += 300_001;
  const first = session.keepFresh();
  const second = session.keepFresh();
  assert.equal(canAccessWorkspace(session.getSnapshot()), false);
  assert.equal(session.getSnapshot().phase, "loading");
  assert.equal(refreshes, 1);
  pending.resolve(tokens({ refreshToken: "fixture-rotated", idToken: undefined }));
  await Promise.all([first, second]);
  assert.equal(canAccessWorkspace(session.getSnapshot()), true);
  assert.equal((await store.load()).refreshToken, "fixture-rotated");
});

test("a refresh failure rejects restored or expired sessions and clears credentials", async (t) => {
  const transport = { async refresh() { throw new AuthError("Sign in again.", 401); } };
  const restoring = harness({ credential: savedCredential, transport });
  await restoring.session.restore();
  assert.equal(restoring.session.getSnapshot().phase, "signed-out");
  assert.equal(restoring.storage.size, 0);

  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const active = harness({ transport });
  await active.session.restore();
  await active.session.signIn("login");
  now += 300_001;
  await active.session.keepFresh();
  assert.equal(active.session.getSnapshot().phase, "signed-out");
  assert.equal(canAccessWorkspace(active.session.getSnapshot()), false);
  assert.equal(active.storage.size, 0);
});

test("profile updates use a renewed bearer token after an unauthorized response", async () => {
  const attempts = [];
  const { session, calls } = harness({ transport: {
    async updateProfile(accessToken, patch) {
      attempts.push(accessToken);
      if (attempts.length === 1) throw new AuthError("Expired", 401);
      return { ...profile, ...patch };
    },
  } });
  await session.restore();
  await session.signIn("login");
  const patch = { display_name: "Updated Name", preferred_language: "ta" };
  assert.deepEqual(await session.updateProfile(patch), { ...profile, ...patch });
  assert.deepEqual(attempts, ["fixture-access", "fixture-new-access"]);
  assert.deepEqual(calls.refresh, [savedCredential.refreshToken]);
  assert.deepEqual(session.getSnapshot().profile, { ...profile, ...patch });
});

test("an account denied by the backend loses access and its saved session", async () => {
  const { session, storage } = harness({ transport: {
    async updateProfile() { throw new AuthError("Access denied", 403); },
  } });
  await session.restore();
  await session.signIn("login");
  await assert.rejects(session.updateProfile({ display_name: "Name", preferred_language: "si" }), { status: 403 });
  assert.equal(session.getSnapshot().phase, "signed-out");
  assert.equal(canAccessWorkspace(session.getSnapshot()), false);
  assert.equal(storage.size, 0);
});

test("logout wins over an in-flight refresh and clears storage before remote logout", async () => {
  const refreshing = deferred();
  const ending = deferred();
  const endStarted = deferred();
  const { session, store } = harness({ transport: {
    async signIn() { return { nonce, tokens: tokens({ expiresIn: 10 }) }; },
    async refresh() { return refreshing.promise; },
    async endSession() { endStarted.resolve(); return ending.promise; },
  } });
  await session.restore();
  await session.signIn("login");
  const pending = session.keepFresh();
  const logout = session.signOut();
  assert.equal(canAccessWorkspace(session.getSnapshot()), false);
  await endStarted.promise;
  assert.equal(await store.load(), null);
  assert.equal(session.getSnapshot().busy, "logout");
  refreshing.resolve(tokens({ refreshToken: "fixture-rotated" }));
  await pending;
  ending.resolve();
  await logout;
  assert.deepEqual(session.getSnapshot(), { phase: "signed-out", busy: null, message: null });
  assert.equal(await store.load(), null);
});

test("remote logout failure leaves the app signed out with a useful status", async () => {
  const { session, storage } = harness({ transport: {
    async endSession() { throw new Error("Browser interrupted"); },
  } });
  await session.restore();
  await session.signIn("login");
  await session.signOut();
  assert.equal(session.getSnapshot().phase, "signed-out");
  assert.match(session.getSnapshot().message, /Signed out locally/);
  assert.equal(storage.size, 0);
});
