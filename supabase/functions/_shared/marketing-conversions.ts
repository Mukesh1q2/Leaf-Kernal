import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const PROHIBITED_QUIZ_OR_HEALTH_KEYS = new Set([
  "concerns",
  "quiz",
  "quiz_answers",
  "quizAnswers",
  "health_goal",
  "healthGoal",
  "wellness_goal",
  "wellnessGoal",
  "symptoms",
  "diagnosis",
  "condition",
  "medical_condition",
  "dob",
  "email",
  "phone",
  "address",
  "full_name",
  "pincode",
]);

export interface ServerConversionPayload {
  eventName: "Purchase" | "Refund" | "InitiateCheckout" | "AddToCart" | "ViewContent";
  eventId: string;
  orderId?: string;
  value?: number;
  currency?: string;
  itemIds?: string[];
  numItems?: number;
  sourceUrl?: string;
}

export interface ProviderCredentialSnapshot {
  provider:
    | "ga4"
    | "google_ads"
    | "google_merchant"
    | "meta_pixel"
    | "meta_capi"
    | "meta_ads"
    | "meta_social";
  configured: boolean;
  missingSecrets: string[];
  configuredEnvKeys: string[];
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value.trim().toLowerCase());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function sanitizeConversionCustomData(input: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input || {})) {
    const normalized = key.toLowerCase();
    if (
      PROHIBITED_QUIZ_OR_HEALTH_KEYS.has(key) ||
      PROHIBITED_QUIZ_OR_HEALTH_KEYS.has(normalized) ||
      normalized.includes("quiz") ||
      normalized.includes("health") ||
      normalized.includes("symptom") ||
      normalized.includes("email") ||
      normalized.includes("phone") ||
      normalized.includes("address")
    ) {
      continue;
    }
    safe[key] = val;
  }
  return safe;
}

export function getProviderCredentialSnapshots(): ProviderCredentialSnapshot[] {
  const check = (keys: string[]) => {
    const configuredEnvKeys = keys.filter((k) => Boolean((Deno.env.get(k) || "").trim()));
    const missingSecrets = keys.filter((k) => !(Deno.env.get(k) || "").trim());
    return {
      configured: missingSecrets.length === 0,
      missingSecrets,
      configuredEnvKeys,
    };
  };

  return [
    {
      provider: "ga4",
      ...check(["GA4_MEASUREMENT_ID", "GA4_API_SECRET"]),
    },
    {
      provider: "google_ads",
      ...check(["GOOGLE_ADS_DEVELOPER_TOKEN", "GOOGLE_ADS_CUSTOMER_ID", "GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_REFRESH_TOKEN"]),
    },
    {
      provider: "google_merchant",
      ...check(["GOOGLE_GMC_MERCHANT_ID", "GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_REFRESH_TOKEN"]),
    },
    {
      provider: "meta_pixel",
      ...check(["META_PIXEL_ID"]),
    },
    {
      provider: "meta_capi",
      ...check(["META_PIXEL_ID", "META_CAPI_ACCESS_TOKEN"]),
    },
    {
      provider: "meta_ads",
      ...check(["META_AD_ACCOUNT_ID", "META_SYSTEM_USER_TOKEN"]),
    },
    {
      provider: "meta_social",
      ...check(["META_PAGE_ID", "IG_BUSINESS_ACCOUNT_ID", "META_SYSTEM_USER_TOKEN"]),
    },
  ];
}

/**
 * Privacy-safe server-side conversion dispatcher (Meta CAPI + GA4 Measurement Protocol).
 * - Checks Feature Flags (`commerce_events`, `marketing_meta_ads`, `marketing_google_ads`)
 * - Never sends quiz answers, wellness goals, or customer PII to ad platforms
 * - Deduplicates via stable eventId (e.g. `lk_purchase_<order_id>`)
 */
