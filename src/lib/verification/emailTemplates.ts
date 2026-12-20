export type VerificationEmailTemplateKey =
  | "payment_received_verification_pending"
  | "admin_new_verification_request_alert"
  | "verification_approved"
  | "verification_rejected"
  | "promotion_request_submitted"
  | "promotion_approved_scheduled"
  | "promotion_activated"
  | "promotion_completed_expired"
  | "promotion_rejected"
  | "subscription_expiring_soon"
  | "subscription_expired"
  | "refund_requested"
  | "refund_processed";

export interface RenderedVerificationEmail {
  templateKey: VerificationEmailTemplateKey;
  subject: string;
  html: string;
  text: string;
}

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function wrapHtmlEmail(title: string, bodyHtml: string, actionUrl?: string, actionLabel?: string): string {
  const safeUrl = actionUrl && /^https?:\/\//i.test(actionUrl) ? esc(actionUrl) : null;
  const ctaHtml =
    safeUrl && actionLabel
      ? `<p style="margin:24px 0 0;"><a href="${safeUrl}" style="display:inline-block;padding:11px 20px;border-radius:8px;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;">${esc(actionLabel)}</a></p>`
      : "";

  return [
    `<!DOCTYPE html><html lang="en"><body style="margin:0;padding:0;background:#f8fafc;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">`,
    `<div style="max-width:600px;margin:24px auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">`,
    `<div style="padding:18px 24px;background:#0f172a;color:#ffffff;font-weight:700;font-size:16px;">Sha-Verse: Bookshelf</div>`,
    `<div style="padding:24px;line-height:1.6;font-size:14px;">`,
    `<h2 style="margin:0 0 12px;font-size:18px;color:#0f172a;">${esc(title)}</h2>`,
    bodyHtml,
    ctaHtml,
    `</div>`,
    `<div style="padding:14px 24px;background:#f1f5f9;color:#64748b;font-size:12px;border-top:1px solid #e2e8f0;">`,
    `This is an automated transactional message from Sha-Verse: Bookshelf.`,
    `</div></div></body></html>`,
  ].join("");
}

export interface EmailTemplatePayload {
  userName?: string;
  channelName?: string;
  planName?: string;
  amountInr?: number;
  receiptNumber?: string;
  paymentReference?: string;
  expiresAt?: string;
  promoTitle?: string;
  durationHours?: number;
  queuePosition?: number;
  scheduledStartAt?: string;
  scheduledEndAt?: string;
  reason?: string;
  actionUrl?: string;
}

