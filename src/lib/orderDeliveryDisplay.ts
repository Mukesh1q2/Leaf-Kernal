export interface OrderDeliveryRowSummary {
  carrier?: string | null;
  tracking_id?: string | null;
  status?: string | null;
  estimated_delivery?: string | null;
  bigship_sync_status?: string | null;
}

export interface OrderSummaryInput {
  id: string;
  status: string;
  created_at: string;
  total: number;
  refunded_at?: string | null;
}

export interface FormattedOrderDeliverySummary {
  stageKey: string;
  stageLabel: string;
  carrierLabel: string | null;
  trackingId: string | null;
  estimatedDeliveryLabel: string | null;
  badgeTone: "delivered" | "cancelled" | "pending" | "active";
}

function formatShortDate(raw?: string | null): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

const STAGE_LABELS: Record<string, string> = {
  pending: "Payment Pending",
  confirmed: "Order Confirmed",
  placed: "Order Placed",
  packed: "Packed & Manifested",
  shipped: "Shipped",
  out_for_delivery: "Out for Delivery",
  delivered: "Delivered",
  delayed: "Delayed",
  returned: "Returned",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

/**
 * Formats an order and its delivery metadata for display in Account Order History.
 */
export function formatOrderDeliverySummary(
  order: OrderSummaryInput,
  delivery?: OrderDeliveryRowSummary | null
): FormattedOrderDeliverySummary {
  if (order.status === "cancelled" || order.status === "refunded") {
    return {
      stageKey: order.status,
      stageLabel: STAGE_LABELS[order.status] || order.status,
      carrierLabel: delivery?.carrier || null,
      trackingId: delivery?.tracking_id || null,
      estimatedDeliveryLabel:
        order.status === "refunded" && order.refunded_at
          ? `Refunded ${formatShortDate(order.refunded_at) || ""}`.trim()
          : null,
      badgeTone: "cancelled",
    };
  }

  if (order.status === "pending") {
    return {
      stageKey: "pending",
      stageLabel: STAGE_LABELS.pending,
      carrierLabel: null,
      trackingId: null,
      estimatedDeliveryLabel: null,
      badgeTone: "pending",
    };
  }

  const deliveryStatus = String(delivery?.status || "").trim();
  const stageKey =
    order.status === "delivered"
      ? "delivered"
      : deliveryStatus && STAGE_LABELS[deliveryStatus]
      ? deliveryStatus
      : order.status;

  const formattedEta = formatShortDate(delivery?.estimated_delivery);
  let estimatedDeliveryLabel: string | null = null;

  if (stageKey === "delivered") {
    estimatedDeliveryLabel = formattedEta ? `Delivered (${formattedEta})` : "Delivered";
  } else if (formattedEta) {
    estimatedDeliveryLabel = `Est. Delivery: ${formattedEta}`;
  } else if (delivery?.tracking_id) {
    estimatedDeliveryLabel = "In Transit (ETA updating)";
  } else {
    estimatedDeliveryLabel = "Awaiting courier pickup";
  }

  return {
    stageKey,
    stageLabel: STAGE_LABELS[stageKey] || stageKey.replace(/_/g, " "),
    carrierLabel: delivery?.carrier || (delivery?.tracking_id ? "Bigship Courier" : null),
    trackingId: delivery?.tracking_id || null,
    estimatedDeliveryLabel,
    badgeTone: stageKey === "delivered" ? "delivered" : "active",
  };
}
