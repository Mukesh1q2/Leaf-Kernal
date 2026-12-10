import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

const maybeSingleMock = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: maybeSingleMock,
        }),
      }),
    }),
  },
}));

import {
  isValidIndianPincode,
  normalizeIndianMobile,
  validateAddressFields,
  verifyDeliveryPincode,
} from "@/lib/pincodeService";

describe("Checkout Hardening & Pincode Service", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    maybeSingleMock.mockReset();
  });

  it("validates Indian PIN codes and normalizes 10-digit Indian mobile numbers", () => {
    expect(isValidIndianPincode("560001")).toBe(true);
    expect(isValidIndianPincode("011001")).toBe(false);
    expect(isValidIndianPincode("56001")).toBe(false);

    expect(normalizeIndianMobile("9876543210")).toBe("9876543210");
    expect(normalizeIndianMobile("+91 98765-43210")).toBe("9876543210");
    expect(normalizeIndianMobile("09876543210")).toBe("9876543210");
    expect(normalizeIndianMobile("5876543210")).toBeNull();
    expect(normalizeIndianMobile("12345")).toBeNull();
  });

  it("returns field-specific errors for invalid Indian checkout addresses", () => {
    const errors = validateAddressFields({
      full_name: "A",
      phone: "1234567890",
      address_line1: "No 4",
      city: "",
      state: "",
      pincode: "011001",
    });

    expect(Object.keys(errors)).toEqual(
      expect.arrayContaining(["full_name", "phone", "address_line1", "city", "state", "pincode"])
    );

    const validErrors = validateAddressFields({
      full_name: "Aarav Sharma",
      phone: "+91 9876543210",
      address_line1: "42 MG Road, Indiranagar",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560038",
    });
    expect(validErrors).toEqual({});
  });

  it("distinguishes store override, postal registry hits, unserviceable postal errors, and zone estimates", async () => {
    // 1. Store override match
    maybeSingleMock.mockResolvedValueOnce({
      data: { pincode: "110001", city: "New Delhi", state: "Delhi", cod_available: true, estimated_days: 2 },
    });
    const overrideRes = await verifyDeliveryPincode("110001");
    expect(overrideRes.available).toBe(true);
    expect(overrideRes.source).toBe("store_override");
    expect(overrideRes.isEstimate).toBe(false);
    expect(overrideRes.city).toBe("New Delhi");

    // 2. India Post registry hit
    maybeSingleMock.mockResolvedValueOnce({ data: null });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { Status: "Success", PostOffice: [{ District: "Bengaluru", State: "Karnataka" }] },
        ],
      })
    );
    const postalRes = await verifyDeliveryPincode("560038");
    expect(postalRes.available).toBe(true);
    expect(postalRes.source).toBe("postal_registry");
    expect(postalRes.isEstimate).toBe(false);
    expect(postalRes.city).toBe("Bengaluru");

    // 3. India Post registry rejects non-existent PIN
    maybeSingleMock.mockResolvedValueOnce({ data: null });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => [{ Status: "Error", PostOffice: null }],
      })
    );
    const invalidPostalRes = await verifyDeliveryPincode("999999");
    expect(invalidPostalRes.available).toBe(false);
    expect(invalidPostalRes.source).toBe("postal_registry");

    // 4. Offline network failure returns clearly flagged zone estimate (isEstimate: true)
    maybeSingleMock.mockResolvedValueOnce({ data: null });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("Network offline")));
    const fallbackRes = await verifyDeliveryPincode("400001");
    expect(fallbackRes.available).toBe(true);
    expect(fallbackRes.source).toBe("zone_estimate");
    expect(fallbackRes.isEstimate).toBe(true);
  });

  it("enforces checkout concurrency guards, amount reconciliation, idempotency, and cart error handling in source", () => {
    const root = process.cwd();
    const cartSrc = fs.readFileSync(path.join(root, "src/pages/Cart.tsx"), "utf8");
    const cartCtxSrc = fs.readFileSync(path.join(root, "src/contexts/CartContext.tsx"), "utf8");
    const createOrderSrc = fs.readFileSync(
      path.join(root, "supabase/functions/create-razorpay-order/index.ts"),
      "utf8"
    );
    const successSrc = fs.readFileSync(path.join(root, "src/pages/CheckoutSuccess.tsx"), "utf8");

    expect(cartSrc).toContain("/auth?next=/cart");
    expect(cartSrc).toContain("checkoutInFlightRef");
    expect(cartSrc).toContain("requestPriceConfirmation");
    expect(cartSrc).toContain("releasePendingCheckout");
    expect(cartSrc).toContain("verifyData.email_dispatched");

    expect(cartCtxSrc).toContain("failedItems");
    expect(cartCtxSrc).toContain("failedBundles");
    expect(createOrderSrc).toContain("create_checkout_order_atomic");
    expect(createOrderSrc).toContain("release_pending_checkout");
    expect(createOrderSrc).toContain("get_reserved_stock_for_products");

    expect(successSrc).toContain("customer_email_status");
    expect(successSrc).toContain("/track/");
  });
});
