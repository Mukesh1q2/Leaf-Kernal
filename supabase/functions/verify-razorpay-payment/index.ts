import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  processOrderEmailNotifications,
  notifyAdminStaffInApp,
} from "../_shared/order-notifications.ts";
import { handleStockConflictAutoRefund, isStockConflictError } from "../_shared/razorpay-recovery.ts";
import { bookOrderOnBigship, getBigshipCredentialStatus } from "../_shared/bigship-client.ts";
import { emitServerSideConversion } from "../_shared/marketing-conversions.ts";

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

    const razorpayKeySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!razorpayKeySecret) {
      return new Response(JSON.stringify({ error: "Razorpay not configured" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceKey);

    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: userError } = await supabase.auth.getUser(token);
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Invalid token or expired session" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json().catch(() => ({}));
    const razorpay_order_id = body.razorpay_order_id;
    const razorpay_payment_id = body.razorpay_payment_id || body.payment_id;
    const razorpay_signature = body.razorpay_signature || body.signature;
    const order_id = body.order_id;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !order_id) {
      return new Response(JSON.stringify({ error: "Missing required payment verification fields" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Fetch existing order including stripe_session_id for binding check
    const { data: existingOrder, error: orderCheckErr } = await supabase
      .from("orders")
      .select("id, status, user_id, stripe_session_id, loyalty_points_redeemed, coupon_id, total, subtotal, shipping, discount, address_snapshot")
      .eq("id", order_id)
      .eq("user_id", user.id)
      .single();

    if (orderCheckErr || !existingOrder) {
      return new Response(JSON.stringify({ error: "Order not found or access denied" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Already paid states: perform idempotent email/notification check without modifying status
    if (["confirmed", "shipped", "delivered"].includes(existingOrder.status)) {
      let emailResults = null;
      try {
        const recipientEmail = user.email || (existingOrder.address_snapshot as any)?.email;
        emailResults = await processOrderEmailNotifications({
          orderId: order_id,
          recipientEmail,
          paymentId: razorpay_payment_id,
          supabase,
        });
      } catch (emailErr) {
        console.warn("Order notification check on confirmed order encountered error:", emailErr);
      }
      return new Response(JSON.stringify({
        success: true,
        order_id,
        message: "Order already confirmed",
        email_dispatched: emailResults?.customer?.status === "sent",
        email_results: emailResults,
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (["cancelled", "refunded"].includes(existingOrder.status)) {
      return new Response(JSON.stringify({
        success: false,
        error: `Order is already ${existingOrder.status} and cannot be confirmed.`,
      }), {
        status: 409,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Binding check: verify Razorpay order ID matches the pending order's Razorpay Order ID
    if (!existingOrder.stripe_session_id || existingOrder.stripe_session_id !== razorpay_order_id) {
      return new Response(JSON.stringify({
        success: false,
        error: "Razorpay order mismatch for this checkout session.",
      }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // HMAC-SHA256 verification
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(razorpayKeySecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const data = `${razorpay_order_id}|${razorpay_payment_id}`;
    const signatureBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
    const expectedSignature = Array.from(new Uint8Array(signatureBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    if (expectedSignature !== razorpay_signature) {
      await supabase.from("orders").update({ status: "cancelled" }).eq("id", order_id).eq("user_id", user.id);
      if (existingOrder.loyalty_points_redeemed && existingOrder.loyalty_points_redeemed > 0) {
        await supabase.from("loyalty_points").insert({
          user_id: user.id,
          points: existingOrder.loyalty_points_redeemed,
          type: "adjust",
          order_id: order_id,
          description: "Refund loyalty points for failed payment verification",
        });
      }
      return new Response(JSON.stringify({ success: false, error: "Payment verification failed - signature mismatch" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Mark order confirmed and check for DB trigger errors (e.g., insufficient stock)
    const { error: confirmErr } = await supabase
      .from("orders")
      .update({
        status: "confirmed",
        stripe_session_id: razorpay_payment_id,
      })
      .eq("id", order_id)
      .eq("user_id", user.id);

    if (confirmErr) {
      console.error("[VERIFY] Failed to transition order to confirmed:", confirmErr.message);
      if (!isStockConflictError(confirmErr.message)) {
        await notifyAdminStaffInApp({
          supabase,
          orderId: order_id,
          type: "admin_alert",
          title: `🚨 Paid Order Needs Manual Confirmation (#${order_id.slice(0, 8).toUpperCase()})`,
          message: `Payment ${razorpay_payment_id} succeeded, but DB confirmation failed (NOT refunded): ${confirmErr.message}`,
        });
        return new Response(JSON.stringify({
          success: false,
          refund_initiated: false,
          error: "Payment received, but order confirmation is temporarily delayed. Our team has been alerted — do NOT pay again.",
        }), {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const recovery = await handleStockConflictAutoRefund({
        supabase,
        orderId: order_id,
        userId: user.id,
        razorpayPaymentId: razorpay_payment_id,
        orderTotal: Number(existingOrder.total) || 0,
        loyaltyPointsRedeemed: existingOrder.loyalty_points_redeemed,
        conflictReason: confirmErr.message || "Stock conflict at confirmation",
      });
      return new Response(JSON.stringify({
        success: false,
        refund_initiated: recovery.refunded,
        refund_id: recovery.refundId || null,
        error: recovery.refunded
          ? `An item sold out before payment confirmation. Your payment (${razorpay_payment_id}) has been automatically refunded (${recovery.refundId || "processing"}).`
          : confirmErr.message || "Unable to confirm order (stock conflict). Please contact support with your payment ID.",
      }), {
        status: 409,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (existingOrder.coupon_id) {
      try {
        await supabase.rpc("record_coupon_redemption", {
          p_coupon_id: existingOrder.coupon_id,
          p_order_id: existingOrder.id,
        });
      } catch (couponErr) {
        console.warn("Failed to record coupon redemption:", couponErr);
      }
    }

    // Clear cart items and bundles
    await Promise.all([
      supabase.from("cart_items").delete().eq("user_id", user.id),
      supabase.from("cart_bundles" as any).delete().eq("user_id", user.id),
    ]);

    // Send customer in-app notification idempotently
    try {
      const { data: existingCustNotif } = await supabase
        .from("notifications")
        .select("id")
        .eq("user_id", user.id)
        .eq("type", "order")
        .contains("metadata", { order_id: order_id })
        .maybeSingle();

      if (!existingCustNotif) {
        await supabase.from("notifications").insert({
          user_id: user.id,
          type: "order",
          title: "🎉 Order Confirmed!",
          message: `Your payment was verified. Order #${order_id.slice(0, 8).toUpperCase()} is now confirmed!`,
          link: `/track/${order_id}`,
          metadata: { order_id, payment_id: razorpay_payment_id },
        });
      }
    } catch (notifErr) {
      console.warn("Customer in-app notification failed:", notifErr);
    }

    // Notify admin & support staff in-app
    await notifyAdminStaffInApp({
      supabase,
      orderId: order_id,
      type: "admin_order",
      title: `🛒 New Order #${order_id.slice(0, 8).toUpperCase()}`,
      message: `Paid ₹${Number(existingOrder.total).toFixed(0)} (${(existingOrder.address_snapshot as any)?.name || user.email || "Customer"}).`,
    });

    // Idempotent Customer & Admin Emails
    let emailResults = null;
    try {
      const recipientEmail = user.email || (existingOrder.address_snapshot as any)?.email;
      emailResults = await processOrderEmailNotifications({
        orderId: order_id,
        recipientEmail,
        paymentId: razorpay_payment_id,
        supabase,
      });

      if (emailResults?.customer?.status === "failed" || emailResults?.admin?.status === "failed") {
        await notifyAdminStaffInApp({
          supabase,
          orderId: order_id,
          type: "email_failure",
          title: `✉️ Email Delivery Failed (#${order_id.slice(0, 8).toUpperCase()})`,
          message: emailResults.customer?.error || emailResults.admin?.error || "Check email configuration in Admin Orders.",
        });
      }
    } catch (emailErr) {
      console.error("Order notifications failed to process:", emailErr);
    }

    const customerEmailSent = emailResults?.customer?.status === "sent";

    // Privacy-safe server-side conversion dispatch (deduplicated by order_id)
    try {
      await emitServerSideConversion({
        supabase,
        payload: {
          eventName: "Purchase",
          eventId: `lk_purchase_${order_id}`,
          orderId: order_id,
          value: Number(existingOrder.total) || 0,
          currency: "INR",
          sourceUrl: "https://www.leafandkernel.com/checkout/success",
        },
      });
    } catch (convErr) {
      console.warn("[VERIFY] Server conversion dispatch skipped:", convErr);
    }

    // Auto-push confirmed order to Bigship & book cheapest Ekart courier (best-effort; never fail paid order)
    let bigshipBooking = null;
    try {
      const credStatus = getBigshipCredentialStatus();
      const { data: autoSetting } = await supabase
        .from("site_settings")
        .select("value")
        .eq("key", "bigship_auto_dispatch")
        .maybeSingle();

      const autoDispatchEnabled = autoSetting?.value !== "false";
      if (autoDispatchEnabled && credStatus.readyForAutoBooking) {
        bigshipBooking = await bookOrderOnBigship({ supabase, orderId: order_id });
        if (!bigshipBooking.success) {
          await notifyAdminStaffInApp({
            supabase,
            orderId: order_id,
            type: "bigship_failure",
            title: `🚚 Bigship Auto-Book Failed (#${order_id.slice(0, 8).toUpperCase()})`,
            message: bigshipBooking.error || "Retry Bigship booking from Admin → Deliveries.",
          });
        }
      }
    } catch (shipErr) {
      console.warn("[VERIFY] Bigship auto-booking exception:", shipErr);
    }

    return new Response(JSON.stringify({
      success: true,
      order_id,
      email_dispatched: customerEmailSent,
      email_results: emailResults,
      bigship_booking: bigshipBooking,
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
