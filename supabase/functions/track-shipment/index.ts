import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { sendOrderLifecycleNotification } from "../_shared/order-notifications.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function mapBigshipStatus(statusOrTag?: string | null): string {
  if (!statusOrTag) return "placed";
  const s = statusOrTag.toLowerCase().trim();
  if (s.includes("rto") || s.includes("undelivered") || s.includes("lost") || s.includes("return")) return "returned";
  if (s.includes("delivered")) return "delivered";
  if (s.includes("out for delivery") || s.includes("out_for_delivery")) return "out_for_delivery";
  if (s.includes("delay") || s.includes("stuck") || s.includes("exception")) return "delayed";
  if (s.includes("in-transit") || s.includes("in transit") || s.includes("intransit") || s.includes("shipped") || s.includes("hub") || s.includes("picked")) return "shipped";
  if (s.includes("pickup") || s.includes("manifest") || s.includes("packed")) return "packed";
  return "placed";
}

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

    // Security check: mutating DB via sync=true requires authenticated staff role AND verified tracking_id ownership
    let assignedDeliveryAwb = "";
    let existingDeliveryStatus = "";

    if (syncToDb) {
      const authHeader = req.headers.get("Authorization");
      if (!authHeader) {
        return new Response(JSON.stringify({ success: false, error: "Authentication required to sync delivery state." }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const token = authHeader.replace("Bearer ", "");
      const { data: { user }, error: authErr } = await supabase.auth.getUser(token);
      if (authErr || !user) {
        return new Response(JSON.stringify({ success: false, error: "Invalid session token." }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: roles } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", user.id)
        .in("role", ["admin", "inventory_manager", "customer_support"]);

      if (!roles || roles.length === 0) {
        return new Response(JSON.stringify({ success: false, error: "Insufficient permissions to sync delivery state." }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (!orderId) {
        return new Response(JSON.stringify({ success: false, error: "order_id is required when sync=true." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: deliveryRow } = await supabase
        .from("deliveries")
        .select("tracking_id, status")
        .eq("order_id", orderId)
        .maybeSingle();

      if (!deliveryRow || !deliveryRow.tracking_id) {
        return new Response(JSON.stringify({ success: false, error: "Order does not have an assigned tracking number." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      assignedDeliveryAwb = deliveryRow.tracking_id;
      existingDeliveryStatus = deliveryRow.status || "";

      if (awb && awb.trim() !== assignedDeliveryAwb.trim()) {
        return new Response(JSON.stringify({ success: false, error: "AWB does not match the order's assigned tracking number." }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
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

    const bigshipUrl = `https://tracking.bigship.direct/api/show-tracking?track_segment=domestic&track_type=awb&track_value=${encodeURIComponent(awb)}`;
    const bigshipRes = await fetch(bigshipUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "LeafKernelEdgeFunction/1.0",
      },
    });

    if (bigshipRes.status === 404) {
      return new Response(
        JSON.stringify({ success: false, awb, error: "Shipment not found in Bigship system yet." }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (!bigshipRes.ok) {
      return new Response(
        JSON.stringify({ success: false, awb, error: `Bigship service error (HTTP ${bigshipRes.status}).` }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const payload = await bigshipRes.json();
    const data = payload?.data;

    if (!data) {
      return new Response(
        JSON.stringify({ success: false, awb, error: payload?.message || "Invalid response from Bigship tracking service." }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const checkpoints = Array.isArray(data.checkpoints) ? [...data.checkpoints] : [];
    checkpoints.sort((a: any, b: any) => {
      const timeA = new Date(a.checkpoint_time).getTime() || 0;
      const timeB = new Date(b.checkpoint_time).getTime() || 0;
      return timeB - timeA;
    });

    const latestCheckpoint = checkpoints[0];
    const rawStatus = data.tag || data.order_status || latestCheckpoint?.tag || "IN-TRANSIT";
    const mappedStatus = mapBigshipStatus(rawStatus);
    const estimatedDelivery = data.date_expected_delivery?.trim() || data.date_promised_delivery?.trim() || null;

    const result = {
      success: true,
      orderId: data.CustomGlobalOrderId || orderId || null,
      trackingNumber: data.tracking_number || awb,
      carrier: data.courier_name || "Bigship Express",
      courierImage: data.courier_image || null,
      rawStatus,
      mappedStatus,
      latestCheckpointTime: data.latest_checkpoint_time || latestCheckpoint?.checkpoint_time,
      estimatedDelivery,
      promisedDelivery: data.date_promised_delivery || null,
      lastScan: data.last_scan || null,
      currentLocation: latestCheckpoint?.location || null,
      latestMessage: latestCheckpoint?.message || data.order_status,
      checkpoints,
      directTrackingUrl: "https://app.bigship.direct/shipment-tracking",
    };

    if (syncToDb && orderId) {
      const timelineEntries = checkpoints.map((cp: any) => ({
        status: mapBigshipStatus(cp.tag || cp.order_status),
        timestamp: cp.checkpoint_time,
        location: cp.location,
        message: cp.message,
      }));

      const updateData: any = {
        carrier: result.carrier,
        status: result.mappedStatus,
        timeline: timelineEntries,
      };
      if (result.estimatedDelivery) {
        updateData.estimated_delivery = result.estimatedDelivery;
      }

      const { error: delUpdateErr } = await supabase
        .from("deliveries")
        .update(updateData)
        .eq("order_id", orderId);

      if (delUpdateErr) {
        return new Response(
          JSON.stringify({ success: false, error: delUpdateErr.message }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      if (result.mappedStatus === "delivered") {
        await supabase.from("orders").update({ status: "delivered" }).eq("id", orderId);
        if (existingDeliveryStatus !== "delivered") {
          await sendOrderLifecycleNotification({
            orderId,
            eventType: "customer_delivery_update",
            trackingId: result.trackingNumber,
            carrier: result.carrier,
            supabase,
          });
        }
      } else if (["shipped", "out_for_delivery"].includes(result.mappedStatus)) {
        const { data: o } = await supabase.from("orders").select("status").eq("id", orderId).maybeSingle();
        if (o && ["placed", "confirmed", "packed"].includes(o.status)) {
          await supabase.from("orders").update({ status: "shipped" }).eq("id", orderId);
        }
        if (!["shipped", "out_for_delivery", "delivered"].includes(existingDeliveryStatus)) {
          await sendOrderLifecycleNotification({
            orderId,
            eventType: "customer_shipping_update",
            trackingId: result.trackingNumber,
            carrier: result.carrier,
            supabase,
          });
        }
      }
    }

    return new Response(JSON.stringify(result), {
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
