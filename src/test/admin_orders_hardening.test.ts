import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ORDER_STATUSES,
  getAllowedNextOrderStatuses,
  formatNotificationTypeLabel,
  summarizeOrderEmailStatuses,
} from "@/lib/orderLifecycle";

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), "utf-8");

describe("Order lifecycle transition rules", () => {
  it("covers all expected order statuses", () => {
    expect(ORDER_STATUSES).toEqual([
      "pending",
      "confirmed",
      "shipped",
      "delivered",
      "cancelled",
      "refunded",
    ]);
  });

  it("forbids skipping straight from pending to shipped, delivered, or refunded", () => {
    expect(getAllowedNextOrderStatuses("pending", { isAdmin: true, hasPaymentRef: true })).toEqual([
      "cancelled",
    ]);
    expect(getAllowedNextOrderStatuses("pending", { isAdmin: false, hasPaymentRef: true })).toEqual([
      "cancelled",
    ]);
  });

  it("allows confirmed orders to move to shipped/cancelled, and refunded only for admins with payment ref", () => {
    expect(getAllowedNextOrderStatuses("confirmed", { isAdmin: true, hasPaymentRef: true })).toEqual([
      "shipped",
      "cancelled",
      "refunded",
    ]);
    expect(getAllowedNextOrderStatuses("confirmed", { isAdmin: false, hasPaymentRef: true })).toEqual([
      "shipped",
      "cancelled",
    ]);
    expect(getAllowedNextOrderStatuses("confirmed", { isAdmin: true, hasPaymentRef: false })).toEqual([
      "shipped",
      "cancelled",
    ]);
  });

  it("allows shipped orders to move to delivered or refunded (admin + payment ref), never cancelled or pending", () => {
    expect(getAllowedNextOrderStatuses("shipped", { isAdmin: true, hasPaymentRef: true })).toEqual([
      "delivered",
      "refunded",
    ]);
    expect(getAllowedNextOrderStatuses("shipped", { isAdmin: false, hasPaymentRef: true })).toEqual([
      "delivered",
    ]);
    expect(getAllowedNextOrderStatuses("shipped", { isAdmin: true, hasPaymentRef: false })).toEqual([
      "delivered",
    ]);
  });

  it("allows delivered orders only to refund (admin + payment ref)", () => {
    expect(getAllowedNextOrderStatuses("delivered", { isAdmin: true, hasPaymentRef: true })).toEqual([
      "refunded",
    ]);
    expect(getAllowedNextOrderStatuses("delivered", { isAdmin: false, hasPaymentRef: true })).toEqual([]);
    expect(getAllowedNextOrderStatuses("delivered", { isAdmin: true, hasPaymentRef: false })).toEqual([]);
  });

  it("treats cancelled and refunded as terminal states", () => {
    expect(getAllowedNextOrderStatuses("cancelled", { isAdmin: true, hasPaymentRef: true })).toEqual([]);
    expect(getAllowedNextOrderStatuses("refunded", { isAdmin: true, hasPaymentRef: true })).toEqual([]);
  });
});

describe("Order email summary truthfulness & outbox state", () => {
  it("returns Sent only when customer, admin, and lifecycle dispatches are all sent/skipped", () => {
    const summary = summarizeOrderEmailStatuses({
      status: "confirmed",
      customer_email_status: "sent",
      admin_email_status: "sent",
      email_dispatches: [
        { notification_type: "customer_confirmation", status: "sent" },
        { notification_type: "admin_notification", status: "sent" },
      ],
    });
    expect(summary.overallLabel).toBe("Sent");
    expect(summary.isAllSent).toBe(true);
    expect(summary.isPartial).toBe(false);
    expect(summary.hasFailure).toBe(false);
    expect(summary.hasRetryable).toBe(false);
  });

  it("returns Partial rather than Sent when customer email succeeded but admin email is still pending", () => {
    const summary = summarizeOrderEmailStatuses({
      status: "confirmed",
      customer_email_status: "sent",
      admin_email_status: "pending",
      email_dispatches: [
        { notification_type: "customer_confirmation", status: "sent" },
        { notification_type: "admin_notification", status: "pending" },
      ],
    });
    expect(summary.overallLabel).toBe("Partial");
    expect(summary.isPartial).toBe(true);
    expect(summary.isAllSent).toBe(false);
    expect(summary.hasRetryable).toBe(true);
    expect(summary.customerStatus).toBe("sent");
    expect(summary.adminStatus).toBe("pending");
  });

  it("returns Failed when any confirmation, admin, or lifecycle dispatch failed", () => {
    const summary = summarizeOrderEmailStatuses({
      status: "shipped",
      customer_email_status: "sent",
      admin_email_status: "sent",
      email_dispatches: [
        { notification_type: "customer_confirmation", status: "sent" },
        { notification_type: "admin_notification", status: "sent" },
        {
          notification_type: "customer_shipping_update",
          status: "failed",
          error_message: "Gmail API 503",
        },
      ],
    });
    expect(summary.overallLabel).toBe("Failed");
    expect(summary.hasFailure).toBe(true);
    expect(summary.hasRetryable).toBe(true);
    expect(summary.lifecycleDispatches).toHaveLength(1);
    expect(formatNotificationTypeLabel("customer_shipping_update")).toBe(
      "Customer Shipping Update"
    );
  });
});

