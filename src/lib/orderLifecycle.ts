export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface EmailDispatchRow {
  notification_type: string;
  status: string;
  error_message?: string | null;
  sent_at?: string | null;
  attempts?: number;
  recipient_email?: string | null;
}

export interface EmailSummaryView {
  customerStatus: string;
  adminStatus: string;
  lifecycleDispatches: EmailDispatchRow[];
  allDispatches: EmailDispatchRow[];
  hasFailure: boolean;
  isPartial: boolean;
  isAllSent: boolean;
  hasRetryable: boolean;
  overallLabel: "Sent" | "Failed" | "Partial" | "Pending";
}

/**
 * Computes allowed next commercial statuses matching server-side state machine rules.
 */
export function getAllowedNextOrderStatuses(
  currentStatus: string,
  options: { isAdmin: boolean; hasPaymentRef?: boolean }
): string[] {
  const { isAdmin, hasPaymentRef = true } = options;
  switch (currentStatus) {
    case "pending":
      return ["cancelled"];
    case "confirmed":
      return [
        "shipped",
        "cancelled",
        ...(isAdmin && hasPaymentRef ? ["refunded"] : []),
      ];
    case "shipped":
      return [
        "delivered",
        ...(isAdmin && hasPaymentRef ? ["refunded"] : []),
      ];
    case "delivered":
      return isAdmin && hasPaymentRef ? ["refunded"] : [];
    case "cancelled":
    case "refunded":
    default:
      return [];
  }
}

export function formatNotificationTypeLabel(type: string): string {
  switch (type) {
    case "customer_confirmation":
      return "Customer Confirmation";
    case "admin_notification":
      return "Admin New-Order Alert";
    case "customer_shipping_update":
      return "Customer Shipping Update";
    case "customer_delivery_update":
      return "Customer Delivery Update";
    case "customer_cancellation":
      return "Customer Cancellation";
    case "customer_refund":
      return "Customer Refund Notice";
    default:
      return type.replace(/_/g, " ");
  }
}

/**
 * Produces an accurate, non-misleading summary of customer, admin, and lifecycle emails.
 */
export function summarizeOrderEmailStatuses(order: {
  status?: string;
  customer_email_status?: string | null;
  admin_email_status?: string | null;
  customer_email_error?: string | null;
  admin_email_error?: string | null;
  customer_email_sent_at?: string | null;
  admin_email_sent_at?: string | null;
  email_dispatches?: EmailDispatchRow[] | null;
}): EmailSummaryView {
  const rawDispatches = Array.isArray(order.email_dispatches) ? order.email_dispatches : [];
  const byType = new Map<string, EmailDispatchRow>();
  for (const row of rawDispatches) {
    if (row?.notification_type && !byType.has(row.notification_type)) {
      byType.set(row.notification_type, row);
    }
  }

  const custDispatch = byType.get("customer_confirmation");
  const adminDispatch = byType.get("admin_notification");

  const customerStatus = custDispatch?.status || order.customer_email_status || "pending";
  const adminStatus = adminDispatch?.status || order.admin_email_status || "pending";

  const lifecycleDispatches = rawDispatches.filter(
    (d) => d.notification_type !== "customer_confirmation" && d.notification_type !== "admin_notification"
  );

  // Merge base rows so the detail dialog always displays confirmation & admin rows cleanly
  const allDispatches: EmailDispatchRow[] = [
    custDispatch || {
      notification_type: "customer_confirmation",
      status: customerStatus,
      error_message: order.customer_email_error || null,
      sent_at: order.customer_email_sent_at || null,
    },
    adminDispatch || {
      notification_type: "admin_notification",
      status: adminStatus,
      error_message: order.admin_email_error || null,
      sent_at: order.admin_email_sent_at || null,
    },
    ...lifecycleDispatches,
  ];

  const relevantStatuses = [
    customerStatus,
    adminStatus,
    ...lifecycleDispatches.map((d) => d.status),
  ];

  const hasFailure = relevantStatuses.some((s) => s === "failed");
  const hasSent = relevantStatuses.some((s) => s === "sent");
  const hasPending = relevantStatuses.some((s) => s === "pending" || s === "processing");
  const isAllSent = relevantStatuses.every((s) => s === "sent" || s === "skipped");
  const isPartial = !hasFailure && hasSent && hasPending;
  const hasRetryable = order.status !== "pending" && relevantStatuses.some((s) => s === "failed" || s === "pending");

  const overallLabel: EmailSummaryView["overallLabel"] = hasFailure
    ? "Failed"
    : isAllSent
    ? "Sent"
    : isPartial
    ? "Partial"
    : "Pending";

  return {
    customerStatus,
    adminStatus,
    lifecycleDispatches,
    allDispatches,
    hasFailure,
    isPartial,
    isAllSent,
    hasRetryable,
    overallLabel,
  };
}