export async function emitServerSideConversion(params: {
  supabase: ReturnType<typeof createClient>;
  payload: ServerConversionPayload;
}): Promise<{
  meta: { sent: boolean; skippedReason?: string; error?: string };
  ga4: { sent: boolean; skippedReason?: string; error?: string };
}> {
  const { supabase, payload } = params;
  const result = {
    meta: { sent: false } as { sent: boolean; skippedReason?: string; error?: string },
    ga4: { sent: false } as { sent: boolean; skippedReason?: string; error?: string },
  };

  if (!payload.eventId) {
    return {
      meta: { sent: false, skippedReason: "Missing eventId for deduplication" },
      ga4: { sent: false, skippedReason: "Missing eventId for deduplication" },
    };
  }

  // Check feature controls from DB safely
  const { data: flags } = await supabase
    .from("feature_flags")
    .select("key, is_enabled")
    .in("key", ["commerce_events", "marketing_meta_ads", "marketing_google_ads"]);

  const flagMap = new Map<string, boolean>((flags || []).map((f: any) => [f.key, Boolean(f.is_enabled)]));
  if (flagMap.get("commerce_events") === false) {
    return {
      meta: { sent: false, skippedReason: "commerce_events disabled in Feature Controls" },
      ga4: { sent: false, skippedReason: "commerce_events disabled in Feature Controls" },
    };
  }

  // Deduplicate using user_activity server marker if this eventId was already dispatched
  const dedupSession = `server_capi_${payload.eventId}`;
  const { data: alreadySent } = await supabase
    .from("user_activity")
    .select("id")
    .eq("session_id", dedupSession)
    .limit(1);

  if (alreadySent && alreadySent.length > 0) {
    return {
      meta: { sent: false, skippedReason: "Deduplicated: eventId already dispatched" },
      ga4: { sent: false, skippedReason: "Deduplicated: eventId already dispatched" },
    };
  }

  const safeCustomData = sanitizeConversionCustomData({
    currency: payload.currency || "INR",
    value: Number(payload.value || 0),
    content_ids: payload.itemIds || [],
    content_type: "product",
    num_items: Number(payload.numItems || 1),
    order_id: payload.orderId || undefined,
  });

  // 1. Meta Conversions API (server-side, zero PII / zero quiz data)
  const metaPixelId = (Deno.env.get("META_PIXEL_ID") || "").trim();
  const metaToken = (Deno.env.get("META_CAPI_ACCESS_TOKEN") || "").trim();
  const metaTestCode = (Deno.env.get("META_TEST_EVENT_CODE") || "").trim();

  if (flagMap.get("marketing_meta_ads") === false) {
    result.meta = { sent: false, skippedReason: "marketing_meta_ads disabled" };
  } else if (!metaPixelId || !metaToken) {
    result.meta = { sent: false, skippedReason: "META_PIXEL_ID or META_CAPI_ACCESS_TOKEN not configured" };
  } else {
    try {
      const capiBody: Record<string, unknown> = {
        data: [
          {
            event_name: payload.eventName,
            event_time: Math.floor(Date.now() / 1000),
            event_id: payload.eventId,
            action_source: "website",
            event_source_url: payload.sourceUrl || "https://www.leafandkernel.com/",
            // Non-PII minimal user_data required by Meta CAPI for action_source="website"
            // (hashed transaction ID only — never sends email/phone/address/quiz traits automatically)
            user_data: {
              external_id: [await sha256Hex(payload.orderId || payload.eventId)],
              client_user_agent: "LeafAndKernelServer/1.0",
            },
            custom_data: safeCustomData,
          },
        ],
      };
      if (metaTestCode) {
        capiBody.test_event_code = metaTestCode;
      }

      const resp = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(metaPixelId)}/events`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${metaToken}`,
        },
        body: JSON.stringify(capiBody),
      });

      if (!resp.ok) {
        const errText = await resp.text();
        result.meta = { sent: false, error: `Meta CAPI HTTP ${resp.status}: ${errText.slice(0, 180)}` };
      } else {
        result.meta = { sent: true };
      }
    } catch (err: any) {
      result.meta = { sent: false, error: err?.message || "Meta CAPI network failure" };
    }
  }

  // 2. GA4 Measurement Protocol (optional server verification)
  const ga4Id = (Deno.env.get("GA4_MEASUREMENT_ID") || "").trim();
  const ga4Secret = (Deno.env.get("GA4_API_SECRET") || "").trim();

  if (flagMap.get("marketing_google_ads") === false) {
    result.ga4 = { sent: false, skippedReason: "marketing_google_ads disabled" };
  } else if (!ga4Id || !ga4Secret) {
    result.ga4 = { sent: false, skippedReason: "GA4_MEASUREMENT_ID or GA4_API_SECRET not configured" };
  } else {
    try {
      const gaName = payload.eventName === "Purchase"
        ? "purchase"
        : payload.eventName === "Refund"
        ? "refund"
        : "checkout_progress";

      const gaResp = await fetch(
        `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(ga4Id)}&api_secret=${encodeURIComponent(ga4Secret)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            client_id: payload.orderId || payload.eventId,
            non_personalized_ads: true,
            events: [
              {
                name: gaName,
                params: {
                  transaction_id: payload.orderId || payload.eventId,
                  value: Number(payload.value || 0),
                  currency: payload.currency || "INR",
                  engagement_time_msec: 1,
                },
              },
            ],
          }),
        }
      );

      if (!gaResp.ok) {
        result.ga4 = { sent: false, error: `GA4 MP HTTP ${gaResp.status}` };
      } else {
        result.ga4 = { sent: true };
      }
    } catch (err: any) {
      result.ga4 = { sent: false, error: err?.message || "GA4 MP network failure" };
    }
  }

  // Record dedup marker if either server event succeeded
  if (result.meta.sent || result.ga4.sent) {
    await supabase.from("user_activity").insert({
      session_id: dedupSession,
      activity_type: "purchase",
      metadata: {
        server_dedup: true,
        event_id: payload.eventId,
        order_id: payload.orderId || null,
        meta_sent: result.meta.sent,
        ga4_sent: result.ga4.sent,
      },
    });
  }

  return result;
}
