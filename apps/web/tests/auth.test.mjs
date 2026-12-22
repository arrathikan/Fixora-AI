import assert from "node:assert/strict";
import { test } from "node:test";

import { canShowNavigationItem, exactOrigin, safeReturnPath } from "../src/lib/auth/policy.ts";
import { envelopeProfile, parseProfileForm } from "../src/lib/auth/profile.ts";
import { requestProfile } from "../src/lib/auth/backend-client.ts";
import { apiBase } from "../src/lib/auth/config.ts";
import { SESSION_IDLE_AGE, SessionStore, TRANSACTION_MAX_AGE } from "../src/lib/auth/session-store.ts";
import { visibleNavigation } from "../src/lib/navigation.ts";
import nextConfig from "../next.config.ts";

const now = 1_000_000;
const sampleTokens = {
  accessToken: "example-access",
  refreshToken: "example-refresh",
  accessExpiresAt: now + 60_000,
  issuer: "https://identity.example.test/realms/fixora",
  subject: "identity-123",
};

test("return paths and same-origin checks reject external redirects and cross-site form submissions", () => {
  assert.equal(safeReturnPath("/profile"), "/profile");
  for (const path of ["https://bad.example/", "//bad.example", "/\\bad.example", "/%5c%5cbad.example", "/api/auth/logout", "/profile\n"]) {
    assert.equal(safeReturnPath(path), "/dashboard");
  }
  assert(exactOrigin("https://fixora.example", "https://fixora.example"));
  assert(!exactOrigin(null, "https://fixora.example"));
  assert(!exactOrigin("https://other.example", "https://fixora.example"));
});

test("referrer policy preserves form origins and protects the OAuth callback", async () => {
  const headers = await nextConfig.headers();
  const generalPolicy = headers.find((route) => route.source === "/:path*")?.headers
    .find((header) => header.key === "Referrer-Policy")?.value;
  const callbackPolicy = headers.find((route) => route.source === "/api/auth/callback")?.headers
    .find((header) => header.key === "Referrer-Policy")?.value;
  assert.equal(generalPolicy, "same-origin");
  assert.equal(callbackPolicy, "no-referrer");
});

test("guest navigation hides workspace and administrator links; privileged link requires admin", () => {
  assert(!canShowNavigationItem({ href: "/dashboard" }, false, []));
  const routes = (signedIn, roleNames) => visibleNavigation(signedIn, roleNames)
    .flatMap((section) => section.items.map((item) => item.href));

  assert.deepEqual(routes(false, []), ["/", "/login", "/about"]);
  assert(routes(true, ["user"]).includes("/profile"));
  assert(!routes(true, ["user"]).includes("/admin"));
  assert(!routes(true, ["supplier", "technician"]).includes("/admin"));
  assert(routes(true, ["admin"]).includes("/admin"));
});

test("authorization transactions are opaque, time-bound, and single use", () => {
  let time = now;
  const store = new SessionStore(() => time);
  const authorization = { state: "random-state", nonce: "random-nonce", verifier: "random-verifier", returnTo: "/profile" };
  const id = store.begin(authorization);
  assert.notEqual(id, authorization.state);
  assert.equal(store.consume(id)?.state, authorization.state);
  assert.equal(store.consume(id), null);
  const nextId = store.begin(authorization);
  time += TRANSACTION_MAX_AGE * 1000;
  assert.equal(store.consume(nextId), null);
});

test("session expiration, CSRF validation, and logout invalidate opaque sessions", async () => {
  let time = now;
  const store = new SessionStore(() => time);
  const id = store.create(sampleTokens);
  assert(id !== sampleTokens.accessToken && id !== sampleTokens.refreshToken);
  const csrf = store.csrf(id);
  assert(csrf && csrf !== id);
  assert(store.validCsrf(id, csrf));
  assert(!store.validCsrf(id, "other"));
  assert.equal((await store.resolve(id, async () => { throw new Error("should not refresh"); }))?.subject, sampleTokens.subject);
  time += SESSION_IDLE_AGE * 1000;
  assert.equal(store.peek(id), null);
  assert(!store.validCsrf(id, csrf));
  const nextId = store.create({ ...sampleTokens, accessExpiresAt: time + 60_000 });
  assert(store.destroy(nextId));
  assert.equal(store.peek(nextId), null);
});

