import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  processOrderEmailNotifications,
  sendOrderLifecycleNotification,
  notifyAdminStaffInApp,
} from "../_shared/order-notifications.ts";
import { handleStockConflictAutoRefund, isStockConflictError } from "../_shared/razorpay-recovery.ts";
import { bookOrderOnBigship, getBigshipCredentialStatus } from "../_shared/bigship-client.ts";
import { emitServerSideConversion } from "../_shared/marketing-conversions.ts";

serve(async (req) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const signature = req.headers.get("x-razorpay-signature");
    if (!signature) {
      return new Response(JSON.stringify({ error: "Missing x-razorpay-signature header" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const webhookSecret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET") || Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!webhookSecret) {
      console.error("[WEBHOOK] Missing RAZORPAY_WEBHOOK_SECRET and RAZORPAY_KEY_SECRET");
      return new Response(JSON.stringify({ error: "Webhook secret not configured on server" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    const rawBody = await req.text();

    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(webhookSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const signatureBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
    const expectedSignature = Array.from(new Uint8Array(signatureBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    if (expectedSignature.toLowerCase() !== signature.toLowerCase()) {
      console.warn("[WEBHOOK] Signature mismatch! Potential spoofed request.");
      return new Response(JSON.stringify({ error: "Invalid webhook signature" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const payload = JSON.parse(rawBody);
    const event = payload.event;
    console.log(`[WEBHOOK] Received valid Razorpay event: ${event}`);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceKey);

    if (event === "payment.captured" || event === "order.paid") {
      const paymentEntity = payload.payload?.payment?.entity;
      const orderEntity = payload.payload?.order?.entity;

      const rzpPaymentId = paymentEntity?.id;
      const rzpOrderId = paymentEntity?.order_id || orderEntity?.id;
      const dbOrderId = paymentEntity?.notes?.order_id || orderEntity?.receipt || orderEntity?.notes?.order_id;

      let orderQuery = supabase
        .from("orders")
        .select("id, status, user_id, stripe_session_id, loyalty_points_redeemed, coupon_id, total, subtotal, shipping, discount, address_snapshot");

      if (dbOrderId) {
        orderQuery = orderQuery.eq("id", dbOrderId);
      } else if (rzpOrderId) {
        orderQuery = orderQuery.eq("stripe_session_id", rzpOrderId);
      } else {
        return new Response(JSON.stringify({ received: true, processed: false, reason: "No order identifier found" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      const { data: existingOrder, error: orderLookupErr } = await orderQuery.maybeSingle();

      if (orderLookupErr || !existingOrder) {
        return new Response(JSON.stringify({ received: true, processed: false, reason: "Order not found" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (["confirmed", "shipped", "delivered"].includes(existingOrder.status)) {
        let emailResults = null;
        try {
          const recipientEmail = (existingOrder.address_snapshot as any)?.email || paymentEntity?.email;
          emailResults = await processOrderEmailNotifications({
            orderId: existingOrder.id,
            recipientEmail,
            paymentId: rzpPaymentId || "Verified",
            supabase,
          });
        } catch (emailErr) {
          console.warn("[WEBHOOK] Notification idempotency check encountered error:", emailErr);
        }
        return new Response(JSON.stringify({
          received: true,
          processed: true,
          message: "Order already confirmed",
          email_results: emailResults,
        }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      const { error: confirmErr } = await supabase
        .from("orders")
        .update({
          status: "confirmed",
          stripe_session_id: rzpPaymentId || rzpOrderId,
        })
        .eq("id", existingOrder.id);

      if (confirmErr) {
        console.error("[WEBHOOK] Order confirmation update failed:", confirmErr.message);
        if (!isStockConflictError(confirmErr.message)) {
          await notifyAdminStaffInApp({
            supabase,
            orderId: existingOrder.id,
            type: "admin_alert",
            title: `🚨 Paid Order Needs Manual Confirmation (#${existingOrder.id.slice(0, 8).toUpperCase()})`,
            message: `Payment ${rzpPaymentId || "unknown"} succeeded, but DB confirmation failed (NOT refunded): ${confirmErr.message}`,
          });
          return new Response(JSON.stringify({
            received: true,
            processed: false,
            refund_initiated: false,
            error: confirmErr.message,
          }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }

        const recovery = await handleStockConflictAutoRefund({
          supabase,
          orderId: existingOrder.id,
          userId: existingOrder.user_id,
          razorpayPaymentId: rzpPaymentId,
          orderTotal: Number(existingOrder.total) || 0,
          loyaltyPointsRedeemed: existingOrder.loyalty_points_redeemed,
          conflictReason: confirmErr.message || "Stock conflict on webhook confirmation",
        });
        return new Response(JSON.stringify({
          received: true,
          processed: recovery.refunded,
          refund_initiated: recovery.refunded,
          refund_id: recovery.refundId || null,
          error: confirmErr.message,
        }), {
          status: recovery.refunded ? 200 : 500,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (existingOrder.coupon_id) {
        try {
          await supabase.rpc("record_coupon_redemption", {
            p_coupon_id: existingOrder.coupon_id,
            p_order_id: existingOrder.id,
          });
        } catch (couponErr) {
          console.warn("[WEBHOOK] Failed to record coupon redemption:", couponErr);
        }
      }

      if (existingOrder.user_id) {
        await Promise.all([
          supabase.from("cart_items").delete().eq("user_id", existingOrder.user_id),
          supabase.from("cart_bundles" as any).delete().eq("user_id", existingOrder.user_id),
        ]);

        const { data: existingCustNotif } = await supabase
          .from("notifications")
          .select("id")
          .eq("user_id", existingOrder.user_id)
          .eq("type", "order")
          .contains("metadata", { order_id: existingOrder.id })
          .maybeSingle();

        if (!existingCustNotif) {
          await supabase.from("notifications").insert({
            user_id: existingOrder.user_id,
            type: "order",
            title: "🎉 Order Confirmed!",
            message: `Your payment was verified. Order #${existingOrder.id.slice(0, 8).toUpperCase()} is now confirmed!`,
            link: `/track/${existingOrder.id}`,
            metadata: { order_id: existingOrder.id, payment_id: rzpPaymentId },
          });
        }
      }

      await notifyAdminStaffInApp({
        supabase,
        orderId: existingOrder.id,
        type: "admin_order",
        title: `🛒 New Order #${existingOrder.id.slice(0, 8).toUpperCase()}`,
        message: `Paid ₹${Number(existingOrder.total).toFixed(0)} via Razorpay webhook.`,
      });

      let emailResults = null;
      try {
        const recipientEmail = (existingOrder.address_snapshot as any)?.email || paymentEntity?.email;
        emailResults = await processOrderEmailNotifications({
          orderId: existingOrder.id,
          recipientEmail,
          paymentId: rzpPaymentId || "Verified",
          supabase,
        });

        if (emailResults?.customer?.status === "failed" || emailResults?.admin?.status === "failed") {
          await notifyAdminStaffInApp({
            supabase,
            orderId: existingOrder.id,
            type: "email_failure",
            title: `✉️ Email Delivery Failed (#${existingOrder.id.slice(0, 8).toUpperCase()})`,
            message: emailResults.customer?.error || emailResults.admin?.error || "Check email configuration in Admin Orders.",
          });
        }
      } catch (emailErr) {
        console.error("[WEBHOOK] Email dispatch failed:", emailErr);
      }

      // Privacy-safe server-side conversion dispatch (deduplicated with verify-razorpay-payment)
      try {
        await emitServerSideConversion({
          supabase,
          payload: {
            eventName: "Purchase",
            eventId: `lk_purchase_${existingOrder.id}`,
            orderId: existingOrder.id,
            value: Number(existingOrder.total) || 0,
            currency: "INR",
            sourceUrl: "https://www.leafandkernel.com/checkout/success",
          },
        });
      } catch (convErr) {
        console.warn("[WEBHOOK] Server conversion dispatch skipped:", convErr);
      }

      // Idempotently auto-push confirmed order to Bigship (skips if already booked)
      let bigshipBooking = null;
      try {
        const credStatus = getBigshipCredentialStatus();
        const { data: autoSetting } = await supabase
          .from("site_settings")
          .select("value")
          .eq("key", "bigship_auto_dispatch")
          .maybeSingle();

        if (autoSetting?.value !== "false" && credStatus.readyForAutoBooking) {
          bigshipBooking = await bookOrderOnBigship({ supabase, orderId: existingOrder.id });
          if (!bigshipBooking.success) {
            await notifyAdminStaffInApp({
              supabase,
              orderId: existingOrder.id,
              type: "bigship_failure",
              title: `🚚 Bigship Auto-Book Failed (#${existingOrder.id.slice(0, 8).toUpperCase()})`,
              message: bigshipBooking.error || "Retry Bigship booking from Admin → Deliveries.",
            });
          }
        }
      } catch (shipErr) {
        console.warn("[WEBHOOK] Bigship auto-booking exception:", shipErr);
      }

      return new Response(JSON.stringify({
        received: true,
        processed: true,
        order_id: existingOrder.id,
        email_results: emailResults,
        bigship_booking: bigshipBooking,
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (event === "payment.failed") {
      const paymentEntity = payload.payload?.payment?.entity;
      const dbOrderId = paymentEntity?.notes?.order_id;
      const rzpOrderId = paymentEntity?.order_id;

      let orderQuery = supabase.from("orders").select("id, status, user_id, loyalty_points_redeemed");
      if (dbOrderId) {
        orderQuery = orderQuery.eq("id", dbOrderId);
      } else if (rzpOrderId) {
        orderQuery = orderQuery.eq("stripe_session_id", rzpOrderId);
      }

      const { data: existingOrder } = await orderQuery.maybeSingle();
      if (existingOrder && existingOrder.status === "pending") {
        const { error: cancelErr } = await supabase
          .from("orders")
          .update({ status: "cancelled" })
          .eq("id", existingOrder.id);

        if (cancelErr) {
          console.error("[WEBHOOK] Failed marking failed order cancelled:", cancelErr.message);
        } else if (existingOrder.loyalty_points_redeemed && existingOrder.loyalty_points_redeemed > 0 && existingOrder.user_id) {
          await supabase.from("loyalty_points").insert({
            user_id: existingOrder.user_id,
            points: existingOrder.loyalty_points_redeemed,
            type: "adjust",
            order_id: existingOrder.id,
            description: "Refund loyalty points for failed payment (webhook)",
          });
        }
      }

      return new Response(JSON.stringify({ received: true, processed: true, status: "cancelled" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (event === "refund.processed" || event === "payment.refunded") {
      const refundEntity = payload.payload?.refund?.entity;
      const paymentEntity = payload.payload?.payment?.entity;
      const dbOrderId = paymentEntity?.notes?.order_id;
      const rzpPaymentId = refundEntity?.payment_id || paymentEntity?.id;

      let orderQuery = supabase
        .from("orders")
        .select("id, status, user_id, total, loyalty_points_redeemed, address_snapshot");
      if (dbOrderId) {
        orderQuery = orderQuery.eq("id", dbOrderId);
      } else if (rzpPaymentId) {
        orderQuery = orderQuery.eq("stripe_session_id", rzpPaymentId);
      }

      const { data: existingOrder } = await orderQuery.maybeSingle();
      if (existingOrder) {
        const refundAmountInr = refundEntity?.amount ? Number(refundEntity.amount) / 100 : Number(existingOrder.total);
        const { error: refundErr } = await supabase
          .from("orders")
          .update({
            status: "refunded",
            refund_id: refundEntity?.id || null,
            refund_amount: refundAmountInr,
            refunded_at: new Date().toISOString(),
            refund_reason: "Razorpay webhook refund processed",
          })
          .eq("id", existingOrder.id);

        if (refundErr) {
          console.error("[WEBHOOK] Refund status update failed:", refundErr.message);
          return new Response(JSON.stringify({ received: true, processed: false, error: refundErr.message }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }

        if (existingOrder.user_id && existingOrder.loyalty_points_redeemed && existingOrder.loyalty_points_redeemed > 0) {
          const { data: existingRestore } = await supabase
            .from("loyalty_points")
            .select("id")
            .eq("order_id", existingOrder.id)
            .eq("type", "adjust")
            .gt("points", 0)
            .maybeSingle();

          if (!existingRestore) {
            await supabase.from("loyalty_points").insert({
              user_id: existingOrder.user_id,
              points: existingOrder.loyalty_points_redeemed,
              type: "adjust",
              order_id: existingOrder.id,
              description: "Restored loyalty points after Razorpay webhook refund",
            });
          }
        }

        if (existingOrder.user_id) {
          await supabase.from("notifications").insert({
            user_id: existingOrder.user_id,
            type: "order",
            title: "💳 Refund Processed",
            message: `Refund of ₹${refundAmountInr.toFixed(2)} for order #${existingOrder.id.slice(0, 8).toUpperCase()} has been processed.`,
            link: `/track/${existingOrder.id}`,
            metadata: { order_id: existingOrder.id, refund_amount: refundAmountInr },
          });
        }

        await sendOrderLifecycleNotification({
          orderId: existingOrder.id,
          eventType: "customer_refund",
          recipientEmail: (existingOrder.address_snapshot as any)?.email || paymentEntity?.email,
          refundAmount: refundAmountInr,
          supabase,
        });
      }

      return new Response(JSON.stringify({ received: true, processed: true, status: "refunded" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ received: true, processed: false, reason: "Unhandled event" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("[WEBHOOK ERROR]", err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
