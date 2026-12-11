import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  processOrderEmailNotifications,
  sendOrderLifecycleNotification,
} from "../_shared/order-notifications.ts";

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

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Not authenticated" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceKey);

    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authErr } = await supabase.auth.getUser(token);
    if (authErr || !user) {
      return new Response(JSON.stringify({ error: "Invalid session token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: staffRoles } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .in("role", ["admin", "customer_support", "inventory_manager"]);

    if (!staffRoles || staffRoles.length === 0) {
      return new Response(JSON.stringify({ error: "Insufficient permissions" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => ({}));
    const orderId = body.order_id;
    const action = body.action; // 'retry_confirmation' | 'lifecycle_email' | 'retry_order_emails'

    if (!orderId) {
      return new Response(JSON.stringify({ error: "order_id is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "retry_order_emails") {
      const targetType = body.notification_type ? String(body.notification_type) : null;
      const [{ data: orderRow }, { data: deliveryRow }, { data: dispatches }] = await Promise.all([
        supabase
          .from("orders")
          .select("id, status, total, stripe_session_id, address_snapshot, refund_reason, refund_amount")
          .eq("id", orderId)
          .maybeSingle(),
        supabase
          .from("deliveries" as any)
          .select("tracking_id, carrier")
          .eq("order_id", orderId)
          .maybeSingle(),
        supabase
          .from("order_email_dispatches")
          .select("notification_type, status")
          .eq("order_id", orderId),
      ]);

      if (!orderRow) {
        return new Response(JSON.stringify({ error: "Order not found" }), {
          status: 404,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const recipientEmail = (orderRow.address_snapshot as any)?.email;
      const results: Record<string, any> = {};

      const needsConfirmationRetry =
        (!targetType ||
          targetType === "customer_confirmation" ||
          targetType === "admin_notification") &&
        orderRow.status !== "pending";

      if (needsConfirmationRetry) {
        const batch = await processOrderEmailNotifications({
          orderId,
          recipientEmail,
          paymentId: orderRow.stripe_session_id || "Verified",
          supabase,
        });
        results.customer_confirmation = batch.customer;
        results.admin_notification = batch.admin;
      }

      const lifecycleTypes = (dispatches || [])
        .filter((d: any) =>
          [
            "customer_shipping_update",
            "customer_delivery_update",
            "customer_cancellation",
            "customer_refund",
          ].includes(d.notification_type)
        )
        .filter((d: any) => (targetType ? d.notification_type === targetType : d.status !== "sent"))
        .map((d: any) => d.notification_type);

      if (
        targetType &&
        [
          "customer_shipping_update",
          "customer_delivery_update",
          "customer_cancellation",
          "customer_refund",
        ].includes(targetType) &&
        !lifecycleTypes.includes(targetType)
      ) {
        lifecycleTypes.push(targetType);
      }

      for (const notifType of lifecycleTypes) {
        results[notifType] = await sendOrderLifecycleNotification({
          orderId,
          eventType: notifType,
          recipientEmail,
          trackingId: deliveryRow?.tracking_id || body.tracking_id || null,
          carrier: deliveryRow?.carrier || body.carrier || null,
          reason: orderRow.refund_reason || body.reason || null,
          refundAmount:
            orderRow.refund_amount != null
              ? Number(orderRow.refund_amount)
              : Number(orderRow.total || 0),
          supabase,
        });
      }

      const hasFailure = Object.values(results).some((r: any) => r?.status === "failed");
      return new Response(JSON.stringify({ success: !hasFailure, results }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "retry_confirmation") {
      const { data: orderRow } = await supabase
        .from("orders")
        .select("stripe_session_id, address_snapshot")
        .eq("id", orderId)
        .maybeSingle();

      const results = await processOrderEmailNotifications({
        orderId,
        recipientEmail: (orderRow?.address_snapshot as any)?.email,
        paymentId: orderRow?.stripe_session_id || "Verified",
        supabase,
      });

      return new Response(JSON.stringify({ success: true, result: results, results }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "lifecycle_email") {
      const eventType = body.event_type;
      const allowed = [
        "customer_shipping_update",
        "customer_delivery_update",
        "customer_cancellation",
        "customer_refund",
      ];
      if (!allowed.includes(eventType)) {
        return new Response(JSON.stringify({ error: "Unsupported lifecycle event_type" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const result = await sendOrderLifecycleNotification({
        orderId,
        eventType,
        trackingId: body.tracking_id || null,
        carrier: body.carrier || null,
        reason: body.reason || null,
        refundAmount: body.refund_amount != null ? Number(body.refund_amount) : null,
        supabase,
      });

      return new Response(JSON.stringify({ success: result.status === "sent" || result.status === "skipped", result }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Invalid action" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message || "Internal server error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
