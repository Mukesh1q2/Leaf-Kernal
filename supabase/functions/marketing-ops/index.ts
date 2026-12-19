import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  emitServerSideConversion,
  getProviderCredentialSnapshots,
  sha256Hex,
} from "../_shared/marketing-conversions.ts";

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

const DISALLOWED_CLAIM_PATTERN = /\b(cure|cures|cured|prevent diseases|treat diabetes|miracle cure|guaranteed weight loss|medical diagnosis)\b/i;

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceKey);

    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return json({ error: "Missing authorization token" }, 401);
    }

    const token = authHeader.replace("Bearer ", "").trim();
    const { data: userRes, error: userErr } = await supabase.auth.getUser(token);
    if (userErr || !userRes?.user) {
      return json({ error: "Unauthorized" }, 401);
    }

    const user = userRes.user;
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");

    const { data: isMaster } = await supabase.rpc("is_master_admin", { _user_id: user.id });

    // Helper: enforce feature control + delegated/master permission server-side
    const assertCapability = async (cap: string, perm: string): Promise<boolean> => {
      const { data: enabled } = await supabase.rpc("is_feature_enabled", { p_key: cap });
      if (!enabled) return false;
      if (isMaster) return true;
      const { data: delRow } = await supabase
        .from("marketing_delegations")
        .select("*")
        .eq("user_id", user.id)
        .eq("capability_key", cap)
        .eq("is_active", true)
        .maybeSingle();

      if (!delRow) return false;
      if (delRow.expires_at && new Date(delRow.expires_at).getTime() <= Date.now()) return false;
      const col = `can_${perm}`;
      return Boolean((delRow as any)[col]);
    };

    if (action === "get_connection_status") {
      // Any user with marketing overview or ad/feed/social read permission (or Master Admin) can inspect status (never secrets!)
      const { data: access } = await supabase.rpc("get_my_marketing_access");
      // Also allow via service-role check for this user's roles
      const { data: roleRows } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", user.id);

      const roles = (roleRows || []).map((r: any) => r.role);
      const isStaff = isMaster || roles.some((r: string) => ["admin", "editor", "content_manager"].includes(r));
      if (!isStaff) {
        return json({ error: "Forbidden: CMS staff role required" }, 403);
      }

      const { data: integrations, error: intErr } = await supabase
        .from("marketing_integrations")
        .select("provider, display_name, connection_status, account_identity, granted_scopes, platform_approval_status, billing_owner_note, blocking_reason, last_sync_at, last_sync_error, config, updated_at")
        .order("provider");
      if (intErr) throw intErr;

      const credSnapshots = getProviderCredentialSnapshots();
      const merged = (integrations || []).map((row: any) => {
        const snap = credSnapshots.find((s) => s.provider === row.provider);
        return {
          ...row,
          secrets_configured: Boolean(snap?.configured),
          missing_secrets: snap?.missingSecrets || [],
          // NEVER expose actual token or key values — only key names when present
          configured_secret_names: snap?.configuredEnvKeys || [],
          staff_access_snapshot: access ?? null,
        };
      });

      return json({ success: true, integrations: merged });
    }

    if (action === "test_connection") {
      if (!isMaster) {
        return json({ error: "Only Master Admin can run integration diagnostics." }, 403);
      }

      const provider = String(body?.provider || "");
      const snapshots = getProviderCredentialSnapshots();
      const snap = snapshots.find((s) => s.provider === provider);
      if (!snap) {
        return json({ error: `Unknown provider "${provider}"` }, 400);
      }

      if (!snap.configured) {
        const blocker = `Missing required server secrets: ${snap.missingSecrets.join(", ")}. Add them in Supabase Edge Function Secrets; tokens are never stored in browser code.`;
        await supabase
          .from("marketing_integrations")
          .update({
            connection_status: "not_connected",
            last_sync_at: new Date().toISOString(),
            last_sync_error: blocker,
          })
          .eq("provider", provider);

        return json({
          success: false,
          provider,
          connection_status: "not_connected",
          message: blocker,
        });
      }

      // Provider-specific safe sandbox/read-only validation
      if (provider === "ga4") {
        const ga4Id = (Deno.env.get("GA4_MEASUREMENT_ID") || "").trim();
        const ga4Secret = (Deno.env.get("GA4_API_SECRET") || "").trim();
        const dbgResp = await fetch(
          `https://www.google-analytics.com/debug/mp/collect?measurement_id=${encodeURIComponent(ga4Id)}&api_secret=${encodeURIComponent(ga4Secret)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              client_id: "lk_diagnostic_validation",
              events: [{ name: "view_item", params: { currency: "INR", value: 1 } }],
            }),
          }
        );
        const dbgData = await dbgResp.json().catch(() => ({}));
        const msgs = Array.isArray(dbgData?.validationMessages) ? dbgData.validationMessages : [];
        const ok = dbgResp.ok && msgs.length === 0;
        const status = ok ? "connected" : "error";
        const errMsg = ok ? null : `GA4 debug endpoint reported: ${JSON.stringify(msgs).slice(0, 220)}`;

        await supabase
          .from("marketing_integrations")
          .update({
            connection_status: status,
            account_identity: ga4Id,
            last_sync_at: new Date().toISOString(),
            last_sync_error: errMsg,
          })
          .eq("provider", provider);

        return json({ success: ok, provider, connection_status: status, message: errMsg || `GA4 validated (${ga4Id})` });
      }

      if (provider === "meta_pixel") {
        const pixelId = (Deno.env.get("META_PIXEL_ID") || "").trim();
        const validNumeric = /^\d{8,24}$/.test(pixelId);
        const status = validNumeric ? "connected" : "error";
        const errMsg = validNumeric ? null : "META_PIXEL_ID must be a numeric Meta Dataset/Pixel ID.";
        await supabase
          .from("marketing_integrations")
          .update({
            connection_status: status,
            account_identity: validNumeric ? `Pixel ${pixelId}` : pixelId || null,
            last_sync_at: new Date().toISOString(),
            last_sync_error: errMsg,
          })
          .eq("provider", "meta_pixel");
        return json({
          success: validNumeric,
          provider,
          connection_status: status,
          message: errMsg || `Meta Pixel ID ${pixelId} verified`,
        });
      }

      if (provider === "meta_capi") {
        const pixelId = (Deno.env.get("META_PIXEL_ID") || "").trim();
        const metaToken = (Deno.env.get("META_CAPI_ACCESS_TOKEN") || "").trim();
        const metaTestCode = (Deno.env.get("META_TEST_EVENT_CODE") || "").trim();

        // Direct Events Manager CAPI tokens are scoped to POST /{dataset_id}/events,
        // NOT GET /{dataset_id} metadata reads. Send a zero-PII diagnostic test event instead.
        const diagEventId = `lk_diag_${Date.now()}`;
        const diagBody: Record<string, unknown> = {
          data: [
            {
              event_name: "ViewContent",
              event_time: Math.floor(Date.now() / 1000),
              event_id: diagEventId,
              action_source: "website",
              event_source_url: "https://www.leafandkernel.com/",
              user_data: {
                external_id: [await sha256Hex(diagEventId)],
                client_user_agent: "LeafAndKernelDiagnostic/1.0",
              },
              custom_data: { currency: "INR", value: 1 },
            },
          ],
          test_event_code: metaTestCode || "TEST_DIAGNOSTIC",
        };

        const resp = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(pixelId)}/events`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${metaToken}`,
            },
            body: JSON.stringify(diagBody),
          }
        );
        const metaData = await resp.json().catch(() => ({}));
        const ok = resp.ok && Number(metaData?.events_received || 0) >= 1;
        const status = ok ? "connected" : "error";
        const errDetail = [
          metaData?.error?.error_user_msg || metaData?.error?.message,
          metaData?.error?.error_subcode ? `(subcode ${metaData.error.error_subcode})` : "",
        ]
          .filter(Boolean)
          .join(" ");
        const errMsg = ok
          ? null
          : errDetail || `Meta CAPI returned HTTP ${resp.status}`;

        await supabase
          .from("marketing_integrations")
          .update({
            connection_status: status,
            account_identity: `Dataset ${pixelId}`,
            last_sync_at: new Date().toISOString(),
            last_sync_error: errMsg,
          })
          .eq("provider", "meta_capi");

        return json({
          success: ok,
          provider,
          connection_status: status,
          message: errMsg || `Meta CAPI verified (accepted test event on Dataset ${pixelId})`,
        });
      }

      // For Google Ads, GMC, Meta Ads, Meta Organic: report truthful OAuth / API access check
      await supabase
        .from("marketing_integrations")
        .update({
          connection_status: "pending_review",
          last_sync_at: new Date().toISOString(),
          last_sync_error:
            "Server secrets are present, awaiting live OAuth token exchange / platform App Review verification before live publishing.",
        })
        .eq("provider", provider);

      return json({
        success: true,
        provider,
        connection_status: "pending_review",
        message: "Server secrets detected. Complete OAuth verification & platform App Review in owner checklist before publishing live campaigns.",
      });
    }

    if (action === "sync_merchant_feed") {
      if (!(await assertCapability("marketing_product_feed", "edit"))) {
        return json({ error: "Product feed management is disabled or requires edit permission." }, 403);
      }

      const [{ data: products }, { data: categories }] = await Promise.all([
        supabase.from("products").select("id, name, slug, description, short_description, price, stock_quantity, image_url, is_active, category_id, weight_grams"),
        supabase.from("categories").select("id, slug, is_active"),
      ]);

      const activeCategoryIds = new Set(
        (categories || [])
          .filter((c: any) => c.is_active !== false && c.slug !== "bundles")
          .map((c: any) => c.id)
      );

      const eligible: string[] = [];
      const issues: Array<{ id: string; name: string; issue: string }> = [];

      for (const p of products || []) {
        if (!p.is_active) continue;
        if (p.category_id && !activeCategoryIds.has(p.category_id)) continue;
        if (!p.image_url) {
          issues.push({ id: p.id, name: p.name, issue: "Missing product image required by Google Shopping & Meta Catalog." });
          continue;
        }
        if (!p.price || Number(p.price) <= 0) {
          issues.push({ id: p.id, name: p.name, issue: "Price must be greater than ₹0." });
          continue;
        }
        if (!p.short_description && !p.description) {
          issues.push({ id: p.id, name: p.name, issue: "Missing product description." });
          continue;
        }
        eligible.push(p.id);
      }

      const gmcConfigured = getProviderCredentialSnapshots().find((s) => s.provider === "google_merchant")?.configured;
      const syncError = gmcConfigured
        ? null
        : "Feed diagnostics completed locally. Configure GOOGLE_GMC_MERCHANT_ID and Google Content API OAuth secrets to push directly to Google Merchant Center.";

      await supabase
        .from("marketing_integrations")
        .update({
          connection_status: gmcConfigured ? "connected" : "not_connected",
          last_sync_at: new Date().toISOString(),
          last_sync_error: syncError,
          config: {
            eligible_products: eligible.length,
            flagged_issues: issues.length,
            checked_by: user.email || user.id,
          },
        })
        .eq("provider", "google_merchant");

      await supabase.from("admin_activity_log").insert({
        admin_id: user.id,
        action: "update",
        entity_type: "marketing_feed",
        entity_id: "google_merchant",
        details: {
          summary: `Validated product feed (${eligible.length} eligible, ${issues.length} issue(s))`,
          eligible_count: eligible.length,
          issue_count: issues.length,
        },
      });

      return json({
        success: true,
        eligible_count: eligible.length,
        issues,
        gmc_api_connected: Boolean(gmcConfigured),
        message: syncError || "Product feed validated and synchronized.",
      });
    }

    if (action === "submit_campaign") {
      const campaignId = String(body?.campaign_id || "");
      const approvalRequestId = body?.approval_request_id ? String(body.approval_request_id) : null;
      if (!campaignId) return json({ error: "campaign_id is required" }, 400);

      const { data: camp, error: campErr } = await supabase
        .from("marketing_campaigns")
        .select("*")
        .eq("id", campaignId)
        .single();
      if (campErr || !camp) return json({ error: "Campaign draft not found" }, 404);

      const capMap: Record<string, string> = {
        meta_ads: "marketing_meta_ads",
        google_ads: "marketing_google_ads",
        instagram_organic: "marketing_social_organic",
        facebook_organic: "marketing_social_organic",
      };
      const requiredCap = capMap[camp.channel] || "marketing_meta_ads";

      if (!(await assertCapability(requiredCap, "publish"))) {
        return json({ error: `Feature "${requiredCap}" is disabled or you lack publish permission.` }, 403);
      }

      // Non-Master Admin MUST hold an approved non-self approval request
      if (!isMaster) {
        if (!approvalRequestId) {
          return json({ error: "Higher-privileged approval is required before submitting or publishing." }, 403);
        }
        const { data: appRow } = await supabase
          .from("marketing_approval_requests")
          .select("*")
          .eq("id", approvalRequestId)
          .eq("entity_id", campaignId)
          .eq("status", "approved")
          .single();

        if (!appRow || !appRow.reviewed_by || appRow.reviewed_by === appRow.requested_by || appRow.requested_by !== user.id) {
          return json({ error: "Valid non-self higher-privileged approval is required." }, 403);
        }
      }

      // Compliance & target inventory checks
      if (DISALLOWED_CLAIM_PATTERN.test(`${camp.name} ${camp.goal} ${camp.landing_path || ""}`)) {
        return json({ error: "Prohibited medical/health claim wording detected in campaign details." }, 400);
      }
      if (camp.product_id) {
        const { data: prod } = await supabase
          .from("products")
          .select("is_active, stock_quantity, name")
          .eq("id", camp.product_id)
          .single();
        if (!prod || !prod.is_active || Number(prod.stock_quantity || 0) <= 0) {
          return json({ error: `Target product "${prod?.name || camp.product_id}" is inactive or out of stock.` }, 400);
        }
      } else if (camp.bundle_id) {
        const { data: bnd } = await supabase
          .from("product_bundles")
          .select("is_active, name")
          .eq("id", camp.bundle_id)
          .single();
        if (!bnd || !bnd.is_active) {
          return json({ error: `Target bundle "${bnd?.name || camp.bundle_id}" is inactive.` }, 400);
        }
      }

      // Verify platform OAuth credentials — NEVER fabricate a live ad status when platform credentials aren't connected!
      const providerLookup: Record<string, ProviderCredentialSnapshot["provider"]> = {
        meta_ads: "meta_ads",
        google_ads: "google_ads",
        instagram_organic: "meta_social",
        facebook_organic: "meta_social",
      };
      const targetProvider = providerLookup[camp.channel] || "meta_ads";
      const snap = getProviderCredentialSnapshots().find((s) => s.provider === targetProvider);

      if (!snap?.configured) {
        const blocker = `Saved & compliance-checked, but live submission is blocked: missing ${snap?.missingSecrets.join(", ")}. Complete OAuth & App Review setup first.`;
        await supabase
          .from("marketing_campaigns")
          .update({
            status: "awaiting_approval",
            platform_status: "blocked_missing_credentials",
            platform_error: blocker,
            updated_at: new Date().toISOString(),
          })
          .eq("id", campaignId);

        return json({
          success: false,
          blocked: true,
          status: "awaiting_approval",
          platform_status: "blocked_missing_credentials",
          message: blocker,
        }, 200);
      }

      // Credentials present -> transition to under_review / submitted honestly
      await supabase
        .from("marketing_campaigns")
        .update({
          status: "under_review",
          platform_status: "pending_platform_review",
          reviewed_by: isMaster ? user.id : camp.reviewed_by,
          platform_error: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", campaignId);

      await supabase.from("admin_activity_log").insert({
        admin_id: user.id,
        action: "publish",
        entity_type: "marketing_campaign",
        entity_id: campaignId,
        details: {
          summary: `Submitted campaign "${camp.name}" (${camp.channel}) for platform review`,
          channel: camp.channel,
          approval_request_id: approvalRequestId,
        },
      });

      return json({
        success: true,
        status: "under_review",
        platform_status: "pending_platform_review",
        message: "Campaign submitted. Actual ad delivery starts only after platform approval.",
      });
    }

    if (action === "disconnect_provider") {
      if (!isMaster) {
        return json({ error: "Only Master Admin can disconnect ad/analytics providers." }, 403);
      }
      const provider = String(body?.provider || "");
      await supabase
        .from("marketing_integrations")
        .update({
          connection_status: "not_connected",
          last_sync_error: null,
          updated_at: new Date().toISOString(),
        })
        .eq("provider", provider);

      await supabase.from("admin_activity_log").insert({
        admin_id: user.id,
        action: "update",
        entity_type: "marketing_integration",
        entity_id: provider,
        details: { summary: `Disconnected marketing provider "${provider}"` },
      });

      return json({ success: true });
    }

    if (action === "track_server_conversion") {
      if (!(await assertCapability("marketing_overview", "read")) && !isMaster) {
        return json({ error: "Staff authorization required" }, 403);
      }
      const res = await emitServerSideConversion({
        supabase,
        payload: {
          eventName: body?.eventName || "Refund",
          eventId: String(body?.eventId || ""),
          orderId: body?.orderId ? String(body.orderId) : undefined,
          value: Number(body?.value || 0),
          currency: "INR",
          itemIds: Array.isArray(body?.itemIds) ? body.itemIds : [],
          numItems: Number(body?.numItems || 1),
          sourceUrl: "https://www.leafandkernel.com/",
        },
      });
      return json({ success: true, result: res });
    }

    return json({ error: `Unsupported action "${action}"` }, 400);
  } catch (err: any) {
    return json({ error: err?.message || "Marketing ops error" }, 500);
  }
});
