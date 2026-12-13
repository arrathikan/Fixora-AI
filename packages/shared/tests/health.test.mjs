import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { fetchHealth } from "../src/health.ts";

test("request health and handle invalid responses, timeout, configuration and connection failures", async () => {
  const reply = {
    data: { status: "ok", service: "Fixora AI" },
    error: null,
    request_id: "d4ca8fa0-3533-4544-a9ef-c4bc6a0b4fa7",
  };
  let outcome = "healthy";
  const server = createServer((request, response) => {
    if (request.url !== "/api/v1/health") {
      response.writeHead(404).end();
      return;
    }
    if (outcome === "pending") return;
    if (outcome === "unhealthy") {
      response.writeHead(503).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    if (outcome === "invalid-json") response.end("<html>");
    else if (outcome === "invalid-contract") response.end(JSON.stringify({ status: "ok" }));
    else response.end(JSON.stringify(reply));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    assert.deepEqual(await fetchHealth(baseUrl), {
      state: "online", service: "Fixora AI", requestId: reply.request_id,
    });
    for (const mode of ["unhealthy", "invalid-json", "invalid-contract"]) {
      outcome = mode;
      assert.deepEqual(await fetchHealth(baseUrl), { state: "unavailable", reason: "response" });
    }
    outcome = "pending";
    assert.deepEqual(await fetchHealth(baseUrl, { timeoutMs: 40 }), {
      state: "unavailable", reason: "timeout",
    });
    for (const url of [undefined, "ftp://localhost", "http://secret@localhost", baseUrl + "/path"]) {
      assert.deepEqual(await fetchHealth(url), { state: "unconfigured" });
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  assert.deepEqual(await fetchHealth(baseUrl), { state: "unavailable", reason: "network" });
});
