import { describe, it, expect } from "vitest";
import {
  selectPreferredBigshipCourier,
  buildBigshipDomesticB2cPayload,
  sanitizeIndianPhone10,
  formatBigshipUtcDate,
} from "../../supabase/functions/_shared/bigship-client";

describe("Bigship Automated Order Booking & Ekart Selection", () => {
  const sampleRates = [
    { courierId: 12, courierName: "Delhivery Surface 500gm", total: "68.50", tat: 4 },
    { courierId: 45, courierName: "Ekart Logistics Air", total: "82.00", tat: 2 },
    { courierId: 41, courierName: "Ekart Logistics Surface", total: "54.00", tat: 3 },
    { courierId: 19, courierName: "Shadowfax Surface", total: "49.00", tat: 4 },
  ];

  it("picks the cheapest Ekart option when courier preference is ekart_cheapest", () => {
    const res = selectPreferredBigshipCourier(sampleRates, "ekart_cheapest");
    expect(res.selected.courierId).toBe(41);
    expect(res.selected.courierName).toBe("Ekart Logistics Surface");
    expect(res.selected.freight).toBe(54);
    expect(res.fallbackUsed).toBe(false);
  });

  it("falls back to cheapest overall courier when Ekart is unavailable under ekart_cheapest", () => {
    const noEkartRates = [
      { courierId: 12, courierName: "Delhivery Surface", total: "68.50", tat: 4 },
      { courierId: 19, courierName: "Shadowfax Surface", total: "49.00", tat: 4 },
    ];
    const res = selectPreferredBigshipCourier(noEkartRates, "ekart_cheapest");
    expect(res.selected.courierId).toBe(19);
    expect(res.fallbackUsed).toBe(true);
  });

  it("throws under ekart_only when Ekart does not service the PIN", () => {
    const noEkartRates = [{ courierId: 19, courierName: "Shadowfax Surface", total: "49.00", tat: 4 }];
    expect(() => selectPreferredBigshipCourier(noEkartRates, "ekart_only")).toThrow(/Ekart is not serviceable/i);
  });

  it("picks cheapest overall courier under cheapest_any", () => {
    const res = selectPreferredBigshipCourier(sampleRates, "cheapest_any");
    expect(res.selected.courierId).toBe(19);
    expect(res.selected.freight).toBe(49);
  });

  it("builds valid Bigship domestic_b2c payload whose product line sum matches MasterOrderInvoiceAmount", () => {
    const payload = buildBigshipDomesticB2cPayload({
      order: {
        id: "e10a26b2-6581-424a-9ad9-90bc02d5a3ef",
        created_at: "2026-12-12T10:15:30.000Z",
        subtotal: 490,
        total: 469, // after discount / shipping adjustment
        address_snapshot: {
          full_name: "Aarav Sharma",
          email: "aarav@example.com",
          phone: "+91 98765-43210",
          address_line1: "Flat 202, Green Park",
          city: "New Delhi",
          state: "Delhi",
          pincode: "110016",
        },
      },
      orderItems: [
        { product_name: "UVEDIQ Ashwagandha Capsules", quantity: 1, price: 265 },
        { product_name: "UVEDIQ Moringa Powder 200g", quantity: 1, price: 225 },
      ],
      warehouseId: 258,
      paymentModeId: 1,
      packageWeightKg: 0.5,
      packageLengthCm: 15,
      packageBreadthCm: 12,
      packageHeightCm: 8,
    });

    expect(payload.segment_type).toBe("domestic_b2c");
    expect(payload.MasterOrderPickUpLocation).toBe(258);
    expect(payload.MasterOrderShippingMobileNo).toBe("9876543210");
    expect(payload.MasterOrderShippingZipCode).toBe("110016");
    expect(payload.MasterOrderDate).toBe("2026-12-12 10:15:30");

    const sumProducts = payload.boxes[0].products.reduce((acc, p) => acc + p.totalAmount, 0);
    expect(Math.round(sumProducts * 100) / 100).toBe(payload.MasterOrderInvoiceAmount);
    expect(payload.MasterOrderInvoiceAmount).toBe(469);
  });

  it("normalizes Indian phone numbers and UTC date formatting safely", () => {
    expect(sanitizeIndianPhone10("+91 9876543210")).toBe("9876543210");
    expect(formatBigshipUtcDate("2026-12-12T05:04:03Z")).toBe("2026-12-12 05:04:03");
  });
});
