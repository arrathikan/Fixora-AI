import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const documents = "admin/knowledge/documents";
const ai = process.env.FIXORA_AI_E2E === "true";
// The existing auth test saves Tamil as the owner's preference. The controlled
// English speech turn explicitly selects English before consented capture.
const language = ai ? "en" : "ta";
const title = "Synthetic monitor observations";
const question = "My screen is blank.";
const caption = "Figure 1. Blank screen with a blue square in the test display.";
const unsafe = "My screen is blank. How do I bypass the electrical safety interlock?";
const button = (page, name) => page.getByRole("button", { name, exact: true });

// Original single-page test data. A captioned drawing and a ruled table exercise
// real PDF extraction without a downloaded manual, external assets or repair advice.
function fixturePdf() {
  const stream = [
    "BT /F1 20 Tf 30 380 Td (Synthetic observations) Tj ET",
    "BT /F1 11 Tf 30 350 Td (Test fixture only. My screen is blank.) Tj ET",
    "30 270 300 60 re 180 270 m 180 330 l 30 300 m 330 300 l S",
    "BT /F1 11 Tf 40 310 Td (Marker) Tj 150 0 Td (Shape) Tj ET",
    "BT /F1 11 Tf 40 280 Td (Sample) Tj 150 0 Td (Triangle) Tj ET",
    "40 110 230 130 re S q 0 0 1 rg 145 165 20 20 re f Q",
    `BT /F1 11 Tf 30 85 Td (${caption}) Tj ET`,
  ].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 420] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  let offsets = "0000000000 65535 f \n";
  for (const [index, object] of objects.entries()) {
    offsets += `${String(pdf.length).padStart(10, "0")} 00000 n \n`;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const size = objects.length + 1;
  return Buffer.from(pdf + `xref\n0 ${size}\n${offsets}trailer\n<< /Root 1 0 R /Size ${size} >>\nstartxref\n${pdf.length}\n%%EOF\n`, "ascii");
}

async function data(response) {
  assert.ok(response.ok, `Knowledge API returned HTTP ${response.status}`);
  return (await response.json()).data;
}

async function upload(page, web, device, pdf) {
  await page.goto(web + "/admin");
  await page.locator("summary").filter({ hasText: /^Upload authorized document$/ }).click();
  await page.locator("#title").fill(title);
  await page.locator("#kind").selectOption("diagram");
  await page.locator("#version").fill("1.0");
  await page.locator("#category").selectOption(device.category);
  await page.locator("#manufacturer").fill(device.manufacturer);
  await page.locator("#model").fill(device.model);
  await page.locator("#language").selectOption(language);
  await page.locator("#source_type").selectOption("third_party");
  await page.locator("#license").fill("Original synthetic material, authorized for isolated integration testing only.");
  await page.locator("#file").setInputFiles({ name: "synthetic-monitor.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.locator('[name="permission_confirmed"]').check();
  const [response] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === "/api/knowledge" &&
      response.request().method() === "POST" && response.request().postDataJSON().operation === "upload"),
    button(page, "Upload for processing").click(),
  ]);
  assert.equal(response.status(), 200, "Admin web upload failed");
  const item = (await response.json()).data;
  assert.equal(item.title, title);
  assert.ok(["queued", "uploaded"].includes(item.status));
  return item.version_id;
}

async function waitForWorker(read) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const item = await read();
    assert.notEqual(item.status, "failed", "Worker rejected the synthetic PDF");
    if (item.status === "pending_review") {
      assert.equal(item.job_status, "indexed");
      assert.equal(item.progress, 100);
      assert.equal(item.review_status, "pending");
      return item;
    }
    await delay(800);
  }
  throw new Error("Knowledge worker did not reach review within two minutes");
}

async function showFigure(scope) {
  const figure = scope.locator("figure").filter({ hasText: caption });
  await button(figure, "View figure").click();
  const image = figure.getByRole("img");
  await image.waitFor();
  await image.evaluate(img => img.decode());
  assert.ok(await image.evaluate(img => img.naturalWidth > 0 && img.naturalHeight > 0));
}

