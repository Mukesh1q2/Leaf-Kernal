import { describe, it, expect } from "vitest";
import { formatOrderDeliverySummary } from "@/lib/orderDeliveryDisplay";

describe("Customer Account Order Delivery Summary", () => {
  const baseOrder = {
    id: "f1234567-89ab-cdef-0123-456789abcdef",
    created_at: "2026-12-12T10:00:00.000Z",
    total: 749,
  };

  it("shows carrier, AWB, and formatted estimated delivery date when shipped", () => {
    const res = formatOrderDeliverySummary(
      { ...baseOrder, status: "shipped" },
      {
        carrier: "Ekart Surface",
        tracking_id: "EKART99887766",
        status: "shipped",
        estimated_delivery: "2026-12-16T00:00:00.000Z",
      }
    );

    expect(res.stageKey).toBe("shipped");
    expect(res.stageLabel).toBe("Shipped");
    expect(res.carrierLabel).toBe("Ekart Surface");
    expect(res.trackingId).toBe("EKART99887766");
    expect(res.estimatedDeliveryLabel).toContain("Est. Delivery:");
    expect(res.estimatedDeliveryLabel).toContain("2026");
    expect(res.badgeTone).toBe("active");
  });

  it("shows awaiting courier pickup when confirmed without AWB", () => {
    const res = formatOrderDeliverySummary({ ...baseOrder, status: "confirmed" }, null);

    expect(res.stageLabel).toBe("Order Confirmed");
    expect(res.carrierLabel).toBeNull();
    expect(res.trackingId).toBeNull();
    expect(res.estimatedDeliveryLabel).toBe("Awaiting courier pickup");
    expect(res.badgeTone).toBe("active");
  });

  it("shows delivered status and badge tone when delivered", () => {
    const res = formatOrderDeliverySummary(
      { ...baseOrder, status: "delivered" },
      {
        carrier: "Ekart Surface",
        tracking_id: "EKART112233",
        status: "delivered",
        estimated_delivery: "2026-12-15T12:00:00.000Z",
      }
    );

    expect(res.stageKey).toBe("delivered");
    expect(res.stageLabel).toBe("Delivered");
    expect(res.estimatedDeliveryLabel).toContain("Delivered");
    expect(res.badgeTone).toBe("delivered");
  });

  it("shows refund date for refunded orders and pending notice for unpaid orders", () => {
    const refunded = formatOrderDeliverySummary({
      ...baseOrder,
      status: "refunded",
      refunded_at: "2026-12-13T09:00:00.000Z",
    });
    expect(refunded.stageLabel).toBe("Refunded");
    expect(refunded.badgeTone).toBe("cancelled");
    expect(refunded.estimatedDeliveryLabel).toContain("Refunded");

    const pending = formatOrderDeliverySummary({ ...baseOrder, status: "pending" });
    expect(pending.stageLabel).toBe("Payment Pending");
    expect(pending.badgeTone).toBe("pending");
    expect(pending.estimatedDeliveryLabel).toBeNull();
  });
});
