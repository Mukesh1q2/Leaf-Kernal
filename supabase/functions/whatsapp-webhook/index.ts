import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  OFFICIAL_LINKS,
  buildHumanHandoffReply,
  buildWhatsAppSystemPrompt,
  evaluateMessageSafety,
  redactSensitiveCredentials,
  timingSafeEqualHex,
  verifyMetaWebhookSignature,
} from "../_shared/whatsapp-ai.ts";

function svc() {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );
}

const SETTINGS_KEYS = [
  "company_name",
  "store_name",
  "business_address",
  "gstin",
  "fssai_number",
  "contact_email",
  "support_phone",
  "free_shipping_threshold",
  "standard_shipping_fee",
  "cod_enabled",
  "cod_fee",
];

async function loadApprovedSettings(supabase: any): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const { data } = await supabase
    .from("site_settings")
    .select("key, value")
    .in("key", SETTINGS_KEYS);
  for (const row of data || []) {
    if (row.key && row.value !== null && row.value !== undefined) {
      out[row.key] = String(row.value).trim();
    }
  }
  return out;
}

const geminiTools = [
  {
    functionDeclarations: [
      {
        name: "search_products",
        description: "Search active Leaf & Kernel / UVEDIQ products. Returns live name, price, original_price, stock, weight_grams, short_description, ingredients, how_to_use, benefits, and official URL.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: { type: "STRING", description: "Product name, keyword, or format (powder, capsule, makhana, etc.)" },
          },
          required: ["query"],
        },
      },
      {
        name: "get_bundles",
        description: "Fetch currently active combo bundles, prices, included products, and official Bundles link.",
        parameters: {
          type: "OBJECT",
          properties: {},
        },
      },
      {
        name: "search_faqs",
        description: "Search active official FAQs about ordering, shipping, returns, and products.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: { type: "STRING", description: "Keyword to search in FAQ questions and answers" },
          },
          required: ["query"],
        },
      },
      {
        name: "request_human_handoff",
        description: "Trigger human support handoff when the customer asks for a person, has a complaint/payment/order investigation issue, or you cannot confirm an answer from approved sources.",
        parameters: {
          type: "OBJECT",
          properties: {
            reason: { type: "STRING", description: "Short reason for handoff" },
            summary: { type: "STRING", description: "Concise summary of what the customer asked" },
          },
          required: ["reason", "summary"],
        },
      },
    ],
  },
];