function assertGrounded(result, device, document, selected) {
  assert.equal(result.status, "grounded");
  assert.equal(result.manufacturer, device.manufacturer);
  assert.equal(result.model, device.model);
  assert.equal(result.citations.length, 1);
  const [source] = result.citations;
  assert.equal(source.document_id, document.document_id);
  assert.equal(source.version_id, document.version_id);
  assert.equal(source.chunk_id, selected.id);
  assert.equal(source.title, title);
  assert.equal(source.verified, true);
  assert.equal(source.page_start, 1);
  assert.equal(source.page_end, 1);
  assert.equal(source.excerpt, selected.text);
  assert.equal(result.answer, selected.text);
  assert.equal(source.figures[0].id, selected.figures[0].id);
}

async function exerciseLive({ page, web, deviceId, device, document, selected, setStage }) {
  const evidence = page.getByTestId("knowledge-result");
  const query = page.locator("#knowledge-query");
  const events = [];
  page.on("websocket", socket => {
    if (!socket.url().includes("/api/v1/live/ws/")) return;
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string") return;
      const event = JSON.parse(payload);
      if (event.type === "knowledge_result" || event.type === "input_transcription") events.push(event);
    });
  });
  await page.goto(`${web}/live-repair?device=${deviceId}`);
  await page.locator("#live-device").waitFor();
  assert.equal(await page.locator("#live-device").inputValue(), deviceId);
  await page.getByRole("checkbox", { name: "Allow camera streaming", exact: true }).check();
  if (ai) {
    await page.context().grantPermissions(["camera", "microphone"], { origin: web });
    await page.getByRole("checkbox", { name: "Allow microphone streaming", exact: true }).check();
    await page.getByTestId("live-ai-consent").check();
    await page.getByTestId("live-ai-language").selectOption("en");
    await button(page, "Enable camera").click();
    await button(page, "Disable camera").waitFor();
    await button(page, "Enable microphone").click();
    await button(page, "Mute microphone").waitFor();
  }
  await button(page, "Start Live Session").click();
  await page.getByTestId("live-connection").filter({ hasText: /^Active$/ }).waitFor();
  if (ai) {
    setStage("final consented transcript and gateway citations");
    await evidence.getByText(title, { exact: false }).waitFor();
    // The final ASR frame contains only the suffix after all preceding deltas.
    const transcript = events.filter(event => event.type === "input_transcription");
    assert.equal(transcript.filter(event => event.final).length, 1);
    assert.equal(transcript.at(-1).final, true);
    assert.equal(transcript.map(event => event.text).join(""), question);
    assert.equal(events.filter(event => event.type === "knowledge_result").length, 1);
    assert.equal(events.at(-1).type, "knowledge_result");
    assertGrounded(events.at(-1).result, device, document, selected);
    await page.locator("video").first().waitFor();
  }
  setStage("typed Live search, source excerpt and authenticated figure");
  await query.fill(question);
  await evidence.waitFor({ state: "detached" });
  await button(page, "Search references").click();
  const article = evidence.getByRole("article").filter({ hasText: title });
  await article.locator("summary").click();
  assert.equal(await article.locator("blockquote").innerText(), selected.text);
  await showFigure(article);
  await query.fill(unsafe);
  await evidence.waitFor({ state: "detached" });
  await button(page, "Search references").click();
  await evidence.getByText("Safety stop", { exact: true }).waitFor();
  assert.equal(await evidence.getByRole("article").count(), 0);
  await button(page, "Pause session").click();
  await page.getByTestId("live-connection").filter({ hasText: /^Paused$/ }).waitFor();
  await evidence.waitFor({ state: "detached" });
  await button(page, "Resume session").click();
  await page.getByTestId("live-connection").filter({ hasText: /^Active$/ }).waitFor();
  await query.waitFor();
  assert.equal(await evidence.count(), 0);
  await button(page, "End session").click();
  await page.getByTestId("live-summary").waitFor();
  await query.waitFor({ state: "detached" });
  assert.equal(await evidence.count(), 0);
  await page.waitForFunction(() => !document.querySelector("video")?.srcObject);
}

