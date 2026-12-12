import { describe, it, expect } from "vitest";
import {
  getLocalFallbackImage,
  buildProductAltText,
  DEFAULT_FALLBACK_IMAGE,
} from "../lib/productImages";

describe("Product Images & Fallback Engine", () => {
  describe("getLocalFallbackImage", () => {
    it("returns authentic UVEDIQ superfood images based on active product keywords", () => {
      const ashwagandha = getLocalFallbackImage("uvediq-ashwagandha-powder-capsules");
      expect(ashwagandha).toContain("uvediq-ashwagandha");

      const moringa = getLocalFallbackImage("uvediq-moringa-powder-200g");
      expect(moringa).toContain("uvediq-moringa");

      const wheatgrass = getLocalFallbackImage("uvediq-wheatgrass-powder-200g");
      expect(wheatgrass).toContain("uvediq-wheatgrass");

      const makhana = getLocalFallbackImage("uvediq-jumbo-phool-makhana-200g");
      expect(makhana).toContain("uvediq-jumbo-makhana");

      const combo = getLocalFallbackImage("powerhouse-trio-combo");
      expect(combo).toBe(DEFAULT_FALLBACK_IMAGE);
    });

    it("falls back gracefully to default superfoods image for retired or unknown slugs", () => {
      expect(getLocalFallbackImage("spirulina-powder-organic")).toBe(DEFAULT_FALLBACK_IMAGE);
      expect(getLocalFallbackImage("mystery-item-xyz")).toBe(DEFAULT_FALLBACK_IMAGE);
      expect(getLocalFallbackImage("")).toBe(DEFAULT_FALLBACK_IMAGE);
      expect(getLocalFallbackImage(null)).toBe(DEFAULT_FALLBACK_IMAGE);
      expect(getLocalFallbackImage(undefined)).toBe(DEFAULT_FALLBACK_IMAGE);
    });
  });

  describe("buildProductAltText", () => {
    it("builds descriptive branded alt text for main product without duplicating brand prefix", () => {
      expect(buildProductAltText("Organic Ashwagandha Root Powder")).toBe(
        "UVEDIQ Organic Ashwagandha Root Powder - Pure Ayurvedic Plant Nutrition"
      );
      expect(buildProductAltText("UVEDIQ Ashwagandha Powder Capsules")).toBe(
        "UVEDIQ Ashwagandha Powder Capsules - Pure Ayurvedic Plant Nutrition"
      );
    });

    it("includes category when provided", () => {
      const alt = buildProductAltText("UVEDIQ Moringa Powder", { category: "Ayurvedic Powders" });
      expect(alt).toBe("UVEDIQ Moringa Powder - Premium Ayurvedic Powders");
    });

    it("includes gallery view index when index > 0", () => {
      const alt = buildProductAltText("UVEDIQ Wheatgrass Powder", { index: 2 });
      expect(alt).toBe("UVEDIQ Wheatgrass Powder - Product view 3");
    });

    it("handles null or undefined name gracefully", () => {
      const alt = buildProductAltText(null);
      expect(alt).toBe("UVEDIQ Ayurvedic Superfood - Pure Ayurvedic Plant Nutrition");
    });
  });
});
