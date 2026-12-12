import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { sendEmailViaConfiguredProvider } from "../_shared/order-notifications.ts";

function escapeHtml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function decodeBase64(b64: string): Uint8Array {
  const clean = b64.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Verifies Standard Webhooks signature used by Supabase Auth Send Email Hook.
 * Accepts secret formatted as `v1,whsec_<base64>`, `whsec_<base64>`, or raw base64.
 */
async function verifyStandardWebhookSignature(
  req: Request,
  rawBody: string,
  hookSecret: string
): Promise<boolean> {
  const msgId = req.headers.get("webhook-id") || "";
  const msgTimestamp = req.headers.get("webhook-timestamp") || "";
  const msgSignatures = req.headers.get("webhook-signature") || "";

  if (!msgId || !msgTimestamp || !msgSignatures) return false;

  const tsNum = Number(msgTimestamp);
  if (!Number.isFinite(tsNum)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > 300) return false;

  const strippedSecret = hookSecret
    .replace(/^v1,/, "")
    .replace(/^whsec_/, "")
    .trim();

  let secretBytes: Uint8Array;
  try {
    secretBytes = decodeBase64(strippedSecret);
  } catch {
    return false;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    secretBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signedPayload = new TextEncoder().encode(`${msgId}.${msgTimestamp}.${rawBody}`);
  const expectedSigBuf = await crypto.subtle.sign("HMAC", key, signedPayload);
  const expectedBytes = new Uint8Array(expectedSigBuf);

  const signatures = msgSignatures.split(" ");
  for (const entry of signatures) {
    const [version, sigB64] = entry.split(",");
    if (version === "v1" && sigB64) {
      try {
        const provided = decodeBase64(sigB64);
        if (timingSafeEqual(expectedBytes, provided)) {
          return true;
        }
      } catch {
        // Check next candidate signature
      }
    }
  }
  return false;
}

function buildAuthEmailTemplate(params: {
  actionType: string;
  verifyUrl: string;
  token?: string;
  fullName?: string;
  siteUrl: string;
}): { subject: string; html: string } {
  const { actionType, verifyUrl, token, fullName, siteUrl } = params;
  const safeName = escapeHtml(fullName || "Wellness Explorer");
  const safeVerifyUrl = escapeHtml(verifyUrl);
  const safeToken = token ? escapeHtml(token) : "";

  let heading = "Verify your Leaf & Kernel account";
  let subject = "Confirm your Leaf & Kernel account";
  let intro = "Welcome to Leaf & Kernel! Click the button below to confirm your email address and activate your account.";
  let ctaLabel = "Confirm Email Address";

  switch (actionType) {
    case "recovery":
      subject = "Reset your Leaf & Kernel password";
      heading = "Reset Your Password";
      intro = "We received a request to reset the password for your Leaf & Kernel account. Click the button below to choose a new password.";
      ctaLabel = "Reset Password";
      break;
    case "magiclink":
      subject = "Your Leaf & Kernel sign-in link";
      heading = "Sign in to Leaf & Kernel";
      intro = "Click the secure link below to sign in to your Leaf & Kernel account.";
      ctaLabel = "Sign In Now";
      break;
    case "email_change":
    case "email_change_new":
      subject = "Confirm your new Leaf & Kernel email address";
      heading = "Confirm Email Change";
      intro = "Please confirm your new email address for your Leaf & Kernel account.";
      ctaLabel = "Confirm New Email";
      break;
    case "invite":
      subject = "You have been invited to Leaf & Kernel";
      heading = "Accept Your Invitation";
      intro = "You have been invited to join Leaf & Kernel. Click below to finish setting up your account.";
      ctaLabel = "Accept Invitation";
      break;
    case "reauthentication":
      subject = "Your Leaf & Kernel security verification code";
      heading = "Confirm Action";
      intro = "Enter the verification code below to confirm this sensitive account action.";
      ctaLabel = "Continue";
      break;
  }

  const html = `
  <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;background:#ffffff;color:#111827;">
    <div style="background:#163020;padding:24px;text-align:center;color:#ffffff;">
      <h1 style="margin:0;font-size:22px;letter-spacing:0.3px;">Leaf &amp; Kernel</h1>
      <p style="margin:6px 0 0;font-size:13px;color:#d1fae5;">Pure Plant-Powered Ayurvedic Wellness</p>
    </div>
    <div style="padding:28px 24px;">
      <h2 style="margin:0 0 12px;font-size:20px;color:#163020;">${heading}</h2>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6;">Hi ${safeName},</p>
      <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#374151;">${intro}</p>
      ${verifyUrl ? `
      <div style="text-align:center;margin:24px 0;">
        <a href="${safeVerifyUrl}" style="display:inline-block;background:#163020;color:#ffffff;text-decoration:none;padding:13px 28px;border-radius:8px;font-weight:600;font-size:14px;">
          ${ctaLabel}
        </a>
      </div>` : ""}
      ${safeToken ? `
      <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:14px;text-align:center;margin:18px 0;">
        <p style="margin:0 0 6px;font-size:12px;color:#6b7280;text-transform:uppercase;letter-spacing:0.5px;">One-Time Verification Code</p>
        <p style="margin:0;font-size:22px;font-weight:700;letter-spacing:4px;font-family:monospace;color:#163020;">${safeToken}</p>
      </div>` : ""}
      ${verifyUrl ? `
      <p style="margin:18px 0 0;font-size:12px;color:#6b7280;line-height:1.5;word-break:break-all;">
        If the button does not open, paste this link into your browser:<br />
        <a href="${safeVerifyUrl}" style="color:#163020;">${safeVerifyUrl}</a>
      </p>` : ""}
    </div>
    <div style="background:#f9fafb;padding:16px 24px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;text-align:center;">
      <p style="margin:0;">Sent via customercare@leafandkernel.com · <a href="${escapeHtml(siteUrl)}" style="color:#163020;">${escapeHtml(siteUrl)}</a></p>
    </div>
  </div>`;

  return { subject, html };
}

serve(async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const rawBody = await req.text();
    const hookSecret = Deno.env.get("SEND_EMAIL_HOOK_SECRET");

    if (!hookSecret) {
      console.error("[auth-send-email] SEND_EMAIL_HOOK_SECRET is not configured");
      return new Response(JSON.stringify({ error: "Email hook secret not configured" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    const validSig = await verifyStandardWebhookSignature(req, rawBody, hookSecret);
    if (!validSig) {
      return new Response(JSON.stringify({ error: "Invalid webhook signature" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const payload = JSON.parse(rawBody);
    const user = payload?.user;
    const emailData = payload?.email_data;

    const toEmail = String(user?.email || "").trim();
    if (!toEmail || !emailData?.email_action_type) {
      return new Response(JSON.stringify({ error: "Missing recipient email or action type" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
    const siteUrl = (Deno.env.get("SITE_URL") || "https://www.leafandkernel.com").replace(/\/+$/, "");
    const fromEmail = Deno.env.get("GMAIL_USER_EMAIL") || "customercare@leafandkernel.com";

    const actionType = String(emailData.email_action_type);
    const tokenHash = String(emailData.token_hash || "");
    const token = String(emailData.token || "");
    const redirectTo = String(emailData.redirect_to || siteUrl);

    const verifyUrl =
      tokenHash && supabaseUrl
        ? `${supabaseUrl}/auth/v1/verify?token=${encodeURIComponent(tokenHash)}&type=${encodeURIComponent(actionType)}&redirect_to=${encodeURIComponent(redirectTo)}`
        : "";

    const { subject, html } = buildAuthEmailTemplate({
      actionType,
      verifyUrl,
      token,
      fullName: user?.user_metadata?.full_name,
      siteUrl,
    });

    const sendRes = await sendEmailViaConfiguredProvider({
      to: toEmail,
      fromName: "Leaf & Kernel",
      fromEmail,
      subject,
      html,
    });

    if (!sendRes.success) {
      console.error("[auth-send-email] Delivery failed:", sendRes.error);
      return new Response(
        JSON.stringify({ error: { http_code: 500, message: sendRes.error || "Email dispatch failed" } }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("[auth-send-email] Unexpected error:", err);
    return new Response(
      JSON.stringify({ error: { http_code: 500, message: err?.message || "Internal error" } }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
});
