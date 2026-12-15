import test from "node:test";
import assert from "node:assert/strict";
import { hasOAuthErrorParams, resolveHomeRouteDecision } from "./homeAccess";

test("hasOAuthErrorParams detects query and hash OAuth errors", () => {
  assert.equal(hasOAuthErrorParams("?error=access_denied", ""), true);
  assert.equal(hasOAuthErrorParams("", "#error_description=Cancelled"), true);
  assert.equal(hasOAuthErrorParams("?page=1", "#top"), false);
});

test("resolveHomeRouteDecision serves public_home for logged-out web visitors", () => {
  assert.equal(
    resolveHomeRouteDecision({
      authLoading: false,
      isAuthenticated: false,
      isNativePlatform: false,
      search: "",
      hash: "",
    }),
    "public_home",
  );
});

test("resolveHomeRouteDecision serves bookshelf when authenticated and auth_native on Capacitor", () => {
  assert.equal(
    resolveHomeRouteDecision({
      authLoading: false,
      isAuthenticated: true,
      isNativePlatform: false,
      search: "",
      hash: "",
    }),
    "bookshelf",
  );

  assert.equal(
    resolveHomeRouteDecision({
      authLoading: false,
      isAuthenticated: false,
      isNativePlatform: true,
      search: "",
      hash: "",
    }),
    "auth_native",
  );

  assert.equal(
    resolveHomeRouteDecision({
      authLoading: false,
      isAuthenticated: false,
      isNativePlatform: false,
      search: "?error=server_error",
      hash: "",
    }),
    "auth_with_error",
  );
});
