import {
  notifyAdminStaffInApp,
  sendOrderLifecycleNotification,
} from "./order-notifications.ts";

export interface StockConflictRecoveryResult {
  refunded: boolean;
  refundId?: string;
  error?: string;
}

/**
 * Only genuine inventory/stock shortages should trigger an automatic refund.
 * Arbitrary DB trigger, auth, or transient errors must NOT refund a valid paid order.
 */
export function isStockConflictError(message?: string | null): boolean {
  if (!message) return false;
  return /insufficient stock|out of stock|sold out|stock conflict|not enough stock/i.test(message);
}

/**
 * Automatically issues a full Razorpay refund and restores redeemed loyalty points
 * if payment succeeded after stock became unavailable before order confirmation.
 */
export async function handleStockConflictAutoRefund(params: {
  supabase: any;
  orderId: string;
  userId?: string | null;
  razorpayPaymentId?: string | null;
  orderTotal: number;
  loyaltyPointsRedeemed?: number | null;
  conflictReason: string;
}): Promise<StockConflictRecoveryResult> {
  const {
    supabase,
    orderId,
    userId,
    razorpayPaymentId,
    orderTotal,
    loyaltyPointsRedeemed,
    conflictReason,
  } = params;

  const shortOrderId = orderId.slice(0, 8).toUpperCase();
  const razorpayKeyId = Deno.env.get("RAZORPAY_KEY_ID");
  const razorpayKeySecret = Deno.env.get("RAZORPAY_KEY_SECRET");

  let refunded = false;
  let refundId: string | undefined;
  let refundError: string | undefined;

  if (razorpayPaymentId && razorpayKeyId && razorpayKeySecret) {
    try {
      const auth = btoa(`${razorpayKeyId}:${razorpayKeySecret}`);
      const refundRes = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpayPaymentId)}/refund`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Basic ${auth}`,
          },
          body: JSON.stringify({
            notes: {
              order_id: orderId,
              reason: "insufficient_stock_auto_refund",
            },
          }),
        }
      );

      if (refundRes.ok) {
        const refundJson = await refundRes.json();
        refunded = true;
        refundId = refundJson?.id;
      } else {
        refundError = await refundRes.text();
      }
    } catch (err: any) {
      refundError = err?.message || "Failed to contact Razorpay Refund API";
    }
  } else {
    refundError = "Missing Razorpay API credentials or payment ID for automatic refund.";
  }

  if (refunded) {
    const { error: refundUpdateErr } = await supabase
      .from("orders")
      .update({
        status: "refunded",
        stripe_session_id: razorpayPaymentId,
        refund_id: refundId || null,
        refund_amount: Number(orderTotal) || 0,
        refunded_at: new Date().toISOString(),
        refund_reason: `Auto-refund: ${conflictReason}`.slice(0, 240),
      })
      .eq("id", orderId);

    if (refundUpdateErr) {
      console.error(
        `[AUTO-REFUND] CRITICAL: Razorpay refund ${refundId} succeeded for order ${orderId}, but order status update failed:`,
        refundUpdateErr.message
      );
    }

    if (userId && loyaltyPointsRedeemed && loyaltyPointsRedeemed > 0) {
      const { data: existingRefund } = await supabase
        .from("loyalty_points")
        .select("id")
        .eq("order_id", orderId)
        .eq("type", "adjust")
        .gt("points", 0)
        .maybeSingle();

      if (!existingRefund) {
        await supabase.from("loyalty_points").insert({
          user_id: userId,
          points: loyaltyPointsRedeemed,
          type: "adjust",
          order_id: orderId,
          description: "Restored loyalty points after out-of-stock auto-refund",
        });
      }
    }

    if (userId) {
      try {
        await supabase.from("notifications").insert({
          user_id: userId,
          type: "order",
          title: `Refund Initiated (#${shortOrderId})`,
          message: `An item in order #${shortOrderId} sold out before confirmation. A full refund of ₹${Number(orderTotal).toFixed(2)} has been initiated automatically.`,
          link: `/track/${orderId}`,
          metadata: { order_id: orderId, payment_id: razorpayPaymentId, refund_id: refundId },
        });
      } catch {
        // Ignore non-critical customer alert failure
      }
    }

    try {
      await sendOrderLifecycleNotification({
        orderId,
        eventType: "customer_refund",
        refundAmount: Number(orderTotal),
        reason: "Item went out of stock during checkout",
        supabase,
      });
    } catch {
      // Non-fatal
    }

    await notifyAdminStaffInApp({
      supabase,
      orderId,
      type: "admin_alert",
      title: `⚠️ Auto-Refunded Out-of-Stock Order (#${shortOrderId})`,
      message: `Payment ${razorpayPaymentId} was refunded (${refundId || "ok"}) because: ${conflictReason}`,
    });

    return { refunded: true, refundId };
  }

  await notifyAdminStaffInApp({
    supabase,
    orderId,
    type: "admin_alert",
    title: `⚠️ Payment Needs Manual Refund (#${shortOrderId})`,
    message: `Payment ${razorpayPaymentId || "unknown"} succeeded, confirmation failed (${conflictReason}), and auto-refund failed: ${refundError}`,
  });

  return { refunded: false, error: refundError };
}