test("refresh is single flight, rotates refresh token, and cannot recreate a logged-out session", async () => {
  let time = now;
  const store = new SessionStore(() => time);
  const id = store.create(sampleTokens);
  time += 48_000;
  let calls = 0;
  const refreshedTokens = { ...sampleTokens, accessToken: "new", refreshToken: "rotated", accessExpiresAt: time + 60_000 };
  const refresh = async () => { calls += 1; return refreshedTokens; };
  const results = await Promise.all([store.resolve(id, refresh), store.resolve(id, refresh)]);
  assert.equal(calls, 1);
  assert(results.every((result) => result?.refreshToken === "rotated"));

  time += 48_000;
  let release;
  const ongoing = store.resolve(id, () => new Promise((resolve) => { release = resolve; }));
  store.destroy(id);
  release({ ...refreshedTokens, accessExpiresAt: time + 60_000 });
  assert.equal(await ongoing, null);
  assert.equal(store.peek(id), null);
});

test("refresh failure clears the session and a rejected access token triggers one rotation", async () => {
  const store = new SessionStore(() => now);
  const id = store.create(sampleTokens);
  const refreshed = { ...sampleTokens, accessToken: "updated" };
  let count = 0;
  const refresh = async () => { count += 1; return refreshed; };
  const first = await store.resolve(id, refresh, sampleTokens.accessToken);
  const second = await store.resolve(id, refresh, sampleTokens.accessToken);
  assert.equal(count, 1);
  assert.equal(first?.accessToken, refreshed.accessToken);
  assert.equal(second?.accessToken, refreshed.accessToken);
  assert.equal(await store.resolve(id, async () => { throw new Error("refresh rejected"); }, refreshed.accessToken), null);
  assert.equal(store.peek(id), null);
});

const profile = {
  id: "user-1", identity_issuer: sampleTokens.issuer, identity_subject: sampleTokens.subject,
  email: "example@example.test", display_name: "Example", preferred_language: "en",
  account_status: "active", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
  roles: ["user"],
};

function setEnv(t, name, value) {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

test("backend transport permits HTTP only for explicitly enabled private development hosts", (t) => {
  setEnv(t, "FIXORA_WEB_ALLOW_INSECURE_HTTP", undefined);
  setEnv(t, "FIXORA_API_BASE_URL", "http://127.0.0.1:8000");
  assert.throws(() => apiBase(), /HTTPS is required/);
  process.env.FIXORA_WEB_ALLOW_INSECURE_HTTP = "true";
  assert.equal(apiBase().origin, "http://127.0.0.1:8000");
  process.env.FIXORA_API_BASE_URL = "http://api.example.test";
  assert.throws(() => apiBase(), /HTTPS is required/);
  process.env.FIXORA_API_BASE_URL = "https://api.example.test";
  assert.equal(apiBase().origin, "https://api.example.test");
});

test("backend sends server-side bearer access token, checks identity, and treats rejected tokens as unauthorized", async (t) => {
  setEnv(t, "FIXORA_API_BASE_URL", "https://api.example.test");
  const valid = await requestProfile(sampleTokens, {
    fetcher: async (url, init) => {
      assert.equal(new URL(url).pathname, "/api/v1/users/me");
      assert.equal(init.method, "GET");
      assert.equal(init.headers.Authorization, "Bearer example-access");
      assert.equal(init.redirect, "error");
      assert.equal(init.cache, "no-store");
      return Response.json({ data: profile, error: null });
    },
  });
  assert.equal(valid.kind, "ok");
  const mismatch = await requestProfile(sampleTokens, {
    fetcher: async () => Response.json({ data: { ...profile, identity_subject: "someone-else" }, error: null }),
  });
  assert.equal(mismatch.kind, "unavailable");
  const unauthorized = await requestProfile(sampleTokens, {
    fetcher: async () => new Response("", { status: 401 }),
  });
  assert.equal(unauthorized.kind, "unauthorized");
  const limited = await requestProfile(sampleTokens, {
    fetcher: async () => new Response("", { status: 429 }),
  });
  assert.equal(limited.kind, "rate-limited");
  assert.equal(envelopeProfile({ data: { ...profile, preferred_language: "unknown" }, error: null }), null);
});

test("profile form allows only the user-editable fields and supported languages", () => {
  const form = new FormData();
  form.set("csrf", "sample-csrf");
  form.set("display_name", " Updated ");
  form.set("preferred_language", "ta");
  assert.deepEqual(parseProfileForm(form), { display_name: "Updated", preferred_language: "ta" });
  form.set("roles", "admin");
  assert.equal(parseProfileForm(form), null);
  form.delete("roles");
  form.set("preferred_language", "fr");
  assert.equal(parseProfileForm(form), null);
});
