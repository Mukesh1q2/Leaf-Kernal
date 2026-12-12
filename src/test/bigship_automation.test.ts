import { describe, it, expect } from "vitest";
import {
  selectPreferredBigshipCourier,
  buildBigshipDomesticB2cPayload,
  calculateOrderParcelDimensions,
  buildBigshipInvoicePdf,
  cancelOrderOnBigship,
  sanitizeIndianPhone10,
  formatBigshipUtcDate,
} from "../../supabase/functions/_shared/bigship-client";
import { mapBigshipTrackingStatus } from "../../supabase/functions/_shared/bigship-tracking-sync";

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

  it("computes single-item and multi-item parcel dimensions and weight dynamically", () => {
    const fallback = { weightKg: 0.25, lengthCm: 15, breadthCm: 12, heightCm: 8 };

    // Single UVEDIQ Jumbo Phool Makhana 200g -> exact 20x10x25cm, 0.2kg
    const makhana = calculateOrderParcelDimensions(
      [{ quantity: 1, product: { weight_grams: 200, length_cm: 20, width_cm: 10, height_cm: 25 } }],
      fallback
    );
    expect(makhana).toEqual({
      weightKg: 0.2,
      totalGrams: 200,
      lengthCm: 20,
      breadthCm: 10,
      heightCm: 25,
    });

    // Single UVEDIQ Ashwagandha Capsules -> exact 5x5x10cm, 0.1kg minimum
    const ashwa = calculateOrderParcelDimensions(
      [{ quantity: 1, product: { weight_grams: 100, length_cm: 5, width_cm: 5, height_cm: 10 } }],
      fallback
    );
    expect(ashwa).toEqual({
      weightKg: 0.1,
      totalGrams: 100,
      lengthCm: 5,
      breadthCm: 5,
      heightCm: 10,
    });

    // 2x Moringa 200g (22x5x15cm each) -> 22x10x15cm, 0.4kg
    const moringa2 = calculateOrderParcelDimensions(
      [{ quantity: 2, product: { weight_grams: 200, length_cm: 22, width_cm: 5, height_cm: 15 } }],
      fallback
    );
    expect(moringa2).toEqual({
      weightKg: 0.4,
      totalGrams: 400,
      lengthCm: 22,
      breadthCm: 10,
      heightCm: 15,
    });

    // Trio Pack (Ashwagandha + Moringa + Wheatgrass) -> 22x15x15cm, 0.5kg
    const trio = calculateOrderParcelDimensions(
      [
        { quantity: 1, product: { weight_grams: 100, length_cm: 5, width_cm: 5, height_cm: 10 } },
        { quantity: 1, product: { weight_grams: 200, length_cm: 22, width_cm: 5, height_cm: 15 } },
        { quantity: 1, product: { weight_grams: 200, length_cm: 22, width_cm: 5, height_cm: 15 } },
      ],
      fallback
    );
    expect(trio).toEqual({
      weightKg: 0.5,
      totalGrams: 500,
      lengthCm: 22,
      breadthCm: 15,
      heightCm: 15,
    });
  });

  it("maps Bigship tracking tags consistently and skips cancel when no Bigship order exists", async () => {
    expect(mapBigshipTrackingStatus("Out for Delivery")).toBe("out_for_delivery");
    expect(mapBigshipTrackingStatus("In-Transit")).toBe("shipped");
    expect(mapBigshipTrackingStatus("Delivered")).toBe("delivered");
    expect(mapBigshipTrackingStatus("RTO Delivered")).toBe("returned");
    expect(mapBigshipTrackingStatus("Manifested")).toBe("packed");

    const mockSupabase = {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { bigship_order_id: null, bigship_sync_status: "not_pushed" } }),
          }),
        }),
      }),
    };

    const res = await cancelOrderOnBigship({ supabase: mockSupabase, orderId: "order-123" });
    expect(res).toEqual({ success: true, skipped: true, orderId: "order-123" });
  });

  it("builds a valid PDF 1.4 invoice buffer for Bigship place-order InvoiceData", () => {
    const pdfBytes = buildBigshipInvoicePdf({
      invoiceNo: "LK-46038A07",
      orderDate: "2026-12-13 00:10:00",
      customerName: "Sonakshi Sharma",
      shippingAddress: "F-6/38 Sector-15 Rohini, New Delhi, Delhi, 110089",
      items: [{ name: "UVEDIQ Jumbo Phool Makhana 200g", quantity: 1, price: 299 }],
      totalAmount: 299,
    });
    const text = new TextDecoder().decode(pdfBytes);

    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(text).toContain("Tax Invoice: LK-46038A07");
    expect(text).toContain("UVEDIQ Jumbo Phool Makhana 200g");
    expect(text).toContain("Total Paid: Rs. 299.00");
    expect(text).toContain("xref");
  });
});
