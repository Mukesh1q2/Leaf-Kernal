import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { cancelOrderOnBigship } from "../_shared/bigship-client.ts";
import { sendOrderLifecycleNotification } from "../_shared/order-notifications.ts";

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

const VALID_ADMIN_TRANSITIONS: Record<string, string[]> = {
  pending: ["cancelled"],
  confirmed: ["shipped", "cancelled", "refunded"],
  shipped: ["delivered", "refunded"],
  delivered: ["refunded"],
  cancelled: [],
  refunded: [],
};

async function resolveCapturedPaymentId(
  storedRef: string | null | undefined,
  authHeader: string
): Promise<{ paymentId: string | null; error?: string }> {
  const ref = (storedRef || "").trim();
  if (!ref) {
    return { paymentId: null, error: "Order has no Razorpay payment or order reference." };
  }
  if (ref.startsWith("pay_")) {
    return { paymentId: ref };
  }
  if (ref.startsWith("order_")) {
    try {
      const res = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(ref)}/payments`, {
        headers: { Authorization: `Basic ${authHeader}` },
      });
      if (!res.ok) {
        return { paymentId: null, error: `Could not verify captured payment for Razorpay order ${ref}.` };
      }
      const data = await res.json();
      const captured = Array.isArray(data?.items)
        ? data.items.find((p: any) => p?.status === "captured") || data.items[0]
        : null;
      if (captured?.id) {
        return { paymentId: captured.id };
      }
      return { paymentId: null, error: "No captured payment found on Razorpay for this order." };
    } catch (err: any) {
      return { paymentId: null, error: err?.message || "Failed to look up Razorpay payment." };
    }
  }
  return { paymentId: null, error: `Unrecognized payment reference (${ref.slice(0, 12)}). Cannot issue Razorpay refund.` };
}

async function ensureOutboxRow(params: {
  supabase: any;
  orderId: string;
  notificationType:
    | "customer_shipping_update"
    | "customer_delivery_update"
    | "customer_cancellation"
    | "customer_refund";
  recipientEmail?: string;
}) {
  const { supabase, orderId, notificationType, recipientEmail } = params;
  await supabase.from("order_email_dispatches").upsert(
    {
      order_id: orderId,
      notification_type: notificationType,
      recipient_email: recipientEmail || "",
      status: "pending",
      provider: "gmail_api",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "order_id,notification_type", ignoreDuplicates: true }
  );
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const json = (payload: Record<string, unknown>, status = 200) =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Not authenticated" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceKey);

    const token = authHeader.replace("Bearer ", "");
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser(token);
    if (authErr || !user) return json({ error: "Invalid session token" }, 401);

    const { data: staffRows } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .in("role", ["admin", "customer_support"]);

    const roles = (staffRows || []).map((r: any) => r.role);
    const isAdmin = roles.includes("admin");
    const isSupport = roles.includes("customer_support");

    if (!isAdmin && !isSupport) {
      return json({ error: "Insufficient permissions" }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const action = body.action; // "update_status" | "refund_order"
    const orderId = String(body.order_id || "").trim();

    if (!orderId) return json({ error: "order_id is required" }, 400);

    const { data: order, error: orderErr } = await supabase
      .from("orders")
      .select("id, user_id, status, total, stripe_session_id, loyalty_points_redeemed, address_snapshot, refund_id")
      .eq("id", orderId)
      .maybeSingle();

    if (orderErr || !order) return json({ error: "Order not found" }, 404);

    if (action === "refund_order") {
      if (!isAdmin) {
        return json({ error: "Only Administrators can process Razorpay refunds." }, 403);
      }
      if (!["confirmed", "shipped", "delivered"].includes(order.status)) {
        return json(
          { error: `Cannot refund an order in "${order.status}" status. Only paid orders can be refunded.` },
          400
        );
      }

      const razorpayKeyId = Deno.env.get("RAZORPAY_KEY_ID");
      const razorpayKeySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
      if (!razorpayKeyId || !razorpayKeySecret) {
        return json({ error: "Razorpay API credentials are not configured on the server." }, 500);
      }

      const rzpAuth = btoa(`${razorpayKeyId}:${razorpayKeySecret}`);
      const paymentCheck = await resolveCapturedPaymentId(order.stripe_session_id, rzpAuth);
      if (!paymentCheck.paymentId) {
        return json({ error: paymentCheck.error || "Missing verified Razorpay payment ID." }, 400);
      }

      const reason = String(body.reason || "Admin-initiated full refund").trim();
      const paymentId = paymentCheck.paymentId;

      let refundId: string | null = null;
      let refundAmountInr = Number(order.total || 0);

      const refundRes = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Basic ${rzpAuth}`,
          },
          body: JSON.stringify({
            notes: {
              order_id: order.id,
              reason,
              initiated_by: user.id,
            },
          }),
        }
      );

      if (refundRes.ok) {
        const refundJson = await refundRes.json();
        refundId = refundJson?.id || null;
        if (refundJson?.amount) {
          refundAmountInr = Number(refundJson.amount) / 100;
        }
      } else {
        const errBody = await refundRes.json().catch(() => ({}));
        const errMsg = errBody?.error?.description || errBody?.error?.reason || `Razorpay error HTTP ${refundRes.status}`;

        // Verify whether Razorpay already refunded this payment earlier instead of masking errors
        if (String(errMsg).toLowerCase().includes("already been fully refunded")) {
          const checkRes = await fetch(
            `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refunds`,
            { headers: { Authorization: `Basic ${rzpAuth}` } }
          );
          if (checkRes.ok) {
            const listJson = await checkRes.json();
            const existingRefund = Array.isArray(listJson?.items) ? listJson.items[0] : null;
            if (existingRefund?.id) {
              refundId = existingRefund.id;
              if (existingRefund.amount) refundAmountInr = Number(existingRefund.amount) / 100;
            }
          }
        }

        if (!refundId) {
          return json({ error: `Razorpay refund failed: ${errMsg}` }, 502);
        }
      }

      const nowIso = new Date().toISOString();
      const { error: updErr } = await supabase
        .from("orders")
        .update({
          status: "refunded",
          stripe_session_id: paymentId,
          refund_id: refundId,
          refund_amount: refundAmountInr,
          refunded_at: nowIso,
          refund_reason: reason,
        })
        .eq("id", order.id);

      if (updErr) {
        return json(
          { error: `Gateway refund succeeded (${refundId}), but database update failed: ${updErr.message}`, refund_id: refundId },
          500
        );
      }

      // Sync delivery record status to returned (and auto-cancel Bigship shipment if not yet delivered)
      let bigshipCancel: any = null;
      if (order.status !== "delivered") {
        bigshipCancel = await cancelOrderOnBigship({
          supabase,
          orderId: order.id,
          actorUserId: user.id,
        });
      } else {
        await supabase
          .from("deliveries" as any)
          .update({ status: "returned", updated_at: nowIso })
          .eq("order_id", order.id);
      }

      // Idempotently restore redeemed loyalty points
      if (order.user_id && order.loyalty_points_redeemed && order.loyalty_points_redeemed > 0) {
        const { data: existingRestore } = await supabase
          .from("loyalty_points")
          .select("id")
          .eq("order_id", order.id)
          .eq("type", "adjust")
          .gt("points", 0)
          .maybeSingle();

        if (!existingRestore) {
          await supabase.from("loyalty_points").insert({
            user_id: order.user_id,
            points: order.loyalty_points_redeemed,
            type: "adjust",
            order_id: order.id,
            description: "Restored loyalty points after order refund",
          });
        }
      }

      await supabase.from("admin_activity_log").insert({
        admin_id: user.id,
        action: "refund",
        entity_type: "order",
        entity_id: order.id,
        details: { refund_id: refundId, payment_id: paymentId, amount: refundAmountInr, reason },
      });

      if (order.user_id) {
        await supabase.from("notifications").insert({
          user_id: order.user_id,
          type: "order",
          title: `Refund Issued (#${order.id.slice(0, 8).toUpperCase()})`,
          message: `Refund of ₹${refundAmountInr.toFixed(2)} (${refundId || "Razorpay"}) has been processed for your order.`,
          link: `/track/${order.id}`,
          metadata: { order_id: order.id, refund_id: refundId, refund_amount: refundAmountInr },
        });
      }

      const recipientEmail = (order.address_snapshot as any)?.email || undefined;
      await ensureOutboxRow({
        supabase,
        orderId: order.id,
        notificationType: "customer_refund",
        recipientEmail,
      });

      const emailResult = await sendOrderLifecycleNotification({
        orderId: order.id,
        eventType: "customer_refund",
        recipientEmail,
        refundAmount: refundAmountInr,
        reason,
        supabase,
      });

      return json({
        success: true,
        status: "refunded",
        refund_id: refundId,
        refund_amount: refundAmountInr,
        email_result: emailResult,
        bigship_cancel: bigshipCancel,
      });
    }

    if (action === "update_status") {
      const newStatus = String(body.new_status || "").trim();
      const allowedTargets = VALID_ADMIN_TRANSITIONS[order.status] || [];

      if (newStatus === "refunded") {
        return json({ error: "Use refund_order action to issue a server-side payment refund." }, 400);
      }
      if (!allowedTargets.includes(newStatus)) {
        return json(
          {
            error: `Invalid order status transition from "${order.status}" to "${newStatus}". Allowed: ${
              allowedTargets.length > 0 ? allowedTargets.join(", ") : "none"
            }.`,
          },
          400
        );
      }

      let trackingId = String(body.tracking_id || "").trim();
      let carrier = String(body.carrier || "").trim();
      const estimatedDelivery = String(body.estimated_delivery || "").trim() || null;

      if (newStatus === "shipped") {
        const { data: existingDelivery } = await supabase
          .from("deliveries" as any)
          .select("id, tracking_id, carrier, timeline")
          .eq("order_id", order.id)
          .maybeSingle();

        trackingId = trackingId || String(existingDelivery?.tracking_id || "").trim();
        carrier = carrier || String(existingDelivery?.carrier || "").trim();

        if (!trackingId || !carrier) {
          return json(
            { error: "Tracking number (AWB) and carrier name are required before marking an order shipped." },
            400
          );
        }

        const existingTimeline = Array.isArray(existingDelivery?.timeline) ? existingDelivery.timeline : [];
        const nextTimeline = [
          ...existingTimeline,
          {
            status: "shipped",
            timestamp: new Date().toISOString(),
            message: `Shipped via ${carrier} (Tracking ID: ${trackingId})`,
          },
        ];

        const deliveryPayload: Record<string, unknown> = {
          order_id: order.id,
          tracking_id: trackingId,
          carrier,
          status: "shipped",
          timeline: nextTimeline,
          updated_at: new Date().toISOString(),
        };
        if (estimatedDelivery) deliveryPayload.estimated_delivery = estimatedDelivery;

        if (existingDelivery?.id) {
          const { error: dErr } = await supabase
            .from("deliveries" as any)
            .update(deliveryPayload)
            .eq("id", existingDelivery.id);
          if (dErr) return json({ error: `Failed to save delivery details: ${dErr.message}` }, 400);
        } else {
          const { error: dErr } = await supabase.from("deliveries" as any).insert(deliveryPayload);
          if (dErr) return json({ error: `Failed to create delivery record: ${dErr.message}` }, 400);
        }
      } else if (newStatus === "delivered") {
        await supabase
          .from("deliveries" as any)
          .update({ status: "delivered", updated_at: new Date().toISOString() })
          .eq("order_id", order.id);
      }

      const { error: updErr } = await supabase
        .from("orders")
        .update({ status: newStatus, updated_at: new Date().toISOString() })
        .eq("id", order.id);

      if (updErr) {
        return json({ error: updErr.message || "Failed to update order status." }, 400);
      }

      let bigshipCancel: any = null;
      if (newStatus === "cancelled") {
        bigshipCancel = await cancelOrderOnBigship({
          supabase,
          orderId: order.id,
          actorUserId: user.id,
        });
      }

      await supabase.from("admin_activity_log").insert({
        admin_id: user.id,
        action: "update",
        entity_type: "order",
        entity_id: order.id,
        details: {
          from_status: order.status,
          to_status: newStatus,
          ...(trackingId ? { tracking_id: trackingId, carrier } : {}),
        },
      });

      const eventMap: Record<string, "customer_shipping_update" | "customer_delivery_update" | "customer_cancellation"> = {
        shipped: "customer_shipping_update",
        delivered: "customer_delivery_update",
        cancelled: "customer_cancellation",
      };

      let emailResult: any = null;
      const eventType = eventMap[newStatus];
      if (eventType && !(newStatus === "cancelled" && order.status === "pending")) {
        const recipientEmail = (order.address_snapshot as any)?.email || undefined;
        await ensureOutboxRow({
          supabase,
          orderId: order.id,
          notificationType: eventType,
          recipientEmail,
        });

        emailResult = await sendOrderLifecycleNotification({
          orderId: order.id,
          eventType,
          recipientEmail,
          trackingId: trackingId || null,
          carrier: carrier || null,
          reason: body.reason ? String(body.reason) : null,
          supabase,
        });
      }

      return json({
        success: true,
        status: newStatus,
        tracking_id: trackingId || null,
        carrier: carrier || null,
        email_result: emailResult,
        bigship_cancel: bigshipCancel,
      });
    }

    return json({ error: "Unsupported action" }, 400);
  } catch (err: any) {
    return json({ error: err?.message || "Internal server error" }, 500);
  }
});
