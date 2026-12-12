import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendEmailViaConfiguredProvider } from "../_shared/order-notifications.ts";

const ALLOWED_ORIGINS = [
  "https://leafandkernel.com",
  "https://www.leafandkernel.com",
  "http://localhost:8080",
  "http://localhost:3000",
  "http://localhost:5173",
];

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function escapeHtml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("authorization") || "";
    const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!jwt) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const { data: userData, error: userErr } = await supabase.auth.getUser(jwt);
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: "Invalid session token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: roleRows } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userData.user.id);
    const roles = (roleRows || []).map((r: any) => r.role);
    const isAllowed =
      roles.includes("admin") ||
      roles.includes("customer_support") ||
      roles.includes("moderator");

    if (!isAllowed) {
      return new Response(JSON.stringify({ error: "Forbidden: insufficient role" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const inquiryId = String(body.inquiry_id || "").trim();
    const action = String(body.action || "send_reply");

    if (!inquiryId) {
      return new Response(JSON.stringify({ error: "inquiry_id is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: inquiry, error: fetchErr } = await supabase
      .from("contact_inquiries")
      .select("*")
      .eq("id", inquiryId)
      .single();

    if (fetchErr || !inquiry) {
      return new Response(JSON.stringify({ error: "Inquiry not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const fromEmail = Deno.env.get("GMAIL_USER_EMAIL") || "customercare@leafandkernel.com";
    const adminRecipient =
      Deno.env.get("ADMIN_NOTIFICATION_EMAIL") ||
      Deno.env.get("GMAIL_ADMIN_NOTIFICATION_EMAIL") ||
      fromEmail;
    const siteUrl = Deno.env.get("SITE_URL") || "https://www.leafandkernel.com";

    if (action === "retry_admin_alert") {
      const adminHtml = `
        <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e5e7eb;border-radius:10px;padding:20px;color:#111827;">
          <h2 style="margin:0 0 10px;color:#163020;">Contact Inquiry Alert (Retried)</h2>
          <p><strong>From:</strong> ${escapeHtml(inquiry.name)} (${escapeHtml(inquiry.email)})</p>
          <p><strong>Subject:</strong> ${escapeHtml(inquiry.subject)}</p>
          <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px;white-space:pre-line;margin:12px 0;">
            ${escapeHtml(inquiry.message)}
          </div>
          <p><a href="${escapeHtml(siteUrl)}/admin/inquiries">Open Admin Inquiries</a></p>
        </div>`;

      const res = await sendEmailViaConfiguredProvider({
        to: adminRecipient,
        fromName: "Leaf & Kernel Support",
        fromEmail,
        subject: `[Contact Us] ${String(inquiry.subject || "").slice(0, 90)}`,
        html: adminHtml,
      });

      await supabase
        .from("contact_inquiries")
        .update({
          email_status: res.success ? "sent" : "failed",
          email_error: res.success ? null : res.error || "Email dispatch failed",
          admin_notified_at: res.success ? new Date().toISOString() : inquiry.admin_notified_at,
        })
        .eq("id", inquiry.id);

      if (!res.success) {
        return new Response(JSON.stringify({ ok: false, error: res.error || "Retry failed" }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ ok: true, emailStatus: "sent" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "send_reply") {
      const replyMessage = String(body.reply_message || "").trim();
      const nextStatus = ["in_progress", "resolved"].includes(body.next_status)
        ? body.next_status
        : "in_progress";

      if (!replyMessage || replyMessage.length > 5000) {
        return new Response(JSON.stringify({ error: "Reply message is required (max 5000 chars)." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const replyHtml = `
        <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;color:#111827;">
          <div style="background:#163020;color:#ffffff;padding:18px 22px;">
            <h2 style="margin:0;font-size:18px;">Leaf &amp; Kernel Customer Care</h2>
          </div>
          <div style="padding:20px 22px;font-size:14px;line-height:1.6;">
            <p>Hi ${escapeHtml(inquiry.name)},</p>
            <div style="white-space:pre-line;margin:12px 0;">${escapeHtml(replyMessage)}</div>
            <hr style="border:none;border-top:1px solid #e5e7eb;margin:20px 0;" />
            <p style="font-size:12px;color:#6b7280;margin:0 0 6px;">Original inquiry (${escapeHtml(inquiry.subject)}):</p>
            <p style="font-size:12px;color:#6b7280;white-space:pre-line;margin:0;">${escapeHtml(inquiry.message)}</p>
          </div>
        </div>`;

      const sendRes = await sendEmailViaConfiguredProvider({
        to: inquiry.email,
        fromName: "Leaf & Kernel",
        fromEmail,
        subject: `Re: ${String(inquiry.subject || "Your Inquiry").slice(0, 90)}`,
        html: replyHtml,
      });

      if (!sendRes.success) {
        return new Response(
          JSON.stringify({ ok: false, error: sendRes.error || "Could not send reply email." }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      await supabase
        .from("contact_inquiries")
        .update({
          status: nextStatus,
          last_replied_at: new Date().toISOString(),
          last_reply_message: replyMessage,
          reply_count: Number(inquiry.reply_count || 0) + 1,
        })
        .eq("id", inquiry.id);

      return new Response(JSON.stringify({ ok: true, status: nextStatus, messageId: sendRes.messageId }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Unsupported action" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("[reply-contact-inquiry] Unexpected error:", err);
    return new Response(JSON.stringify({ error: err?.message || "Internal error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