export function renderVerificationEmail(
  templateKey: VerificationEmailTemplateKey,
  data: EmailTemplatePayload,
): RenderedVerificationEmail {
  const user = data.userName || data.channelName || "Creator";
  const channel = data.channelName || "Your Channel";
  const plan = data.planName || "Blue Verified Tick";
  const amount = data.amountInr ?? 750;
  const receipt = data.receiptNumber || "SV-PENDING";
  const ref = data.paymentReference || receipt;
  const duration = data.durationHours ?? 6;
  const promoTitle = data.promoTitle || "App Logo Status";

  switch (templateKey) {
    case "payment_received_verification_pending": {
      const subject = `Sha-Verse: Payment Received — ${plan} Under Review (${receipt})`;
      const html = wrapHtmlEmail(
        "Payment Received & Queued for Review",
        `<p>Hello ${esc(user)},</p>
         <p>We received your payment of <strong>₹${esc(amount)} INR</strong> for <strong>${esc(plan)}</strong> on channel <strong>${esc(channel)}</strong>.</p>
         <p><strong>Receipt Number:</strong> ${esc(receipt)}<br/>
         <strong>Payment Reference:</strong> ${esc(ref)}<br/>
         <strong>Review Target:</strong> 10–15 minutes by App Admin</p>
         <p>Note: Submissions outside instant approval remain safely in the review queue—no duplicate payment is needed.</p>`,
        data.actionUrl,
        "View Verification Status",
      );
      const text = `Hello ${user}, we received ₹${amount} INR for ${plan} (Receipt: ${receipt}, Ref: ${ref}). Review target: 10-15 minutes.`;
      return { templateKey, subject, html, text };
    }

    case "admin_new_verification_request_alert": {
      const subject = `[Admin Alert] New ${plan} Request · ₹${amount} (${receipt})`;
      const html = wrapHtmlEmail(
        "New Paid Verification Request Ready for Review",
        `<p>A creator payment requires App Admin verification within the 10–15 minute SLA target.</p>
         <p><strong>Channel:</strong> ${esc(channel)}<br/>
         <strong>Plan:</strong> ${esc(plan)} (₹${esc(amount)} INR)<br/>
         <strong>Receipt:</strong> ${esc(receipt)}<br/>
         <strong>Reference:</strong> ${esc(ref)}</p>`,
        data.actionUrl,
        "Open Admin Verification Console",
      );
      const text = `Admin Alert: ${channel} paid ₹${amount} INR for ${plan} (Receipt: ${receipt}, Ref: ${ref}).`;
      return { templateKey, subject, html, text };
    }

    case "verification_approved": {
      const exp = data.expiresAt || "1 month from activation";
      const subject = `Sha-Verse: ${plan} Activated on ${channel} (${receipt})`;
      const html = wrapHtmlEmail(
        `${plan} Is Now Active`,
        `<p>Hello ${esc(user)},</p>
         <p>Your payment (Receipt <strong>${esc(receipt)}</strong>) has been approved by App Admin. Your <strong>${esc(plan)}</strong> badge is now visible next to <strong>${esc(channel)}</strong>.</p>
         <p><strong>Active Until:</strong> ${esc(exp)}<br/>
         <strong>Daily Profile &amp; Channel Status:</strong> Up to ${esc(duration)} hours/day (cumulative IST, resets midnight IST)</p>
         <p style="font-size:12px;color:#475569;">Note: Paid verification allows status only on your own Profile Icon and Channel Profile Icon. App Logo Status is exclusively controlled by the official App Admin.</p>`,
        data.actionUrl,
        "Manage Your Status in Settings",
      );
      const text = `${plan} activated on ${channel} (Receipt ${receipt}). Active until ${exp}. Includes up to ${duration}h/day IST status on your own Profile & Channel Icons. App Logo Status is exclusively controlled by the official App Admin.`;
      return { templateKey, subject, html, text };
    }

    case "verification_rejected": {
      const reason = data.reason || "Payment details could not be verified.";
      const subject = `Sha-Verse: Verification Request Declined (${receipt})`;
      const html = wrapHtmlEmail(
        "Verification Request Declined",
        `<p>Hello ${esc(user)},</p>
         <p>Your request for <strong>${esc(plan)}</strong> (Receipt <strong>${esc(receipt)}</strong>) was declined by App Admin for the following reason:</p>
         <blockquote style="border-left:4px solid #dc2626;padding:12px 16px;background:#fef2f2;color:#991b1b;margin:16px 0;">${esc(reason)}</blockquote>
         <p>You may verify your details and submit again inside Account &amp; Settings.</p>`,
        data.actionUrl,
        "Review Payment Details",
      );
      const text = `Your ${plan} verification request (Receipt ${receipt}) was declined. Reason: ${reason}`;
      return { templateKey, subject, html, text };
    }

    case "promotion_request_submitted": {
      const subject = `Sha-Verse: ${duration}-Hour App Logo Promotion Submitted`;
      const html = wrapHtmlEmail(
        "App Logo Promotion Request Submitted",
        `<p>Hello ${esc(user)},</p>
         <p>Your <strong>${esc(duration)}-hour</strong> App Logo Status promotion <strong>&ldquo;${esc(promoTitle)}&rdquo;</strong> has been submitted for App Admin review.</p>
         <p>Your 1-per-billing-cycle quota will only be marked used once the promotion is approved and starts live.</p>`,
        data.actionUrl,
        "Track Promotion Queue",
      );
      const text = `Your ${duration}-hour App Logo promotion "${promoTitle}" was submitted for Admin review. Quota is consumed only when it goes live.`;
      return { templateKey, subject, html, text };
    }

    case "promotion_approved_scheduled": {
      const pos = data.queuePosition ?? 1;
      const startStr = data.scheduledStartAt || "shortly after the active slot ends";
      const endStr = data.scheduledEndAt || `${duration}h after start`;
      const subject = `Sha-Verse: Promotion Approved & Queued (Position #${pos})`;
      const html = wrapHtmlEmail(
        `Promotion Approved & Scheduled (#${pos})`,
        `<p>Hello ${esc(user)},</p>
         <p>Your <strong>${esc(duration)}-hour</strong> App Logo promotion <strong>&ldquo;${esc(promoTitle)}&rdquo;</strong> was approved!</p>
         <p>Another promotion is currently live on the App Logo, so your promotion is scheduled in the FIFO queue:</p>
         <p><strong>Queue Position:</strong> #${esc(pos)}<br/>
         <strong>Estimated Start:</strong> ${esc(startStr)}<br/>
         <strong>Estimated End:</strong> ${esc(endStr)}</p>`,
        data.actionUrl,
        "View Queue Window",
      );
      const text = `Promotion "${promoTitle}" approved! Queue #${pos}. Estimated start: ${startStr}, end: ${endStr}.`;
      return { templateKey, subject, html, text };
    }

    case "promotion_activated": {
      const exp = data.expiresAt || `${duration} hours from now`;
      const subject = `Sha-Verse: Your ${duration}-Hour App Logo Promotion Is Live`;
      const html = wrapHtmlEmail(
        "App Logo Status Promotion Is Now Live",
        `<p>Hello ${esc(user)},</p>
         <p>Your promotion <strong>&ldquo;${esc(promoTitle)}&rdquo;</strong> is now LIVE on the Sha-Verse App Logo for <strong>${esc(duration)} hours</strong>.</p>
         <p><strong>Runs Until:</strong> ${esc(exp)}</p>
         <p>When the timer finishes, the App Logo restores to normal automatically while your Verified Tick stays active until your monthly billing cycle ends.</p>`,
        data.actionUrl,
        "Open Bookshelf App Logo",
      );
      const text = `Your ${duration}h App Logo promotion "${promoTitle}" is live until ${exp}.`;
      return { templateKey, subject, html, text };
    }

    case "promotion_completed_expired": {
      const subject = `Sha-Verse: Your ${duration}-Hour App Logo Promotion Completed`;
      const html = wrapHtmlEmail(
        "App Logo Status Promotion Completed",
        `<p>Hello ${esc(user)},</p>
         <p>Your <strong>${esc(duration)}-hour</strong> App Logo promotion <strong>&ldquo;${esc(promoTitle)}&rdquo;</strong> has finished cleanly, and the App Logo status has restored.</p>
         <p>Your Verified Tick remains active on your channel for the rest of your monthly subscription period.</p>`,
        data.actionUrl,
        "View Subscription",
      );
      const text = `Your ${duration}h App Logo promotion "${promoTitle}" has completed. Your Verified Tick remains active until subscription expiry.`;
      return { templateKey, subject, html, text };
    }

    case "promotion_rejected": {
      const reason = data.reason || "Promotion content did not meet publishing guidelines.";
      const subject = `Sha-Verse: App Logo Promotion Declined`;
      const html = wrapHtmlEmail(
        "App Logo Promotion Request Declined",
        `<p>Hello ${esc(user)},</p>
         <p>Your App Logo promotion <strong>&ldquo;${esc(promoTitle)}&rdquo;</strong> was declined for the following reason:</p>
         <blockquote style="border-left:4px solid #dc2626;padding:12px 16px;background:#fef2f2;color:#991b1b;margin:16px 0;">${esc(reason)}</blockquote>
         <p>Because it never activated, your monthly promotion quota was <strong>NOT consumed</strong>. You can update and resubmit anytime while your subscription is active.</p>`,
        data.actionUrl,
        "Edit & Resubmit",
      );
      const text = `Promotion "${promoTitle}" declined. Reason: ${reason}. Your monthly quota was NOT consumed.`;
      return { templateKey, subject, html, text };
    }

    case "subscription_expiring_soon": {
      const exp = data.expiresAt || "within 72 hours";
      const subject = `Sha-Verse: Your ${plan} Subscription Expires Soon`;
      const html = wrapHtmlEmail(
        "Verification Subscription Renewal Reminder",
        `<p>Hello ${esc(user)},</p>
         <p>Your <strong>${esc(plan)}</strong> on <strong>${esc(channel)}</strong> will expire on <strong>${esc(exp)}</strong>.</p>
         <p>Renew in Account &amp; Settings before expiry to keep your Verified Tick continuously active and unlock your next monthly App Logo promotion.</p>`,
        data.actionUrl,
        "Renew Verification Plan",
      );
      const text = `Your ${plan} subscription expires on ${exp}. Renew inside Account & Settings to keep your badge active.`;
      return { templateKey, subject, html, text };
    }

    case "subscription_expired": {
      const exp = data.expiresAt || "today";
      const subject = `Sha-Verse: Your ${plan} Subscription Has Expired`;
      const html = wrapHtmlEmail(
        "Verification Subscription Expired",
        `<p>Hello ${esc(user)},</p>
         <p>Your 1-month <strong>${esc(plan)}</strong> subscription ended on <strong>${esc(exp)}</strong>, and your channel badge has been automatically removed.</p>
         <p>You can subscribe again anytime inside Account &amp; Settings.</p>`,
        data.actionUrl,
        "Resubscribe Anytime",
      );
      const text = `Your ${plan} subscription expired on ${exp} and your channel verification tick was removed.`;
      return { templateKey, subject, html, text };
    }

    case "refund_requested": {
      const reason = data.reason || "Refund approved by App Admin.";
      const subject = `Sha-Verse: Refund Initiated — Awaiting Bank Transfer (${receipt})`;
      const html = wrapHtmlEmail(
        "Refund Queued for Bank Transfer",
        `<p>Hello ${esc(user)},</p>
         <p>Your refund of <strong>₹${esc(amount)} INR</strong> for <strong>${esc(plan)}</strong> (Receipt: <strong>${esc(receipt)}</strong>) has been approved by App Admin and is queued for bank payout to your original payment bank account.</p>
         <p><strong>Reason:</strong> ${esc(reason)}</p>`,
        data.actionUrl,
        "Check Refund Status",
      );
      const text = `Refund of ₹${amount} INR for Receipt ${receipt} is queued for bank payout. Reason: ${reason}`;
      return { templateKey, subject, html, text };
    }

    case "refund_processed": {
      const reason = data.reason || "Refund transferred back to your source account.";
      const subject = `Sha-Verse: ₹${amount} Refund Sent (${receipt})`;
      const html = wrapHtmlEmail(
        "Refund Sent to Your Account",
        `<p>Hello ${esc(user)},</p>
         <p>Your refund of <strong>₹${esc(amount)} INR</strong> for <strong>${esc(plan)}</strong> (Receipt: <strong>${esc(receipt)}</strong>) has been sent back to your original payment method/bank account.</p>
         <p><strong>Refund Reference / UTR:</strong> ${esc(ref)}<br/>
         <strong>Note:</strong> ${esc(reason)}</p>`,
        data.actionUrl,
        "View Receipt & Refund Ref",
      );
      const text = `Refund of ₹${amount} INR sent for Receipt ${receipt}. Refund Ref/UTR: ${ref}.`;
      return { templateKey, subject, html, text };
    }
  }
}
