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
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
    const action = String(body.action || "subscribe");
    const siteUrl = (Deno.env.get("SITE_URL") || "https://www.leafandkernel.com").replace(/\/+$/, "");
    const fromEmail = Deno.env.get("GMAIL_USER_EMAIL") || "customercare@leafandkernel.com";

    if (action === "unsubscribe") {
      const token = String(body.token || "").trim();
      if (!UUID_RE.test(token)) {
        return new Response(JSON.stringify({ error: "Invalid unsubscribe link or token." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: sub, error: findErr } = await supabase
        .from("newsletter_subscribers")
        .select("id, email, status, is_active")
        .eq("unsubscribe_token", token)
        .maybeSingle();

      if (findErr || !sub) {
        return new Response(JSON.stringify({ error: "Subscription record not found." }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { error: updErr } = await supabase
        .from("newsletter_subscribers")
        .update({
          is_active: false,
          status: "unsubscribed",
          unsubscribed_at: new Date().toISOString(),
        })
        .eq("id", sub.id);

      if (updErr) {
        return new Response(JSON.stringify({ error: "Could not complete unsubscribe request." }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ ok: true, email: sub.email, status: "unsubscribed" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "subscribe") {
      if (String(body.website || "").trim().length > 0) {
        return new Response(JSON.stringify({ ok: true, subscribed: true }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const clientIp =
        req.headers.get("cf-connecting-ip") ||
        req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        "unknown";

      const { data: allowed } = await supabase.rpc("check_rate_limit", {
        p_key: `newsletter:${clientIp}`,
        p_max_requests: 8,
        p_window_seconds: 300,
      });

      if (allowed === false) {
        return new Response(
          JSON.stringify({ error: "Too many subscription requests. Please try again in a few minutes." }),
          { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const email = String(body.email || "").trim().toLowerCase();
      const source = String(body.source || "website_footer").slice(0, 64);

      if (!EMAIL_RE.test(email) || email.length > 254) {
        return new Response(JSON.stringify({ error: "Please enter a valid email address." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Check existing subscriber (case-insensitive)
      const { data: existing } = await supabase
        .from("newsletter_subscribers")
        .select("id, email, is_active, status, unsubscribe_token")
        .ilike("email", email)
        .maybeSingle();

      if (existing && existing.is_active && existing.status === "subscribed") {
        return new Response(JSON.stringify({ ok: true, alreadySubscribed: true, emailSent: false }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const token = existing?.unsubscribe_token || crypto.randomUUID();
      const nowIso = new Date().toISOString();

      if (existing) {
        const { error: reactivateErr } = await supabase
          .from("newsletter_subscribers")
          .update({
            is_active: true,
            status: "subscribed",
            confirmed_at: nowIso,
            unsubscribed_at: null,
            unsubscribe_token: token,
            source,
          })
          .eq("id", existing.id);

        if (reactivateErr) {
          return new Response(JSON.stringify({ error: "Could not reactivate subscription." }), {
            status: 500,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      } else {
        const { error: insertErr } = await supabase.from("newsletter_subscribers").insert({
          email,
          source,
          is_active: true,
          status: "subscribed",
          confirmed_at: nowIso,
          unsubscribe_token: token,
        });

        if (insertErr) {
          return new Response(JSON.stringify({ error: "Could not save subscription. Please try again." }), {
            status: 500,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }

      const unsubscribeUrl = `${siteUrl}/unsubscribe?token=${encodeURIComponent(token)}`;
      const welcomeHtml = `
        <div style="font-family:'Segoe UI',Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;color:#111827;">
          <div style="background:#163020;color:#ffffff;padding:24px;text-align:center;">
            <h1 style="margin:0;font-size:22px;">Welcome to Leaf &amp; Kernel</h1>
            <p style="margin:6px 0 0;font-size:13px;color:#d1fae5;">Pure Ayurvedic Superfoods &amp; Wellness Rituals</p>
          </div>
          <div style="padding:24px;font-size:14px;line-height:1.6;">
            <p>Thank you for joining the Leaf &amp; Kernel newsletter!</p>
            <p>You will receive Ayurvedic wellness guides, new launch announcements, and seasonal offers.</p>
            <div style="text-align:center;margin:22px 0;">
              <a href="${escapeHtml(siteUrl)}/shop" style="display:inline-block;background:#163020;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">
                Explore Superfoods
              </a>
            </div>
          </div>
          <div style="background:#f9fafb;padding:16px 24px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280;text-align:center;">
            <p style="margin:0;">Don't want these emails? <a href="${escapeHtml(unsubscribeUrl)}" style="color:#163020;">Unsubscribe anytime</a>.</p>
          </div>
        </div>`;

      const mailRes = await sendEmailViaConfiguredProvider({
        to: email,
        fromName: "Leaf & Kernel",
        fromEmail,
        subject: "Welcome to the Leaf & Kernel Wellness Family",
        html: welcomeHtml,
      });

      return new Response(
        JSON.stringify({
          ok: true,
          alreadySubscribed: false,
          reactivated: Boolean(existing),
          emailSent: mailRes.success,
          emailError: mailRes.success ? null : mailRes.error || "Email dispatch failed",
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(JSON.stringify({ error: "Unsupported action" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("[newsletter-action] Unexpected error:", err);
    return new Response(JSON.stringify({ error: err?.message || "Internal error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