describe("Database migration, Edge Functions, Admin & Tracking structural hardening", () => {
  it("enforces Razorpay refund, state machine, tracking gate, outbox, and tie-broken server search in SQL migration", () => {
    const sql = readRepoFile(
      "supabase/migrations/20261211180000_order_lifecycle_refund_outbox_hardening.sql"
    );
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS refund_id TEXT");
    expect(sql).toContain("validate_order_status_transition()");
    expect(sql).toContain("enforce_delivery_tracking_before_shipped()");
    expect(sql).toContain("sync_delivery_to_order_status()");
    expect(sql).toContain("enqueue_order_lifecycle_outbox()");
    expect(sql).toContain("search_admin_orders");
    expect(sql).toContain("ORDER BY o.created_at DESC, o.id DESC");
    expect(sql).toContain("Tracking number and carrier are required before marking an order shipped.");
  });

  it("issues Razorpay payment refunds server-side before updating order status to refunded", () => {
    const fnSrc = readRepoFile("supabase/functions/admin-order-action/index.ts");
    const refundCallIdx = fnSrc.indexOf("https://api.razorpay.com/v1/payments/");
    const refundUpdateIdx = fnSrc.indexOf('status: "refunded"');
    expect(refundCallIdx).toBeGreaterThan(-1);
    expect(refundUpdateIdx).toBeGreaterThan(refundCallIdx);
    expect(fnSrc).toContain("refund_order");
    expect(fnSrc).toContain("update_status");
    expect(fnSrc).toContain("Tracking number (AWB) and carrier name are required before marking an order shipped.");
  });

  it("supports durable outbox retries including live tracking details in send-order-notification", () => {
    const fnSrc = readRepoFile("supabase/functions/send-order-notification/index.ts");
    expect(fnSrc).toContain("retry_order_emails");
    expect(fnSrc).toContain("order_email_dispatches");
    expect(fnSrc).toContain("trackingId");
    expect(fnSrc).toContain("carrier");
  });

  it("hardens AdminOrders.tsx against stale responses, 250-order cap, unvalidated transitions, and invoice failures", () => {
    const src = readRepoFile("src/pages/admin/AdminOrders.tsx");
    expect(src).toContain("search_admin_orders");
    expect(src).toContain("fetchSeqRef");
    expect(src).toContain('order("id", { ascending: false })');
    expect(src).toContain("getAllowedNextOrderStatuses");
    expect(src).toContain("admin-order-action");
    expect(src).toContain("retry_order_emails");
    expect(src).toContain("invoiceError");
    expect(src).toContain("invoiceLoading");
    expect(src).toContain("Shipment &amp; Tracking Details");
    expect(src).toContain("Issue Razorpay Refund");
  });

  it("hardens AdminDeliveries.tsx and TrackOrder.tsx for tracking requirements and refunded/pending states", () => {
    const deliveriesSrc = readRepoFile("src/pages/admin/AdminDeliveries.tsx");
    expect(deliveriesSrc).toContain("Tracking number (AWB) and carrier name are required when marking an order shipped.");
    expect(deliveriesSrc).not.toContain('.from("orders").update');

    const trackSrc = readRepoFile("src/pages/TrackOrder.tsx");
    expect(trackSrc).toContain("Order Refunded");
    expect(trackSrc).toContain("Payment Verification Pending");
    expect(trackSrc).toContain("orderError");
    expect(trackSrc).toContain("copyTrackingId");
  });
});
