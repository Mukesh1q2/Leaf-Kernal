import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  fetchLiveBigshipTracking,
  persistLiveBigshipTracking,
} from "../_shared/bigship-tracking-sync.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    let awb = "";
    let orderId = "";
    let syncToDb = false;

    if (req.method === "GET") {
      const url = new URL(req.url);
      awb = url.searchParams.get("awb") || url.searchParams.get("tracking_id") || "";
      orderId = url.searchParams.get("order_id") || "";
      syncToDb = url.searchParams.get("sync") === "true";
    } else if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      awb = body.awb || body.tracking_id || "";
      orderId = body.order_id || "";
      syncToDb = Boolean(body.sync);
    }

    // Security check: mutating DB via sync=true requires authenticated staff role OR verified order owner,
    // and always resolves the authoritative tracking_id from DB so clients cannot spoof AWBs.
    let existingDeliveryStatus = "";

    if (syncToDb) {
      const authHeader = req.headers.get("Authorization");
      if (!authHeader) {
        return new Response(
          JSON.stringify({ success: false, error: "Authentication required to sync delivery state." }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const token = authHeader.replace("Bearer ", "").trim();
      const {
        data: { user },
        error: authErr,
      } = await supabase.auth.getUser(token);
      if (authErr || !user) {
        return new Response(
          JSON.stringify({ success: false, error: "Invalid session token." }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (!orderId) {
        return new Response(
          JSON.stringify({ success: false, error: "order_id is required when sync=true." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const [{ data: roles }, { data: orderRow }, { data: deliveryRow }] = await Promise.all([
        supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", user.id)
          .in("role", ["admin", "inventory_manager", "customer_support"]),
        supabase.from("orders").select("user_id, status").eq("id", orderId).maybeSingle(),
        supabase.from("deliveries").select("tracking_id, status").eq("order_id", orderId).maybeSingle(),
      ]);

      const isStaff = Boolean(roles && roles.length > 0);
      const isOrderOwner = Boolean(orderRow?.user_id && orderRow.user_id === user.id);

      if (!isStaff && !isOrderOwner) {
        return new Response(
          JSON.stringify({ success: false, error: "Insufficient permissions to sync delivery state." }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (!deliveryRow || !deliveryRow.tracking_id) {
        return new Response(
          JSON.stringify({ success: false, error: "Order does not have an assigned tracking number." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const assignedDeliveryAwb = String(deliveryRow.tracking_id).trim();
      existingDeliveryStatus = deliveryRow.status || "";

      if (awb && awb.trim() !== assignedDeliveryAwb) {
        return new Response(
          JSON.stringify({ success: false, error: "AWB does not match the order's assigned tracking number." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      awb = assignedDeliveryAwb;
    }

    if (!awb) {
      return new Response(
        JSON.stringify({
          success: false,
          error: "Either AWB (tracking_id) or authenticated order_id with an assigned tracking_id must be provided.",
        }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const trackingRes = await fetchLiveBigshipTracking(awb, orderId || null);
    if (!trackingRes.success) {
      return new Response(
        JSON.stringify({ success: false, awb, error: trackingRes.error }),
        { status: trackingRes.statusCode, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (syncToDb && orderId) {
      const persistRes = await persistLiveBigshipTracking({
        supabase,
        orderId,
        trackingResult: trackingRes,
        existingDeliveryStatus,
      });
      if (!persistRes.ok) {
        return new Response(
          JSON.stringify({ success: false, error: persistRes.error || "Failed to persist delivery state." }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    return new Response(JSON.stringify(trackingRes), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: any) {
    return new Response(
      JSON.stringify({ success: false, error: error?.message || "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
