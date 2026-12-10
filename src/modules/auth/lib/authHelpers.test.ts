import test from "node:test";
import assert from "node:assert/strict";
import {
  classifySignUpOutcome,
  extractOAuthErrorFromLocation,
  formatAuthErrorMessage,
  normalizeAuthEmail,
} from "./authHelpers";

const HINGLISH_WORD_PATTERN =
  /\b(karein|karo|nahi|hai|aap|abhi|neeche|pehle|dabayein|aur|bheja|mila|galat|sahi|nayi|naya|banayein|agar|fir|karke)\b/i;

test("normalizeAuthEmail trims whitespace and lowercases email", () => {
  assert.equal(normalizeAuthEmail("  NewUser@Example.COM  "), "newuser@example.com");
});

test("classifySignUpOutcome distinguishes signed_in, needs_email_confirmation, and already_registered_unconfirmed", () => {
  assert.equal(
    classifySignUpOutcome({ user: { identities: [{}] }, session: { access_token: "abc" } }),
    "signed_in"
  );
  assert.equal(
    classifySignUpOutcome({ user: { identities: [{}] }, session: null }),
    "needs_email_confirmation"
  );
  assert.equal(
    classifySignUpOutcome({ user: { identities: [] }, session: null }),
    "already_registered_unconfirmed"
  );
});

test("formatAuthErrorMessage returns English-only contextual warnings for wrong credentials, new users, unconfirmed emails, and rate limits", () => {
  const unconfirmed = formatAuthErrorMessage(new Error("Email not confirmed"));
  assert.equal(unconfirmed.isEmailNotConfirmed, true);
  assert.equal(unconfirmed.isRateLimited, false);
  assert.match(unconfirmed.message, /not verified yet/i);
  assert.equal(HINGLISH_WORD_PATTERN.test(unconfirmed.message), false);

  const invalid = formatAuthErrorMessage({ message: "Invalid login credentials" }, { mode: "signin" });
  assert.equal(invalid.isInvalidCredentials, true);
  assert.match(invalid.message, /incorrect email or password/i);
  assert.match(invalid.message, /new user/i);
  assert.equal(HINGLISH_WORD_PATTERN.test(invalid.message), false);

  const already = formatAuthErrorMessage(new Error("User already registered"));
  assert.equal(already.isAlreadyRegistered, true);
  assert.match(already.message, /already exists/i);
  assert.equal(HINGLISH_WORD_PATTERN.test(already.message), false);

  const rateLimited = formatAuthErrorMessage(new Error("Email rate limit exceeded"));
  assert.equal(rateLimited.isRateLimited, true);
  assert.equal(HINGLISH_WORD_PATTERN.test(rateLimited.message), false);

  const unsupportedProvider = formatAuthErrorMessage(new Error("Unsupported provider: provider is not enabled"));
  assert.equal(HINGLISH_WORD_PATTERN.test(unsupportedProvider.message), false);

  const reauthFailed = formatAuthErrorMessage(
    new Error("Google Sign-In failed: [16] Account reauth failed.")
  );
  assert.match(reauthFailed.message, /\[16\] Account reauth failed/i);
  assert.match(reauthFailed.message, /SHA-1/i);
  assert.match(reauthFailed.message, /com\.shaverse\.bookshelf/i);
  assert.equal(HINGLISH_WORD_PATTERN.test(reauthFailed.message), false);
});

test("extractOAuthErrorFromLocation parses query and hash OAuth errors in English", () => {
  assert.equal(
    extractOAuthErrorFromLocation("?error=server_error&error_description=Database+error+saving+new+user", ""),
    "Database error saving new user"
  );
  const accessDenied =
    extractOAuthErrorFromLocation("", "#error=access_denied&error_description=User+cancelled") || "";
  assert.match(accessDenied, /Access Denied/i);
  assert.equal(HINGLISH_WORD_PATTERN.test(accessDenied), false);
  assert.equal(extractOAuthErrorFromLocation("?tab=email", "#access_token=xyz"), null);
});