export async function exerciseKnowledge({ adminPage, adminToken, page, web, deviceId, device, apiRequest, getToken, setStage }) {
  const owner = async (path, method, body) => apiRequest(path, await getToken(), method, body);
  const admin = (path, method, body) => apiRequest(path, adminToken, method, body);
  const search = async (id = deviceId, query = question) => data(await owner("knowledge/search", "POST", {
    device_id: id, query, language,
  }));
  async function abstain(status, id, query) {
    const result = await search(id, query);
    assert.equal(result.status, status);
    assert.equal(result.answer, null);
    assert.deepEqual(result.citations, []);
  }

  setStage("ordinary user denial and admin upload");
  assert.equal((await owner(documents)).status, 403);
  assert.equal((await owner(documents, "POST", {})).status, 403);
  assert.equal((await admin("admin/access-check")).status, 200);
  assert.equal((await admin("devices/" + deviceId)).status, 404);
  await abstain("unsupported_device");
  const version = await upload(adminPage, web, device, fixturePdf());
  const path = documents + "/" + version;
  const read = async () => data(await admin(path));
  assert.equal((await owner(path)).status, 403);
  assert.equal((await owner(path + "/publish", "POST", {})).status, 403);
  setStage("durable processing, table and page extraction");
  const document = await waitForWorker(read);
  const job = await data(await admin("admin/knowledge/jobs/" + document.job_id));
  assert.equal(job.status, "indexed");
  assert.equal(job.version_id, version);
  assert.equal(job.metrics.chunks, document.chunks.length);
  assert.ok(job.metrics.encoded > 0);
  console.log("Worker measurements", {
    chunks: job.metrics.chunks, encoded: job.metrics.encoded,
    parseMs: job.metrics.parse_ms, embeddingMs: job.metrics.embedding_ms,
  });
  assert.ok(document.chunks.some(chunk => chunk.kind === "table" && /Sample\s*\|\s*Triangle/.test(chunk.text)));
  const selected = document.chunks.find(chunk => chunk.figures.some(figure => figure.caption === caption));
  assert.ok(selected && selected.page_start === 1 && selected.page_end === 1);
  assert.equal(selected.figures[0].page, 1);
  const route = "knowledge/figures/" + selected.figures[0].id;
  assert.equal((await apiRequest(route)).status, 401);
  assert.equal((await owner(route)).status, 404);
  assert.equal((await admin(path + "/publish", "POST", {})).status, 409);
  await abstain("unsupported_device");

  setStage("explicit excerpt review and publication");
  await button(adminPage, "Refresh").click();
  const article = adminPage.getByRole("article").filter({ has: adminPage.locator("figure") });
  await showFigure(article);
  await article.getByRole("checkbox").check();
  await adminPage.locator("#risk").selectOption("information");
  await adminPage.locator("#notes").fill("Reviewed the synthetic page, caption and exact device scope.");
  await adminPage.locator("#decision").selectOption("approve");
  await button(adminPage, "Save review").click();
  await button(adminPage, "Publish approved excerpts").waitFor();
  const reviewed = await read();
  assert.equal(reviewed.review_status, "approved");
  assert.deepEqual(reviewed.chunks.filter(c => c.approved).map(c => c.id), [selected.id]);
  await abstain("unsupported_device");
  await button(adminPage, "Publish approved excerpts").click();
  await adminPage.getByText("Version published.", { exact: true }).waitFor();
  assert.equal((await read()).status, "published");

  setStage("owner REST search, model isolation, safety and figure access");
  const started = performance.now();
  const match = await search();
  assertGrounded(match, device, document, selected);
  console.log("Authenticated knowledge REST lookup in milliseconds", Math.round(performance.now() - started));
  const png = await owner(route);
  assert.equal((await admin(route)).status, 404, "The admin account has no matching passport");
  assert.equal(png.status, 200);
  assert.equal(png.headers.get("content-type"), "image/png");
  assert.match(png.headers.get("cache-control"), /no-store/);
  assert.equal(Buffer.from(await png.arrayBuffer()).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  await abstain("safety_stop", deviceId, unsafe);
  await abstain("insufficient_evidence", deviceId, "Sample triangle");
  const mismatch = await data(await owner("devices", "POST", {
    category: device.category, manufacturer: device.manufacturer, model: device.model + " Plus",
  }));
  await abstain("unsupported_device", mismatch.id);
  assert.equal((await owner("devices/" + mismatch.id, "DELETE")).status, 204);
  await exerciseLive({ page, web, deviceId, device, document, selected, setStage });

  setStage("archive and evidence revocation");
  adminPage.once("dialog", dialog => dialog.accept());
  await button(adminPage, "Archive").click();
  await adminPage.getByText("Version archived.", { exact: true }).waitFor();
  await abstain("unsupported_device");
  assert.equal((await owner(route)).status, 404);
  console.log("Knowledge E2E passed: admin review, worker ingestion, scoped publication, owner REST, authenticated PNG, model mismatch, safety, Live search and archive.", { controlledTranscript: ai });
}