async function recordHumanHandoff(params: {
  supabase: any;
  conversationId: string;
  waId: string;
  profileName: string | null;
  reason: string;
  summary: string;
}): Promise<{ notified: boolean; inquiryId: string | null }> {
  const { supabase, conversationId, waId, profileName, reason, summary } = params;
  const safeSummary = redactSensitiveCredentials(summary).redacted.slice(0, 1000);
  let inquiryId: string | null = null;
  let notified = false;

  try {
    const { data: inq, error: inqErr } = await supabase
      .from("contact_inquiries")
      .insert({
        name: profileName || `WhatsApp User (${waId.slice(-4)})`,
        email: `whatsapp-${waId.slice(-6)}@handoff.local`,
        subject: `WhatsApp Handoff: ${reason}`.slice(0, 120),
        message: `[WhatsApp AI Handoff]\nWA ID: ${waId}\nReason: ${reason}\nSummary: ${safeSummary}`,
        status: "new",
      })
      .select("id")
      .single();

    if (!inqErr && inq?.id) {
      inquiryId = inq.id;
      notified = true;
    }
  } catch (err) {
    console.warn("[WHATSAPP] contact_inquiries handoff insert failed:", err);
  }

  // Also alert admin staff in-app if admin user_roles exist (never fail silently claiming success)
  if (!notified) {
    try {
      const { data: staff } = await supabase
        .from("user_roles")
        .select("user_id")
        .in("role", ["admin", "customer_support"]);
      if (staff && staff.length > 0) {
        const rows = staff.map((s: any) => ({
          user_id: s.user_id,
          type: "support",
          title: `WhatsApp Handoff (${waId.slice(-4)})`,
          message: `${reason}: ${safeSummary.slice(0, 180)}`,
          metadata: { wa_id: waId, conversation_id: conversationId },
        }));
        const { error: nErr } = await supabase.from("notifications").insert(rows);
        if (!nErr) notified = true;
      }
    } catch (err) {
      console.warn("[WHATSAPP] notifications fallback failed:", err);
    }
  }

  await supabase
    .from("whatsapp_conversations")
    .update({
      human_handoff_active: true,
      handoff_reason: reason,
      handoff_inquiry_id: inquiryId,
      handoff_triggered_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", conversationId);

  return { notified, inquiryId };
}

async function execTool(
  name: string,
  args: any,
  ctx: { supabase: any; conversationId: string; waId: string; profileName: string | null }
) {
  const { supabase } = ctx;
  if (name === "search_products") {
    const q = String(args?.query || "").trim();
    const query = supabase
      .from("products")
      .select("name, slug, price, original_price, stock_quantity, weight_grams, short_description, ingredients, how_to_use, benefits")
      .eq("is_active", true)
      .limit(8);

    const { data, error } = q
      ? await query.or(`name.ilike.%${q}%,short_description.ilike.%${q}%,ingredients.ilike.%${q}%`)
      : await query;

    if (error) return { error: error.message };
    const products = (data || []).map((p: any) => ({
      name: p.name,
      price_inr: p.price,
      original_price_inr: p.original_price,
      in_stock: Number(p.stock_quantity || 0) > 0,
      stock_quantity: Number(p.stock_quantity || 0),
      weight_grams: p.weight_grams,
      short_description: p.short_description,
      ingredients: p.ingredients,
      how_to_use: p.how_to_use,
      benefits: p.benefits,
      url: `https://www.leafandkernel.com/product/${p.slug}`,
    }));
    return { products };
  }

  if (name === "get_bundles") {
    const { data, error } = await supabase
      .from("product_bundles")
      .select("name, slug, description, bundle_price, original_total, bundle_items(quantity, products:product_id(name, is_active, stock_quantity))")
      .eq("is_active", true)
      .limit(10);
    if (error) return { error: error.message };
    return {
      page_url: OFFICIAL_LINKS.bundles,
      bundles: (data || []).map((b: any) => ({
        name: b.name,
        description: b.description,
        bundle_price_inr: b.bundle_price,
        original_total_inr: b.original_total,
        items: (b.bundle_items || []).map((bi: any) => ({
          quantity: bi.quantity,
          product: bi.products?.name || "Product",
          in_stock: Boolean(bi.products?.is_active) && Number(bi.products?.stock_quantity || 0) >= Number(bi.quantity || 1),
        })),
      })),
    };
  }

  if (name === "search_faqs") {
    const q = String(args?.query || "").trim();
    let req = supabase.from("faqs").select("question, answer, category").eq("is_active", true).limit(10);
    if (q) req = req.or(`question.ilike.%${q}%,answer.ilike.%${q}%`);
    const { data, error } = await req;
    if (error) return { error: error.message };
    return { page_url: OFFICIAL_LINKS.faq, faqs: data || [] };
  }

  if (name === "request_human_handoff") {
    const res = await recordHumanHandoff({
      supabase,
      conversationId: ctx.conversationId,
      waId: ctx.waId,
      profileName: ctx.profileName,
      reason: String(args?.reason || "assistant_escalation"),
      summary: String(args?.summary || "Customer requested human assistance."),
    });
    return {
      notified: res.notified,
      inquiry_id: res.inquiryId,
      contact_url: OFFICIAL_LINKS.contact,
    };
  }

  return { error: `Unknown tool: ${name}` };
}

async function sendWhatsAppText(to: string, body: string): Promise<{ sent: boolean; messageId?: string; error?: string }> {
  const token = (Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "").trim();
  const phoneNumberId = (Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "").trim();
  if (!token || !phoneNumberId) {
    return { sent: false, error: "WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID not configured." };
  }

  try {
    const resp = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "text",
          text: { preview_url: false, body: body.slice(0, 4096) },
        }),
      }
    );
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return { sent: false, error: data?.error?.message || `HTTP ${resp.status}` };
    }
    return { sent: true, messageId: data?.messages?.[0]?.id };
  } catch (err: any) {
    return { sent: false, error: err?.message || "WhatsApp Graph send error" };
  }
}

