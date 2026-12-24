import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chromium, webkit } from "playwright";
import { exerciseBrowserLive, exerciseNativeProtocol } from "./live.e2e.mjs";
import { exerciseBrowserAi } from "./live-ai.e2e.mjs";
import { exerciseKnowledge } from "./knowledge.e2e.mjs";

const web = process.env.FIXORA_WEB_ORIGIN;
const issuer = process.env.FIXORA_OIDC_ISSUER;
const api = process.env.FIXORA_API_BASE_URL;
const mail = process.env.FIXORA_MAIL_API_URL;
const email = `fixora-test-${randomBytes(8).toString("hex")}@example.test`;
const password = randomBytes(24).toString("hex");
const changedPassword = randomBytes(24).toString("hex");
const displayName = "Fixora Integration";
let stage = "start";
let page;
const browser = await chromium.launch({
  headless: true,
  channel: "chromium",
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  executablePath: process.env.FIXORA_PLAYWRIGHT_EXECUTABLE || undefined,
});

async function json(url, options) {
  const response = await fetch(url, options);
  assert.ok(response.ok, "Expected a successful JSON response");
  return response.json();
}

const discovery = await json(issuer + "/.well-known/openid-configuration");
assert.equal(discovery.issuer, issuer);

async function apiRequest(path, token, method = "GET", data) {
  return fetch(api + "/api/v1/" + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
}

async function waitForMail(subject) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const { messages = [] } = await json(mail + "/api/v1/messages");
    const match = messages.find(message =>
      subject.test(message.Subject) &&
      message.To.some(recipient => recipient.Address === email),
    );
    if (match) {
      const message = await json(mail + "/api/v1/message/" + match.ID);
      const html = message.HTML ?? "";
      const links = [...html.matchAll(/href=["']([^"']+)["']/gi)].map(match => match[1]);
      const link = links.find(value => value.includes("/login-actions/action-token"));
      assert.ok(link, "Expected a Keycloak action link");
      const action = new URL(link.replaceAll("&amp;", "&"));
      assert.equal(action.origin, new URL(issuer).origin);
      assert.ok(action.pathname.startsWith("/realms/fixora/"));
      return action;
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error("Timed out waiting for a local test email");
}

async function startWebFlow(page, button) {
  await page.goto(web + "/login");
  const routeResponse = page.waitForResponse(response =>
    new URL(response.url()).pathname === "/api/auth/login" && response.request().method() === "POST",
  );
  await page.locator("main").getByRole("button", { name: button, exact: true }).click();
  const response = await routeResponse;
  assert.equal(response.status(), 303, "Login initiation must redirect");
  const destination = new URL(response.headers().location, web);
  assert.equal(destination.origin, new URL(issuer).origin, "Login initiation must redirect to Keycloak");
  await page.waitForURL(url => url.origin === new URL(issuer).origin);
}

async function submitKeycloak(page) {
  await page.locator("main form input[type=submit], main form button[type=submit], #kc-content form input[type=submit], #kc-content form button[type=submit]").first().click();
}

async function loginForm(page, secret, accountEmail = email) {
  await page.locator("#username").fill(accountEmail);
  await page.locator("#password").fill(secret);
  await submitKeycloak(page);
}

async function continueAction(page) {
  const proceed = page.getByRole("link", { name: /click here to proceed|continue/i });
  if (await proceed.count() && await proceed.isVisible()) await proceed.click();
}

function webLocation(page, path) {
  return page.waitForURL(url => url.origin === web && url.pathname === path);
}

function tokenRequest(fields) {
  return fetch(discovery.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  });
}

function claims(token) {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
}

