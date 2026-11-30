import test from "node:test";
import assert from "node:assert/strict";
import {
  USER_SIDE_PROMOTE_PLUS_HIDDEN,
  shouldShowAppLogoPlus,
  getAppLogoRingMode,
} from "./logoDisplay";

test("USER_SIDE_PROMOTE_PLUS_HIDDEN hides plus button for regular users while keeping owner upload intact", () => {
  assert.equal(USER_SIDE_PROMOTE_PLUS_HIDDEN, true);

  assert.equal(
    shouldShowAppLogoPlus({ showPlus: true, isAppOwner: false }),
    false,
  );
  assert.equal(
    shouldShowAppLogoPlus({ showPlus: true, isAppOwner: true }),
    true,
  );
  assert.equal(
    shouldShowAppLogoPlus({ showPlus: false, isAppOwner: true }),
    false,
  );
  assert.equal(
    shouldShowAppLogoPlus({
      showPlus: true,
      isAppOwner: false,
      userPlusHidden: false,
    }),
    true,
  );
});

test("getAppLogoRingMode uses profile-idle ring when no status is active and status ring when active", () => {
  assert.equal(getAppLogoRingMode(false), "profile-idle");
  assert.equal(getAppLogoRingMode(true), "status");
});