async function generateGeminiReply(params: {
  systemPrompt: string;
  history: Array<{ sender: string; body: string }>;
  ctx: { supabase: any; conversationId: string; waId: string; profileName: string | null };
}): Promise<string> {
  const GEMINI_API_KEY = (Deno.env.get("GEMINI_API_KEY") || "").trim();
  if (!GEMINI_API_KEY) {
    return `I'm Leaf & Kernel's automated assistant, and my AI service is temporarily unavailable. For reliable help right away, please visit ${OFFICIAL_LINKS.contact}`;
  }

  const contents: any[] = params.history.map((m) => ({
    role: m.sender === "customer" ? "user" : "model",
    parts: [{ text: m.body }],
  }));

  const candidateModels = [
    Deno.env.get("GEMINI_MODEL") || "gemini-3.1-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-3.8-flash",
  ].filter((v, i, a) => a.indexOf(v) === i);

  for (let round = 0; round < 4; round++) {
    let data: any = null;
    for (const model of candidateModels) {
      try {
        const resp = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(8000),
            body: JSON.stringify({
              system_instruction: { parts: [{ text: params.systemPrompt }] },
              contents,
              tools: geminiTools,
              generationConfig: {
                temperature: 0.25,
                maxOutputTokens: 512,
              },
            }),
          }
        );
        if (resp.ok) {
          data = await resp.json();
          break;
        }
      } catch (err) {
        console.warn(`[WHATSAPP] Gemini model ${model} error:`, err);
      }
    }

    if (!data) break;
    const parts = data.candidates?.[0]?.content?.parts || [];
    const fnCalls = parts.filter((p: any) => p.functionCall);
    if (fnCalls.length === 0) {
      const replyText = parts
        .filter((p: any) => typeof p.text === "string")
        .map((p: any) => p.text)
        .join("")
        .trim();
      if (replyText) return replyText;
      break;
    }

    contents.push({ role: "model", parts });
    const responseParts: any[] = [];
    for (const part of fnCalls) {
      const fc = part.functionCall;
      const toolOut = await execTool(fc.name, fc.args || {}, params.ctx);
      responseParts.push({
        functionResponse: {
          name: fc.name,
          response: toolOut,
        },
      });
    }
    contents.push({ role: "user", parts: responseParts });
  }

  return `I'm Leaf & Kernel's automated assistant. I can't confirm that answer reliably right now — please reach out to our team here: ${OFFICIAL_LINKS.contact}`;
}

