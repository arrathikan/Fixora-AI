import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePassport, requestIdentity, validateDevice, validateRecord } from "../src/passport.ts";

const id = "9e4c7d7f-942f-4ca3-985c-1c99ab852129";
const date = "2025-01-01";
const form = { category: "monitor", manufacturer: "  Example ", model: "M1", variant: "", nickname: "", purchase_date: date };

test("device input validates categories, dates, lengths and normalizes optional values", () => {
  const fields = validateDevice(form);
  assert.equal(fields.manufacturer, "Example");
  assert.equal(fields.variant, null);
  assert.throws(() => validateDevice({ ...form, category: "unsupported" }));
  assert.throws(() => validateDevice({ ...form, purchase_date: "2025-02-30" }));
  assert.throws(() => validateDevice({ ...form, model: "\u0000" }));
});

test("passport rejects false guidance or verification claims, accepts multiline owner notes", () => {
  const device = { ...validateDevice(form), id, model_match: "unreviewed", guidance_eligible: false, created_at: `${date}T00:00:00Z`, updated_at: `${date}T00:00:00Z` };
  const record = { ...validateRecord({ kind: "observation", title: "Observed", notes: "First\r\nSecond", occurred_on: date }), id, source: "owner_reported", created_at: `${date}T00:00:00Z` };
  const envelope = { data: { device, records: [record], total: 1, limit: 20, offset: 0 }, error: null };
  assert.equal(parsePassport(envelope).records[0].notes, "First\nSecond");
  assert.throws(() => parsePassport({ ...envelope, data: { ...envelope.data, device: { ...device, guidance_eligible: true } } }));
  assert.throws(() => parsePassport({ ...envelope, data: { ...envelope.data, records: [{ ...record, source: "verified" }] } }));
});

test("retry key stays stable for unchanged request payload only", () => {
  const fields = validateDevice(form);
  const first = requestIdentity(fields, null, () => "first");
  assert.equal(requestIdentity(fields, first, () => "second").id, "first");
  assert.equal(requestIdentity({ ...fields, model: "M2" }, first, () => "second").id, "second");
});
