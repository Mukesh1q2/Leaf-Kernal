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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const body = await req.json();

    // Silent honeypot check for spam bots
    if (String(body.website || "").trim().length > 0) {
      return new Response(JSON.stringify({ ok: true, id: null, emailStatus: "sent" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const clientIp =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";

    const { data: allowed } = await supabase.rpc("check_rate_limit", {
      p_key: `contact:${clientIp}`,
      p_max_requests: 5,
      p_window_seconds: 300,
    });

    if (allowed === false) {
      return new Response(
        JSON.stringify({ error: "Too many messages sent recently. Please wait a few minutes before trying again." }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const name = String(body.name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const phone = String(body.phone || "").trim();
    const subject = String(body.subject || "").trim();
    const message = String(body.message || "").trim();

    if (!name || name.length > 120) {
      return new Response(JSON.stringify({ error: "Please enter a valid name (max 120 characters)." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!EMAIL_RE.test(email) || email.length > 254) {
      return new Response(JSON.stringify({ error: "Please enter a valid email address." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!subject || subject.length > 200) {
      return new Response(JSON.stringify({ error: "Please enter a subject (max 200 characters)." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!message || message.length > 5000) {
      return new Response(JSON.stringify({ error: "Please enter a message (max 5000 characters)." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const storedMessage = phone ? `Phone: ${phone}\n\n${message}` : message;

    // Persist inquiry BEFORE email dispatch so a mail failure never loses customer contact
    const { data: inserted, error: insertError } = await supabase
      .from("contact_inquiries")
      .insert({
        name,
        email,
        phone: phone || null,
        subject,
        message: storedMessage,
        status: "new",
        email_status: "pending",
      })
      .select("id, created_at")
      .single();

    if (insertError || !inserted) {
      console.error("[submit-contact-inquiry] DB insert error:", insertError);
      return new Response(JSON.stringify({ error: "Could not save your inquiry. Please try again." }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Create in-app notifications for support/admin staff
    const { data: staffRoles } = await supabase
      .from("user_roles")
      .select("user_id")
      .in("role", ["admin", "customer_support", "moderator"]);

    const staffIds = Array.from(new Set((staffRoles || []).map((r: any) => r.user_id).filter(Boolean)));
    if (staffIds.length > 0) {
      await supabase.from("notifications").insert(
        staffIds.map((uid) => ({
          user_id: uid,
          type: "contact_inquiry",
          title: `New Contact Inquiry: ${subject.slice(0, 60)}`,
          message: `From ${name} (${email})`,
          link: "/admin/inquiries",
          metadata: { inquiry_id: inserted.id },
        }))
      );
    }

    const fromEmail = Deno.env.get("GMAIL_USER_EMAIL") || "customercare@leafandkernel.com";
    const adminRecipient =
      Deno.env.get("ADMIN_NOTIFICATION_EMAIL") ||
      Deno.env.get("GMAIL_ADMIN_NOTIFICATION_EMAIL") ||
      fromEmail;
    const siteUrl = Deno.env.get("SITE_URL") || "https://www.leafandkernel.com";

    const adminHtml = `
      <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;color:#111827;">
        <div style="background:#163020;color:#ffffff;padding:18px 22px;">
          <h2 style="margin:0;font-size:18px;">New Customer Contact Inquiry</h2>
          <p style="margin:4px 0 0;font-size:12px;color:#d1fae5;">Inquiry ID: ${escapeHtml(inserted.id)}</p>
        </div>
        <div style="padding:20px 22px;font-size:14px;line-height:1.6;">
          <p style="margin:0 0 8px;"><strong>Name:</strong> ${escapeHtml(name)}</p>
          <p style="margin:0 0 8px;"><strong>Email:</strong> ${escapeHtml(email)}</p>
          ${phone ? `<p style="margin:0 0 8px;"><strong>Phone:</strong> ${escapeHtml(phone)}</p>` : ""}
          <p style="margin:0 0 12px;"><strong>Subject:</strong> ${escapeHtml(subject)}</p>
          <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:14px;white-space:pre-line;">
            ${escapeHtml(message)}
          </div>
          <p style="margin:18px 0 0;">
            <a href="${escapeHtml(siteUrl)}/admin/inquiries" style="display:inline-block;background:#163020;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-size:13px;font-weight:600;">
              View &amp; Reply in Admin CMS
            </a>
          </p>
        </div>
      </div>`;

    const customerAckHtml = `
      <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;color:#111827;">
        <div style="background:#163020;color:#ffffff;padding:18px 22px;">
          <h2 style="margin:0;font-size:18px;">We received your message</h2>
          <p style="margin:4px 0 0;font-size:12px;color:#d1fae5;">Leaf &amp; Kernel Customer Care</p>
        </div>
        <div style="padding:20px 22px;font-size:14px;line-height:1.6;">
          <p>Hi ${escapeHtml(name)},</p>
          <p>Thank you for contacting Leaf &amp; Kernel regarding <strong>${escapeHtml(subject)}</strong>. Our team will respond within 24 hours.</p>
          <p style="font-size:12px;color:#6b7280;">Reference ID: ${escapeHtml(inserted.id.slice(0, 8).toUpperCase())}</p>
        </div>
      </div>`;

    const [adminRes, custRes] = await Promise.all([
      sendEmailViaConfiguredProvider({
        to: adminRecipient,
        fromName: "Leaf & Kernel Support",
        fromEmail,
        subject: `[Contact Us] ${subject.slice(0, 90)}`,
        html: adminHtml,
      }),
      sendEmailViaConfiguredProvider({
        to: email,
        fromName: "Leaf & Kernel",
        fromEmail,
        subject: `We received your inquiry: ${subject.slice(0, 70)}`,
        html: customerAckHtml,
      }),
    ]);

    const emailStatus =
      adminRes.success && custRes.success
        ? "sent"
        : adminRes.success || custRes.success
        ? "partial"
        : "failed";

    const emailError = [
      !adminRes.success ? `Admin alert: ${adminRes.error || "failed"}` : null,
      !custRes.success ? `Customer ack: ${custRes.error || "failed"}` : null,
    ]
      .filter(Boolean)
      .join(" | ") || null;

    await supabase
      .from("contact_inquiries")
      .update({
        email_status: emailStatus,
        email_error: emailError,
        admin_notified_at: adminRes.success ? new Date().toISOString() : null,
      })
      .eq("id", inserted.id);

    return new Response(
      JSON.stringify({
        ok: true,
        id: inserted.id,
        emailStatus,
        adminNotified: adminRes.success,
        customerAcknowledged: custRes.success,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: any) {
    console.error("[submit-contact-inquiry] Unexpected error:", err);
    return new Response(JSON.stringify({ error: err?.message || "Internal error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