async function nativeGrant(page, secret, accountEmail = email) {
  const state = randomBytes(32).toString("base64url");
  const nonce = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const redirect = "fixora-ai://auth/callback";
  const authorization = new URL(discovery.authorization_endpoint);
  authorization.search = new URLSearchParams({
    client_id: "fixora-mobile",
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid profile email",
    state,
    nonce,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  await page.goto(authorization.href);
  const callback = page.waitForResponse(response =>
    response.status() >= 300 && response.status() < 400 &&
    response.headers()["location"]?.startsWith(redirect),
  );
  await loginForm(page, secret, accountEmail);
  const response = await callback;
  const returned = new URL(response.headers()["location"]);
  assert.equal(returned.searchParams.get("state"), state);
  assert.ok(returned.searchParams.has("code"));
  const tokenResponse = await tokenRequest({
    grant_type: "authorization_code",
    client_id: "fixora-mobile",
    redirect_uri: redirect,
    code_verifier: verifier,
    code: returned.searchParams.get("code"),
  });
  assert.equal(tokenResponse.status, 200);
  const tokens = await tokenResponse.json();
  assert.ok(tokens.access_token && tokens.refresh_token && tokens.id_token);
  assert.equal(claims(tokens.id_token).nonce, nonce);
  return tokens;
}

try {
  stage = "unauthenticated API and protected web routes";
  assert.equal((await apiRequest("users/me")).status, 401);
  let context = await browser.newContext();
  page = await context.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(web + "/dashboard");
  await webLocation(page, "/login");
  assert.equal((await page.request.post(web + "/api/auth/login", {
    headers: { Origin: "https://untrusted.example" },
    form: { intent: "login", returnTo: "/dashboard" }, maxRedirects: 0,
  })).status(), 403);

  stage = "hosted public registration";
  await startWebFlow(page, "Register");
  stage = "registration name and email fields";
  await page.locator("#firstName").fill("Fixora");
  await page.locator("#lastName").fill("Test");
  await page.locator("#email").fill(email);
  if (await page.locator("#username").count()) await page.locator("#username").fill(email);
  if (await page.locator("#password").count()) {
    await page.locator("#password").fill(password);
    await page.locator("#password-confirm").fill(password);
  }
  stage = "registration form submission";
  await submitKeycloak(page);

  stage = "verification email delivery";
  await page.goto((await waitForMail(/verify/i)).href);
  await continueAction(page);
  if (await page.locator("#password-new").count()) {
    await page.locator("#password-new").fill(password);
    await page.locator("#password-confirm").fill(password);
    await submitKeycloak(page);
  }
  console.log("Public registration and verification email reached the local Mailpit inbox.");

  stage = "verified identity can obtain API access through native PKCE";
  await context.close();
  context = await browser.newContext();
  page = await context.newPage();
  const initialNativeTokens = await nativeGrant(page, password);
  assert.equal(claims(initialNativeTokens.access_token).email_verified, true, "Keycloak must confirm email verification");
  const initialProfileResponse = await apiRequest("users/me", initialNativeTokens.access_token);
  if (initialProfileResponse.status !== 200) {
    const accessClaims = claims(initialNativeTokens.access_token);
    const header = JSON.parse(Buffer.from(initialNativeTokens.access_token.split(".")[0], "base64url").toString("utf8"));
    const audience = Array.isArray(accessClaims.aud) ? accessClaims.aud : [accessClaims.aud];
    const now = Math.floor(Date.now() / 1000);
    console.error("Access-token validation compatibility:", {
      expectedIssuer: accessClaims.iss === issuer, expectedAudience: audience.includes("fixora-api"),
      expectedClient: accessClaims.azp === "fixora-mobile", expectedType: accessClaims.typ === "Bearer",
      expectedAlgorithm: header.alg === "RS256", verifiedEmail: accessClaims.email_verified === true,
      validTimes: Number.isInteger(accessClaims.iat) && Number.isInteger(accessClaims.exp) && accessClaims.iat <= now && accessClaims.exp > now,
      hasSubject: typeof accessClaims.sub === "string" && accessClaims.sub.length > 0,
      hasUserRole: accessClaims.realm_access?.roles?.includes("user") === true,
    });
  }
  assert.equal(initialProfileResponse.status, 200, "A real Keycloak access token must provision the verified identity");
  assert.ok((await initialProfileResponse.json()).data.roles.includes("user"));
  console.log("Verified registration and the native PKCE access token passed FastAPI and PostgreSQL provisioning.");

  stage = "web login, profile and role-aware navigation";
  await context.close();
  context = await browser.newContext();
  page = await context.newPage();
  await page.goto(web + "/dashboard");
  await webLocation(page, "/login");
  await startWebFlow(page, "Sign in");
  await loginForm(page, password);
  await webLocation(page, "/dashboard");
  assert.equal(await page.getByRole("link", { name: "Administrator", exact: true }).count(), 0);
  await page.goto(web + "/profile");
  assert.equal((await page.request.post(web + "/api/profile", {
    headers: { Origin: web },
    form: { csrf: "invalid-csrf-token", display_name: "Unauthorized", preferred_language: "en" },
    maxRedirects: 0,
  })).status(), 403);
  await page.getByLabel("Display name").fill(displayName);
  const language = page.getByLabel("Preferred language");
  if (await language.evaluate(el => el.tagName) === "SELECT") await language.selectOption("ta");
  else await page.getByRole("radio", { name: /Tamil/i }).check();
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await page.getByRole("status").getByText("Profile saved.").waitFor();

  stage = "registered device and owner-reported passport in the web client";
  await page.goto(web + "/my-devices");
  const register = page.getByRole("form", { name: "Register device" });
  await register.getByLabel("Category").selectOption("monitor");
  await register.getByLabel("Manufacturer").fill("Synthetic Devices");
  await register.getByLabel("Model", { exact: true }).fill("Example Monitor");
  await register.getByLabel("Nickname (optional)").fill("Test desk monitor");
  await register.getByRole("button", { name: "Register device", exact: true }).click();
  await page.waitForURL(url => /^\/my-devices\/[0-9a-f-]{36}$/.test(url.pathname));
  const deviceId = new URL(page.url()).pathname.split("/").pop();
  const deviceApi = `devices/${deviceId}`;
  const createdDevice = (await (await apiRequest(deviceApi, initialNativeTokens.access_token)).json()).data;
  assert.equal(createdDevice.nickname, "Test desk monitor");
  assert.equal(createdDevice.model_match, "unreviewed");
  assert.equal(createdDevice.guidance_eligible, false);
  const edit = page.getByRole("form", { name: "Edit device" });
  await edit.getByLabel("Nickname (optional)").fill("Updated desk monitor");
  await edit.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("heading", { name: "Updated desk monitor", exact: true }).waitFor();
  const recordForm = page.getByRole("form", { name: "Add passport record" });
  await recordForm.getByLabel("Title").fill("Cleaned exterior");
  await recordForm.getByLabel("Notes (optional)").fill("Owner reported a routine cleaning.");
  await recordForm.getByRole("button", { name: "Add record" }).click();
  await page.getByRole("heading", { name: "Cleaned exterior" }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "Cleaned exterior" }).waitFor();
  assert.equal((await page.request.post(web + "/api/devices", {
    headers: { Origin: web }, form: { operation: "delete", device_id: deviceId, csrf: "invalid" }, maxRedirects: 0,
  })).status(), 403);
  const recordDraft = { kind: "observation", title: "Reported state", occurred_on: new Date().toISOString().slice(0, 10), client_request_id: randomUUID() };
  const recordReply = await apiRequest(deviceApi + "/passport/records", initialNativeTokens.access_token, "POST", recordDraft);
  assert.equal(recordReply.status, 201);
  const recordId = (await recordReply.json()).data.id;
  const recordRetry = await apiRequest(deviceApi + "/passport/records", initialNativeTokens.access_token, "POST", recordDraft);
  assert.equal((await recordRetry.json()).data.id, recordId);
  assert.equal((await apiRequest(deviceApi + "/passport/records", initialNativeTokens.access_token, "POST", { ...recordDraft, source: "verified" })).status, 422);
  console.log("Device registration, web editing, owner-reported history, persistence, CSRF and idempotency passed.");

  stage = "browser live camera and microphone transport with synthetic media";
  let liveTokens = initialNativeTokens;
  const getLiveToken = async () => {
    if (claims(liveTokens.access_token).exp > Math.floor(Date.now() / 1000) + 15) return liveTokens.access_token;
    const refresh = await tokenRequest({ grant_type: "refresh_token", client_id: "fixora-mobile", refresh_token: liveTokens.refresh_token });
    assert.equal(refresh.status, 200);
    liveTokens = await refresh.json();
    return liveTokens.access_token;
  };
  await exerciseBrowserLive({ page, web, deviceId, apiRequest, getToken: getLiveToken });

  stage = "knowledge administration and device-bound retrieval";
  const adminContext = await browser.newContext();
  const knowledgePage = await context.newPage();
  try {
    const adminPage = await adminContext.newPage();
    const adminEmail = `fixora-knowledge-${randomBytes(8).toString("hex")}@example.test`;
    const adminPassword = randomBytes(24).toString("hex");
    // Only the disposable realm gets this reviewer. Keep the owner's roles unmodified.
    execFileSync("docker", ["exec", "-i", process.env.FIXORA_KC_CONTAINER, "sh", "-eu", "-c", `
      read -r account
      read -r secret
      kc=/opt/keycloak/bin/kcadm.sh
      "$kc" config credentials --server http://127.0.0.1:8080 --realm master --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD"
      "$kc" create users -r fixora -s username="$account" -s email="$account" -s firstName=Knowledge -s lastName=Reviewer -s enabled=true -s emailVerified=true
      "$kc" set-password -r fixora --username "$account" --new-password "$secret"
      "$kc" add-roles -r fixora --uusername "$account" --rolename admin
    `], { input: `${adminEmail}\n${adminPassword}\n`, stdio: ["pipe", "ignore", "ignore"] });
    const adminTokens = await nativeGrant(adminPage, adminPassword, adminEmail);
    await adminContext.clearCookies();
    await startWebFlow(adminPage, "Sign in");
    await loginForm(adminPage, adminPassword, adminEmail);
    await webLocation(adminPage, "/dashboard");
    await exerciseKnowledge({
      adminPage, adminToken: adminTokens.access_token, page: knowledgePage,
      web, deviceId, device: createdDevice, apiRequest, getToken: getLiveToken,
      setStage: value => { stage = `knowledge: ${value}`; },
    });
  } finally {
    await knowledgePage.close();
    await adminContext.close();
  }

  if (process.env.FIXORA_AI_E2E === "true") {
    stage = "browser OpenRouter integration with controlled provider fixture";
    const aiContext = await browser.newContext();
    try {
      const aiPage = await aiContext.newPage();
      await startWebFlow(aiPage, "Sign in");
      await loginForm(aiPage, password);
      await webLocation(aiPage, "/dashboard");
      await exerciseBrowserAi({ page: aiPage, web, deviceId, apiRequest, getToken: getLiveToken });
    } finally { await aiContext.close(); }
  }

  if (process.env.FIXORA_QA_WEBKIT === "true") {
    stage = "WebKit authenticated live preparation";
    const alternate = await webkit.launch({ headless: true });
    try {
      const alternatePage = await alternate.newPage();
      const errors = [];
      alternatePage.on("pageerror", error => errors.push(error.name));
      await startWebFlow(alternatePage, "Sign in");
      await loginForm(alternatePage, password);
      await webLocation(alternatePage, "/dashboard");
      await alternatePage.goto(`${web}/live-repair?device=${deviceId}`);
      await alternatePage.getByRole("heading", { name: "Fixora Live", exact: true }).waitFor();
      assert.equal(await alternatePage.locator("#live-device").inputValue(), deviceId);
      assert.equal(await alternatePage.getByRole("button", { name: "Start Live Session", exact: true }).isEnabled(), false);
      assert.equal(await alternatePage.evaluate(() => Boolean(document.querySelector("video")?.srcObject)), false);
      const capability = await alternatePage.evaluate(() => ({ secureContext: isSecureContext,
        cameraApi: typeof navigator.mediaDevices?.getUserMedia === "function", audioWorklet: typeof AudioWorkletNode !== "undefined" }));
      await alternatePage.getByRole("checkbox", { name: "Allow camera streaming", exact: true }).check();
      assert.equal(await alternatePage.getByRole("button", { name: "Start Live Session", exact: true }).isEnabled(), true);
      assert.deepEqual(errors, []);
      console.log("WebKit authenticated navigation, owned device selection, consent gating and initial media-off state passed:", capability);
    } finally { await alternate.close(); }
  }

  stage = "web logout and renewed route protection";
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  if (new URL(page.url()).origin === new URL(issuer).origin) {
    const confirm = page.getByRole("button", { name: /logout|sign out/i });
    if (await confirm.count() && await confirm.isVisible()) await confirm.click();
  }
  await webLocation(page, "/");
  await page.goto(web + "/dashboard");
  await webLocation(page, "/login");
  await context.close();
  console.log("Web login, profile save, logout and route protection passed.");

  stage = "password reset email and password change";
  context = await browser.newContext();
  page = await context.newPage();
  await startWebFlow(page, "Forgot password");
  await page.locator("#username").fill(email);
  await submitKeycloak(page);
  await page.goto((await waitForMail(/reset password/i)).href);
  await continueAction(page);
  await page.locator("#password-new").fill(changedPassword);
  await page.locator("#password-confirm").fill(changedPassword);
  await submitKeycloak(page);
  await context.close();
  console.log("Password reset message delivered and the new password submitted.");

  stage = "real native public-client authorization code grant";
  context = await browser.newContext();
  page = await context.newPage();
  const tokens = await nativeGrant(page, changedPassword);
  const profileResponse = await apiRequest("users/me", tokens.access_token);
  assert.equal(profileResponse.status, 200);
  const profile = (await profileResponse.json()).data;
  assert.equal(profile.email, email);
  assert.ok(profile.roles.includes("user"));
  assert.equal(profile.display_name, displayName);
  assert.equal(profile.preferred_language, "ta");
  assert.equal((await apiRequest("auth/status", tokens.access_token)).status, 200);
  assert.equal((await apiRequest("admin/access-check", tokens.access_token)).status, 403);
  assert.equal((await apiRequest("auth/status", tokens.id_token)).status, 401);
  assert.equal((await apiRequest("users/me", tokens.access_token, "PATCH", { roles: ["admin"] })).status, 422);
  const savedPassport = (await (await apiRequest(deviceApi + "/passport", tokens.access_token)).json()).data;
  assert.equal(savedPassport.device.nickname, "Updated desk monitor");
  assert.equal(savedPassport.total, 2);

  stage = "real device owner isolation";
  const otherEmail = `fixora-other-${randomBytes(8).toString("hex")}@example.test`;
  const otherPassword = randomBytes(24).toString("hex");
  execFileSync("docker", ["exec", process.env.FIXORA_KC_CONTAINER, "sh", "-e", "-c",
    '/opt/keycloak/bin/kcadm.sh config credentials --server http://127.0.0.1:8080 --realm master --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" >/dev/null 2>&1 && /opt/keycloak/bin/kcadm.sh create users -r fixora -s username="$1" -s email="$1" -s firstName=Other -s lastName=Owner -s enabled=true -s emailVerified=true >/dev/null 2>&1 && /opt/keycloak/bin/kcadm.sh set-password -r fixora --username "$1" --new-password "$2" >/dev/null 2>&1',
    "sh", otherEmail, otherPassword], { stdio: "ignore" });
  const otherContext = await browser.newContext();
  const otherPage = await otherContext.newPage();
  const otherTokens = await nativeGrant(otherPage, otherPassword, otherEmail);
  assert.equal((await apiRequest(deviceApi, otherTokens.access_token)).status, 404);
  assert.equal((await apiRequest(deviceApi + "/passport", otherTokens.access_token)).status, 404);
  assert.equal((await apiRequest(deviceApi, otherTokens.access_token, "DELETE")).status, 404);
  const otherCreated = await apiRequest("devices", otherTokens.access_token, "POST", { category: "printer", manufacturer: "Synthetic", model: "Other fixture" });
  assert.equal(otherCreated.status, 201);
  const otherId = (await otherCreated.json()).data.id;
  await otherContext.close();
  console.log("Two real Keycloak accounts were isolated across the device API.");

  stage = "native-client live WebSocket protocol and owner isolation";
  await exerciseNativeProtocol({ api, apiRequest, token: tokens.access_token, otherToken: otherTokens.access_token, deviceId, otherDeviceId: otherId });

  stage = "administrator assignment and refresh rotation";
  execFileSync("docker", [
    "exec", process.env.FIXORA_KC_CONTAINER, "sh", "-e", "-c",
    '/opt/keycloak/bin/kcadm.sh config credentials --server http://127.0.0.1:8080 --realm master --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" >/dev/null 2>&1 && /opt/keycloak/bin/kcadm.sh add-roles -r fixora --uusername "$1" --rolename admin >/dev/null 2>&1',
    "sh", email,
  ], { stdio: "ignore" });
  const refresh = await tokenRequest({
    grant_type: "refresh_token", client_id: "fixora-mobile", refresh_token: tokens.refresh_token,
  });
  assert.equal(refresh.status, 200);
  const renewed = await refresh.json();
  assert.equal((await apiRequest("admin/access-check", renewed.access_token)).status, 200);
  assert.equal((await apiRequest(`devices/${otherId}`, renewed.access_token)).status, 404);
  assert.notEqual((await tokenRequest({
    grant_type: "refresh_token", client_id: "fixora-mobile", refresh_token: tokens.refresh_token,
  })).status, 200);

  stage = "native refresh-session logout";
  // Use a separate fresh login so the preceding refresh-token reuse rejection
  // cannot invalidate the session before we test logout.
  await context.close();
  context = await browser.newContext();
  page = await context.newPage();
  const logoutTokens = await nativeGrant(page, changedPassword);
  const logout = new URL(discovery.end_session_endpoint);
  logout.search = new URLSearchParams({
    id_token_hint: logoutTokens.id_token,
    client_id: "fixora-mobile",
    post_logout_redirect_uri: "fixora-ai://auth/logout",
  });
  const logoutResponse = await page.request.get(logout.href, { maxRedirects: 0 });
  assert.ok(logoutResponse.status() >= 300 && logoutResponse.status() < 400);
  assert.ok(logoutResponse.headers().location?.startsWith("fixora-ai://auth/logout"));
  assert.notEqual((await tokenRequest({
    grant_type: "refresh_token", client_id: "fixora-mobile", refresh_token: logoutTokens.refresh_token,
  })).status, 200);
  assert.equal((await apiRequest("auth/status", logoutTokens.access_token)).status, 200);
  await context.close();
  console.log("Native public-client PKCE flow, ID-token rejection, profile protection, role assignment and refresh/logout passed.");

  stage = "administrator web navigation and access check";
  context = await browser.newContext();
  page = await context.newPage();
  await startWebFlow(page, "Sign in");
  await loginForm(page, changedPassword);
  await webLocation(page, "/dashboard");
  await page.getByRole("link", { name: "Administrator", exact: true }).click();
  await webLocation(page, "/admin");
  await page.getByRole("heading", { name: "Repair knowledge", exact: true }).waitFor();
  stage = "device passport deletion";
  await page.goto(web + `/my-devices/${deviceId}`);
  await page.getByRole("button", { name: "Delete record Cleaned exterior" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm deletion" }).click();
  await page.getByRole("heading", { name: "Cleaned exterior" }).waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Delete device Updated desk monitor" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm deletion" }).click();
  await webLocation(page, "/my-devices");
  assert.equal((await apiRequest(deviceApi, logoutTokens.access_token)).status, 404);
  assert.equal((await apiRequest(`devices/${otherId}`, otherTokens.access_token)).status, 200);
  console.log("Passport record and device deletion passed without affecting the other owner.");
  await context.close();
  console.log("Administrator web navigation, backend access check and residual JWT behavior passed.");
} catch (error) {
  // Test errors must not expose bearer tokens, authorization codes or action-token URLs.
  const detail = error instanceof Error ? error.message.split("\n")[0] : "Unknown error";
  if (/https?:\/\/|fixora-ai:\/\/|eyJ[A-Za-z0-9_-]{10,}/.test(detail)) {
    console.error(`Authentication E2E failed during ${stage}: ${error.name}`);
  } else {
    console.error(`Authentication E2E failed during ${stage}: ${detail}`);
  }
  // Print form identifiers and route paths only. Values and query strings can contain secrets.
  if (page && !page.isClosed()) {
    const fields = await page.locator("input, select, form").evaluateAll(elements =>
      elements.map(element => `${element.tagName.toLowerCase()}#${element.id}`),
    ).catch(() => []);
    const location = new URL(page.url());
    const reason = location.searchParams.get("reason");
    console.error("Browser route:", location.pathname, "Form elements:", fields.join(" "));
    if (["unavailable", "forbidden", "expired", "authentication", "logout"].includes(reason)) {
      console.error("Web authentication reason:", reason);
    }
  }
  process.exitCode = 1;
} finally {
  await browser.close();
}
