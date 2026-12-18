import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_CHANNEL_NAME_LENGTH,
  clampChannelNameInput,
  getChannelNameLength,
  validateChannelName,
} from "./channelNameRules";

test("MAX_CHANNEL_NAME_LENGTH is strictly 20", () => {
  assert.equal(MAX_CHANNEL_NAME_LENGTH, 20);
});

test("clampChannelNameInput caps strings at 20 Unicode characters without breaking graphemes", () => {
  assert.equal(clampChannelNameInput("12345678901234567890"), "12345678901234567890");
  assert.equal(clampChannelNameInput("1234567890123456789012345"), "12345678901234567890");
  assert.equal(getChannelNameLength(clampChannelNameInput("ABCDEFGHIJKLMNOPQRSTUVWXYZ")), 20);
  const emojis21 = "😀".repeat(21);
  assert.equal(getChannelNameLength(clampChannelNameInput(emojis21)), 20);
});

test("validateChannelName rejects empty or >20 chars and trims valid names", () => {
  assert.deepEqual(validateChannelName("   "), {
    ok: false,
    error: "Channel name is required.",
  });

  const tooLong = validateChannelName("ShaVerse Official Book Channel");
  assert.equal(tooLong.ok, false);

  const exact20 = validateChannelName("  12345678901234567890  ");
  assert.deepEqual(exact20, {
    ok: true,
    name: "12345678901234567890",
  });
});
