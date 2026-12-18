import assert from "node:assert/strict";
import { test } from "node:test";
import { createPassportApi } from "../lib/passport-api.ts";

const id = "9e4c7d7f-942f-4ca3-985c-1c99ab852129";

test("passport API validates resource IDs, sends known methods and requires confirmed deletion", async () => {
  const calls = [];
  const api = createPassportApi(async (path, options) => { calls.push({ path, options }); return undefined; });
  await api.deleteDevice(id);
  assert.equal(calls[0].path, `/api/v1/devices/${id}`);
  assert.equal(calls[0].options.method, "DELETE");
  assert.throws(() => api.deleteDevice("../users/me"));
  await assert.rejects(createPassportApi(async () => ({ error: null })).deleteDevice(id));
});
