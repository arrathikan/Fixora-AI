import assert from "node:assert/strict";
import { test } from "node:test";
import { safeReturnPath } from "../src/lib/auth/policy.ts";
import { readDeviceForm, readOffset, userDevicePath } from "../src/lib/passport.ts";

test("passport forms and return paths accept only typed device metadata and UUIDs", () => {
  const data = new FormData();
  data.set("category", "monitor"); data.set("manufacturer", "Example"); data.set("model", "Display");
  data.set("guide_eligible", "true");
  assert.equal(readDeviceForm(data).manufacturer, "Example");
  assert.equal(readDeviceForm(data).variant, null);
  assert.equal(Object.hasOwn(readDeviceForm(data), "guide_eligible"), false);
  const path = userDevicePath("9e4c7d7f-942f-4ca3-985c-1c99ab852129");
  assert.equal(safeReturnPath(path), path);
  assert.equal(safeReturnPath("/my-devices/../../admin"), "/dashboard");
  assert.equal(readOffset("-1"), 0);
});
