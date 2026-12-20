import test from "node:test";
import assert from "node:assert/strict";
import {
  VERIFICATION_PLANS,
  VERIFICATION_GUIDELINES_AND_TERMS,
  VERIFICATION_PLAN_COMPARISON_ROWS,
  resolveEffectiveVerificationTier,
  getVerificationPrivileges,
  validateBankPaymentSubmission,
  validateAdminReviewDecision,
  validateBankAccountSettings,
  validateRazorpayOrderInput,
  validateManualBankPurchaseV2Input,
  validateManualRefundUtr,
  validatePurchaseAdminAction,
  validatePromotionAdminAction,
  isPurchaseOverdueSla,
  sanitizeLogoStatusLinkUrl,
  formatVerificationRemainingLabel,
} from "./verificationRules";
import {
  detectBankFieldsFromAccountNumber,
  detectBankFromIfscPrefix,
} from "./bankDetection";

test("verification plan pricing and daily IST status quotas match ₹750 (6h/day) and ₹950 (12h/day)", () => {
  assert.equal(VERIFICATION_PLANS.blue.priceInr, 750);
  assert.equal(VERIFICATION_PLANS.blue.dailyStatusHours, 6);
  assert.equal(VERIFICATION_PLANS.blue.dailyStatusSeconds, 21600);
  assert.equal(VERIFICATION_PLANS.blue.logoStatusMonthlyQuota, 0);

  assert.equal(VERIFICATION_PLANS.gold.priceInr, 950);
  assert.equal(VERIFICATION_PLANS.gold.dailyStatusHours, 12);
  assert.equal(VERIFICATION_PLANS.gold.dailyStatusSeconds, 43200);
  assert.equal(VERIFICATION_PLANS.gold.logoStatusMonthlyQuota, 0);

  assert.ok(VERIFICATION_GUIDELINES_AND_TERMS.length >= 5);
  assert.ok(VERIFICATION_PLAN_COMPARISON_ROWS.length >= 6);
});

test("App Admin always resolves to permanent gold tier while paid ticks auto-expire cleanly after 30 days", () => {
  const adminRes = resolveEffectiveVerificationTier({
    tier: "none",
    expiresAt: null,
    isAdmin: true,
  });
  assert.equal(adminRes.tier, "gold");
  assert.equal(adminRes.isPermanentAdmin, true);
  assert.equal(adminRes.isActive, true);

  const now = Date.parse("2026-12-16T12:00:00Z");
  const activeBlue = resolveEffectiveVerificationTier({
    tier: "blue",
    expiresAt: "2027-01-10T12:00:00Z",
    isAdmin: false,
    nowMs: now,
  });
  assert.equal(activeBlue.tier, "blue");
  assert.equal(activeBlue.isActive, true);

  const expiredBlue = resolveEffectiveVerificationTier({
    tier: "blue",
    expiresAt: "2026-12-15T12:00:00Z",
    isAdmin: false,
    nowMs: now,
  });
  assert.equal(expiredBlue.tier, "none");
  assert.equal(expiredBlue.isActive, false);
  assert.equal(formatVerificationRemainingLabel("2026-12-15T12:00:00Z", now), "Expired");
});

