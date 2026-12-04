import test from "node:test";
import assert from "node:assert/strict";
import { buildNativeGoogleLoginRequest } from "./nativeGoogleRequest";

test("buildNativeGoogleLoginRequest omits custom scopes so unmodified MainActivity succeeds on Android", () => {
  const payload = buildNativeGoogleLoginRequest();
  assert.equal(payload.provider, "google");
  assert.equal("scopes" in payload.options, false);
  assert.deepEqual(payload.options, {});
});
