import assert from "node:assert/strict";
import test from "node:test";
import {
  assertProfileIdentity, establishSession, parseProfile, readConfiguration, validateIdentity,
} from "../lib/auth-contracts.ts";
import { createCredentialStore, credentialKey } from "../lib/auth-storage.ts";

const issuer = "https://id.example.com/realms/fixora";
const nonce = "fixture-nonce";
const subject = "fixture-subject";
const credential = { issuer, nonce, subject, refreshToken: "fixture-refresh" };
const now = 1_800_000_000_000;
const claims = { iss: issuer, nonce, sub: subject, aud: "fixora-mobile", iat: now / 1000, exp: now / 1000 + 300 };

function identityToken(overrides = {}, algorithm = "RS256") {
  const encode = (part) => Buffer.from(JSON.stringify(part)).toString("base64url");
  return [encode({ alg: algorithm }), encode({ ...claims, ...overrides }), "fixture-signature"].join(".");
}

test("only the secure refresh credential is persisted, then rotated and deleted", async () => {
  const calls = [];
  let raw = null;
  const store = createCredentialStore({
    async getItemAsync(key) { calls.push(["get", key]); return raw; },
    async setItemAsync(key, value) { calls.push(["set", key]); raw = value; },
    async deleteItemAsync(key) { calls.push(["delete", key]); raw = null; },
  });
  assert.equal(await store.load(), null);
  await store.save({ ...credential, accessToken: "fixture-access", idToken: "fixture-identity" });
  assert.deepEqual(JSON.parse(raw), credential);
  assert.deepEqual(await store.load(), credential);
  await store.save({ ...credential, refreshToken: "fixture-rotated" });
  assert.equal((await store.load()).refreshToken, "fixture-rotated");
  await store.clear();
  assert.equal(await store.load(), null);
  assert(calls.every(([, key]) => key === credentialKey));
  assert(calls.some(([operation]) => operation === "delete"));
});

test("corrupted secure storage is removed before restoration can use it", async () => {
  let raw = '{"refreshToken":"fixture-refresh"}';
  const store = createCredentialStore({
    async getItemAsync() { return raw; },
    async setItemAsync(_key, value) { raw = value; },
    async deleteItemAsync() { raw = null; },
  });
  assert.equal(await store.load(), null);
  assert.equal(raw, null);
});

test("logout replaces the saved credential if secure deletion temporarily fails", async () => {
  let raw = JSON.stringify(credential);
  let deletionUnavailable = true;
  const store = createCredentialStore({
    async getItemAsync() { return raw; },
    async setItemAsync(_key, value) { raw = value; },
    async deleteItemAsync() {
      if (deletionUnavailable) throw new Error("Storage unavailable");
      raw = null;
    },
  });
  await store.clear();
  assert.equal(raw, "null");
  deletionUnavailable = false;
  assert.equal(await store.load(), null);
  assert.equal(raw, null);
});

test("identity response validation binds issuer, nonce, audience, subject and expiry", () => {
  assert.equal(validateIdentity(identityToken(), issuer, nonce, undefined, now), subject);
  for (const alteredClaims of [
    { iss: "https://other.example.com/realms/fixora" },
    { nonce: "different" },
    { nonce: undefined },
    { aud: "fixora-web" },
    { aud: ["fixora-mobile", "another-client"] },
    { azp: "fixora-web" },
    { exp: now / 1000 },
    { iat: now / 1000 + 120 },
  ]) {
    assert.throws(() => validateIdentity(identityToken(alteredClaims), issuer, nonce, undefined, now));
  }
  assert.throws(() => validateIdentity(identityToken({}, "none"), issuer, nonce, undefined, now));
  assert.throws(() => validateIdentity(identityToken({ sub: "different" }), issuer, nonce, subject, now));
  assert.equal(validateIdentity(identityToken({ nonce: undefined }), issuer, nonce, subject, now), subject);
});

test("an initial token response requires an ID token, a valid bearer token and refresh credentials", () => {
  const tokens = { accessToken: "fixture-access", refreshToken: credential.refreshToken, idToken: identityToken(), expiresIn: 60, tokenType: "Bearer" };
  const session = establishSession(tokens, issuer, nonce, undefined, now);
  assert.deepEqual(session.credential, credential);
  assert.equal(session.expiresAt, now + 60_000);
  for (const invalid of [{ idToken: undefined }, { refreshToken: undefined }, { expiresIn: 0 }, { tokenType: "Basic" }]) {
    assert.throws(() => establishSession({ ...tokens, ...invalid }, issuer, nonce, undefined, now));
  }
  const refreshed = establishSession({ ...tokens, idToken: undefined, refreshToken: undefined }, issuer, nonce, credential, now);
  assert.deepEqual(refreshed.credential, credential);
});

test("physical device development configuration accepts local HTTP and production requires HTTPS", () => {
  assert.deepEqual(readConfiguration("http://192.168.1.20:8082/realms/fixora", "http://192.168.1.20:8000", true), {
    issuer: "http://192.168.1.20:8082/realms/fixora",
    apiBaseUrl: "http://192.168.1.20:8000",
  });
  assert.deepEqual(readConfiguration(issuer, "https://api.example.com/", false), { issuer, apiBaseUrl: "https://api.example.com" });
  assert.throws(() => readConfiguration("http://192.168.1.20:8082/realms/fixora", "http://192.168.1.20:8000", false));
  assert.throws(() => readConfiguration("http://id.example.com/realms/fixora", "http://api.example.com", true));
  assert.throws(() => readConfiguration(issuer + "?a=b", "https://api.example.com", false));
});

test("the backend profile must have recognized roles and an active account tied to the same identity", () => {
  const profile = {
    id: "fixture-profile", identity_issuer: issuer, identity_subject: subject,
    email: "user@example.com", display_name: "Fixora User", preferred_language: "en",
    account_status: "active", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", roles: ["user"],
  };
  assert.deepEqual(parseProfile({ data: profile, error: null }), profile);
  assert.doesNotThrow(() => assertProfileIdentity(profile, credential));
  assert.throws(() => assertProfileIdentity({ ...profile, identity_subject: "other-subject" }, credential), { status: 403 });
  assert.throws(() => parseProfile({ data: { ...profile, account_status: "disabled" }, error: null }), { status: 403 });
  assert.throws(() => parseProfile({ data: { ...profile, roles: ["other-role"] }, error: null }));
});