test("paid subscribers get own Profile/Channel status privileges ONLY and NEVER App Logo Status authority", () => {
  const blueAvailable = getVerificationPrivileges({
    effectiveTier: "blue",
    dailyRemainingSeconds: 3600,
  });
  assert.equal(blueAvailable.canManageOwnProfileStatus, true);
  assert.equal(blueAvailable.canManageAppLogoStatus, false);
  assert.equal(blueAvailable.canRequestLogoStatus, false);
  assert.equal(blueAvailable.dailyStatusHours, 6);
  assert.equal(blueAvailable.dailyStatusSeconds, 21600);

  const blueExhausted = getVerificationPrivileges({
    effectiveTier: "blue",
    dailyRemainingSeconds: 0,
  });
  assert.equal(blueExhausted.canManageOwnProfileStatus, false);
  assert.equal(blueExhausted.canManageAppLogoStatus, false);

  const goldAvailable = getVerificationPrivileges({
    effectiveTier: "gold",
    dailyRemainingSeconds: 43200,
  });
  assert.equal(goldAvailable.canManageOwnProfileStatus, true);
  assert.equal(goldAvailable.canManageAppLogoStatus, false);
  assert.equal(goldAvailable.canRequestLogoStatus, false);
  assert.equal(goldAvailable.dailyStatusHours, 12);

  const officialAdmin = getVerificationPrivileges({
    effectiveTier: "gold",
    isPermanentAdmin: true,
    isOfficialAppAdmin: true,
  });
  assert.equal(officialAdmin.canManageAppLogoStatus, true);
  assert.equal(officialAdmin.canRequestLogoStatus, true);

  const ordinaryAdmin = getVerificationPrivileges({
    effectiveTier: "gold",
    isPermanentAdmin: true,
    isOfficialAppAdmin: false,
  });
  assert.equal(ordinaryAdmin.canManageAppLogoStatus, false);
  assert.equal(ordinaryAdmin.canRequestLogoStatus, false);
});

test("bank account & IFSC auto-detection fills fields accurately from saved profiles, patterns, and IFSC prefix", () => {
  const fromSaved = detectBankFieldsFromAccountNumber({
    accountNumber: "50100998877665",
    savedProfiles: [
      {
        accountNumber: "50100998877665",
        accountHolderName: "Aarav Sharma",
        ifscCode: "HDFC0001234",
        bankName: "HDFC Bank",
        branchName: "Indiranagar",
      },
    ],
  });
  assert.equal(fromSaved?.source, "saved_profile");
  assert.equal(fromSaved?.accountHolderName, "Aarav Sharma");
  assert.equal(fromSaved?.ifscCode, "HDFC0001234");
  assert.equal(fromSaved?.bankName, "HDFC Bank");

  const fromPattern = detectBankFieldsFromAccountNumber({
    accountNumber: "50100123456789",
  });
  assert.equal(fromPattern?.source, "account_pattern");
  assert.equal(fromPattern?.bankName, "HDFC Bank");
  assert.equal(fromPattern?.ifscCode, "HDFC0");

  const fromIfsc = detectBankFromIfscPrefix("SBIN0004321");
  assert.equal(fromIfsc?.bankName, "State Bank of India");
  assert.equal(fromIfsc?.confidence, "exact");
});

test("bank payment & Razorpay v2 validators enforce checkboxes, authoritative INR amounts, transfer dates, and admin reasons", () => {
  const missingChecks = validateBankPaymentSubmission({
    requestedTier: "blue",
    payerAccountName: "Aarav Sharma",
    payerAccountNumber: "50100123456789",
    payerIfscCode: "HDFC0001234",
    payerBankName: "HDFC Bank",
    utrReference: "UTR883920192",
    guidelinesAccepted: false,
    termsAccepted: true,
  });
  assert.equal(missingChecks.ok, false);

  const validGold = validateManualBankPurchaseV2Input({
    requestedTier: "gold",
    payerAccountName: "Aarav Sharma",
    payerAccountNumber: "50100123456789",
    payerIfscCode: "hdfc0001234",
    payerBankName: "HDFC Bank",
    payerBranchName: "MG Road",
    utrReference: "utr883920192",
    transferDate: "2026-12-18",
    proofReference: "IMPS ref slip",
    payerEmail: "aarav@example.com",
    guidelinesAccepted: true,
    termsAccepted: true,
  });
  assert.equal(validGold.ok, true);
  assert.equal(validGold.data?.amountInr, 950);
  assert.equal(validGold.data?.logoStatusHours, 12);
  assert.equal(validGold.data?.payerIfscCode, "HDFC0001234");
  assert.equal((validGold.data as { transferDate?: string })?.transferDate, "2026-12-18");

  const rzpInvalid = validateRazorpayOrderInput({
    planSlug: "blue",
    guidelinesAccepted: true,
    termsAccepted: false,
  });
  assert.equal(rzpInvalid.ok, false);

  const rzpValid = validateRazorpayOrderInput({
    planSlug: "gold",
    guidelinesAccepted: true,
    termsAccepted: true,
    payerEmail: "creator@example.com",
  });
  assert.equal(rzpValid.ok, true);
  assert.equal(rzpValid.data?.amountInr, 950);
  assert.equal(rzpValid.data?.amountPaise, 95000);
});