serve(async (req) => {
  // 1. Meta Webhook Verification Handshake (GET)
  if (req.method === "GET") {
    const url = new URL(req.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token") || "";
    const challenge = url.searchParams.get("hub.challenge") || "";
    const expected = (Deno.env.get("WHATSAPP_VERIFY_TOKEN") || "").trim();

    if (mode === "subscribe" && expected && timingSafeEqualHex(token, expected)) {
      return new Response(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
    }
    return new Response("Forbidden", { status: 403 });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const rawBody = await req.text();
  const appSecret = (Deno.env.get("WHATSAPP_APP_SECRET") || "").trim();
  const sigHeader = req.headers.get("x-hub-signature-256");

  // Fail closed: require valid Meta X-Hub-Signature-256 HMAC verification
  if (!appSecret) {
    console.error("[WHATSAPP] WHATSAPP_APP_SECRET is not configured.");
    return new Response(JSON.stringify({ error: "Webhook secret not configured" }), { status: 503 });
  }
  const sigValid = await verifyMetaWebhookSignature(rawBody, sigHeader, appSecret);
  if (!sigValid) {
    return new Response(JSON.stringify({ error: "Invalid signature" }), { status: 401 });
  }

  let payload: any = {};
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), { status: 400 });
  }

  const supabase = svc();

  // Master Admin feature toggle check
  const { data: botEnabled } = await supabase.rpc("is_feature_enabled", { p_key: "whatsapp_ai_bot" });
  if (botEnabled === false) {
    return new Response(JSON.stringify({ received: true, skipped: "whatsapp_ai_bot disabled" }), { status: 200 });
  }

  const entries = Array.isArray(payload?.entry) ? payload.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value;
      const messages = Array.isArray(value?.messages) ? value.messages : [];
      const contacts = Array.isArray(value?.contacts) ? value.contacts : [];
      if (messages.length === 0) continue;

      for (const msg of messages) {
        const waId = String(msg?.from || "").trim();
        const waMsgId = String(msg?.id || "").trim();
        if (!waId || !waMsgId) continue;

        const profileName = contacts.find((c: any) => c?.wa_id === waId)?.profile?.name || null;
        const incomingText =
          msg?.type === "text"
            ? String(msg?.text?.body || "").trim()
            : msg?.type === "button"
            ? String(msg?.button?.text || "").trim()
            : msg?.type === "interactive"
            ? String(msg?.interactive?.button_reply?.title || msg?.interactive?.list_reply?.title || "").trim()
            : "";

        // Rate limit per WhatsApp sender (prevent spam / quota burn)
        try {
          const { data: allowed } = await supabase.rpc("check_rate_limit", {
            p_key: `wa:${waId}`,
            p_max_requests: 15,
            p_window_seconds: 60,
          });
          if (allowed === false) continue;
        } catch {
          // continue safely if RPC missing
        }

        // Upsert isolated per-customer conversation
        const { data: conv } = await supabase
          .from("whatsapp_conversations")
          .upsert(
            {
              wa_id: waId,
              profile_name: profileName,
              last_customer_message_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
            { onConflict: "wa_id" }
          )
          .select("*")
          .single();

        if (!conv) continue;

        // Idempotency: insert inbound message (unique wa_message_id skips Meta retries!)
        const safety = evaluateMessageSafety(incomingText);
        const textToStore =
          safety.action === "credential_warning"
            ? safety.redactedText
            : incomingText || `[Unsupported message type: ${msg?.type || "unknown"}]`;

        const { error: dupErr } = await supabase.from("whatsapp_messages").insert({
          conversation_id: conv.id,
          wa_message_id: waMsgId,
          direction: "inbound",
          sender: "customer",
          body: textToStore,
          metadata: { msg_type: msg?.type || "unknown" },
        });
        if (dupErr) {
          // Duplicate webhook delivery — skip double-reply
          continue;
        }

        // If a human agent currently owns this conversation, stay silent so we don't interrupt
        if (conv.human_handoff_active && safety.action !== "emergency" && safety.action !== "credential_warning") {
          continue;
        }

        let replyText = "";

        if (!incomingText) {
          replyText = `I'm Leaf & Kernel's automated assistant. I can read text messages best! Please type your question about our products, bundles, shipping, or returns, or visit ${OFFICIAL_LINKS.contact} for direct support.`;
        } else if (safety.action === "credential_warning" || safety.action === "emergency") {
          replyText = safety.reply;
        } else if (safety.action === "medical_handoff") {
          await recordHumanHandoff({
            supabase,
            conversationId: conv.id,
            waId,
            profileName,
            reason: safety.reason,
            summary: textToStore.slice(0, 180),
          });
          replyText = safety.reply;
        } else if (safety.action === "human_handoff") {
          const handoff = await recordHumanHandoff({
            supabase,
            conversationId: conv.id,
            waId,
            profileName,
            reason: safety.reason,
            summary: safety.summary,
          });
          replyText = buildHumanHandoffReply({
            language: safety.language,
            summary: safety.summary,
            handoffSaved: handoff.notified,
          });
        } else {
          // Normal approved-source Gemini support turn (strictly scoped to this conversation_id!)
          const [{ data: histRows }, settings] = await Promise.all([
            supabase
              .from("whatsapp_messages")
              .select("sender, body")
              .eq("conversation_id", conv.id)
              .order("created_at", { ascending: false })
              .limit(12),
            loadApprovedSettings(supabase),
          ]);

          const orderedHistory = (histRows || []).reverse();
          const systemPrompt = buildWhatsAppSystemPrompt(settings);

          replyText = await generateGeminiReply({
            systemPrompt,
            history: orderedHistory,
            ctx: { supabase, conversationId: conv.id, waId, profileName },
          });
        }

        if (replyText) {
          const sendRes = await sendWhatsAppText(waId, replyText);
          await supabase.from("whatsapp_messages").insert({
            conversation_id: conv.id,
            wa_message_id: sendRes.messageId || null,
            direction: "outbound",
            sender: "bot",
            body: replyText,
            metadata: {
              sent: sendRes.sent,
              error: sendRes.error || null,
              safety_action: safety.action,
            },
          });
        }
      }
    }
  }

  return new Response(JSON.stringify({ received: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
