import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  fetchLiveBigshipTracking,
  persistLiveBigshipTracking,
} from "../_shared/bigship-tracking-sync.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

const ACTIVE_DELIVERY_STAGES = ["placed", "packed", "shipped", "out_for_delivery", "delayed"];

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const cronSecret = Deno.env.get("CRON_SECRET") || "";
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const xCronSecret = (req.headers.get("x-cron-secret") || "").trim();

    let authorized =
      (Boolean(serviceRoleKey) && token === serviceRoleKey) ||
      (Boolean(cronSecret) && (xCronSecret === cronSecret || token === cronSecret));

    if (!authorized && token) {
      const {
        data: { user },
        error: authErr,
      } = await supabase.auth.getUser(token);
      if (!authErr && user) {
        const { data: roles } = await supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", user.id)
          .in("role", ["admin", "inventory_manager", "customer_support"]);
        if (roles && roles.length > 0) {
          authorized = true;
        }
      }
    }

    if (!authorized) {
      return json({ success: false, error: "Unauthorized" }, 401);
    }

    let limit = 40;
    if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const parsedLimit = Number(body?.limit);
      if (Number.isFinite(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 100) {
        limit = Math.round(parsedLimit);
      }
    }

    // Fetch active Bigship shipments oldest-updated first so every order progresses smoothly
    const { data: activeRows, error: queryErr } = await supabase
      .from("deliveries")
      .select("order_id, tracking_id, status, bigship_sync_status, orders!inner(id, status)")
      .not("tracking_id", "is", null)
      .neq("tracking_id", "")
      .in("status", ACTIVE_DELIVERY_STAGES)
      .neq("bigship_sync_status", "cancelled")
      .not("orders.status", "in", "(pending,cancelled,refunded)")
      .order("updated_at", { ascending: true })
      .limit(limit);

    if (queryErr) {
      return json({ success: false, error: queryErr.message }, 500);
    }

    const targets = activeRows || [];
    if (targets.length === 0) {
      return json({
        success: true,
        total: 0,
        synced: 0,
        notFound: 0,
        failed: 0,
        results: [],
      });
    }

    let synced = 0;
    let notFound = 0;
    let failed = 0;
    const results: Array<{ orderId: string; awb: string; status: string; error?: string }> = [];

    for (let i = 0; i < targets.length; i += 4) {
      const batch = targets.slice(i, i + 4);
      const batchOutcomes = await Promise.allSettled(
        batch.map(async (row: any) => {
          const awb = String(row.tracking_id || "").trim();
          const orderId = String(row.order_id);
          const trackingRes = await fetchLiveBigshipTracking(awb, orderId);

          if (!trackingRes.success) {
            if (trackingRes.statusCode === 404) {
              notFound++;
              return { orderId, awb, status: "awaiting_carrier_scan", error: trackingRes.error };
            }
            failed++;
            return { orderId, awb, status: "failed", error: trackingRes.error };
          }

          const saved = await persistLiveBigshipTracking({
            supabase,
            orderId,
            trackingResult: trackingRes,
            existingDeliveryStatus: row.status,
          });

          if (!saved.ok) {
            failed++;
            return { orderId, awb, status: "db_error", error: saved.error };
          }

          synced++;
          return { orderId, awb, status: trackingRes.mappedStatus };
        })
      );

      for (const outcome of batchOutcomes) {
        if (outcome.status === "fulfilled") {
          results.push(outcome.value);
        } else {
          failed++;
        }
      }
    }

    return json({
      success: true,
      total: targets.length,
      synced,
      notFound,
      failed,
      results,
    });
  } catch (err: any) {
    console.error("[sync-bigship-deliveries]", err);
    return json({ success: false, error: err?.message || "Internal server error" }, 500);
  }
});