test("admin purchase/promotion validators, SLA >15m overdue check, and URL sanitizer enforce safety rules", () => {
  const missingReason = validateAdminReviewDecision({ decision: "reject", rejectionReason: "bad" });
  assert.equal(missingReason.ok, false);

  assert.equal(validatePurchaseAdminAction({ action: "refund", reason: "no" }).ok, false);
  assert.equal(
    validatePurchaseAdminAction({ action: "refund", reason: "Duplicate UTR refund requested." }).ok,
    true,
  );

  assert.equal(validatePromotionAdminAction({ action: "reorder", newPosition: 0 }).ok, false);
  assert.equal(validatePromotionAdminAction({ action: "reorder", newPosition: 2 }).ok, true);
  assert.equal(validatePromotionAdminAction({ action: "reject", reason: "abc" }).ok, false);

  const nowMs = Date.parse("2026-12-18T12:20:00Z");
  assert.equal(
    isPurchaseOverdueSla({
      createdAt: "2026-12-18T12:00:00Z",
      approvalStatus: "pending",
      paymentStatus: "paid",
      nowMs,
    }),
    true,
  );
  assert.equal(
    isPurchaseOverdueSla({
      createdAt: "2026-12-18T12:10:00Z",
      approvalStatus: "pending",
      paymentStatus: "paid",
      nowMs,
    }),
    false,
  );
  assert.equal(
    isPurchaseOverdueSla({
      createdAt: "2026-12-18T11:00:00Z",
      approvalStatus: "approved",
      paymentStatus: "paid",
      nowMs,
    }),
    false,
  );

  const badSettings = validateBankAccountSettings({
    accountHolderName: "Sha Verse",
    accountNumber: "123",
    ifscCode: "BAD",
    bankName: "SBI",
  });
  assert.equal(badSettings.ok, false);

  assert.equal(sanitizeLogoStatusLinkUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeLogoStatusLinkUrl("https://sha-verse.com/books"), "https://sha-verse.com/books");
});

test("validateManualRefundUtr and validatePurchaseAdminAction enforce safe UTR formatting and optional bank refund UTR", () => {
  assert.equal(validateManualRefundUtr("123").ok, false);
  const validUtr = validateManualRefundUtr(" imps99887766 ");
  assert.equal(validUtr.ok, true);
  assert.equal(validUtr.data, "IMPS99887766");

  const invalidPurchaseRefundUtr = validatePurchaseAdminAction({
    action: "refund",
    reason: "Customer asked for immediate refund.",
    refundUtr: "ab",
  });
  assert.equal(invalidPurchaseRefundUtr.ok, false);

  const pendingRefundNoUtr = validatePurchaseAdminAction({
    action: "refund",
    reason: "Customer asked for immediate refund.",
  });
  assert.equal(pendingRefundNoUtr.ok, true);
  assert.equal(pendingRefundNoUtr.data?.refundUtr, null);

  const settledRefundWithUtr = validatePurchaseAdminAction({
    action: "refund",
    reason: "Sent back via IMPS.",
    refundUtr: "utr44556677",
  });
  assert.equal(settledRefundWithUtr.ok, true);
  assert.equal(settledRefundWithUtr.data?.refundUtr, "UTR44556677");
});

