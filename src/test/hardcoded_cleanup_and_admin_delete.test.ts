import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { resolveProductDeleteMode } from "../lib/cmsValidation";
import { DEFAULT_STORE_SETTINGS, resolveStoreSettings } from "../hooks/useStoreSettings";
import { generateOrganizationSchema, generateProductSchema } from "../lib/seo";

describe("Draft Product Deletion & Hardcoded Cleanup Regression", () => {
  it("moves active referenced products to Draft while permanently deleting referenced Drafts", () => {
    expect(
      resolveProductDeleteMode({ isActive: true, orderCount: 2, bundleCount: 0 })
    ).toBe("move_to_draft");

    expect(
      resolveProductDeleteMode({ isActive: false, orderCount: 2, bundleCount: 1 })
    ).toBe("delete_referenced_draft");

    expect(
      resolveProductDeleteMode({ isActive: false, orderCount: 0, bundleCount: 0 })
    ).toBe("delete_unreferenced");
  });

  it("resolves configurable standard shipping fee, GST rate, and empty social URLs", () => {
    expect(DEFAULT_STORE_SETTINGS.standard_shipping_fee).toBe(79);
    expect(DEFAULT_STORE_SETTINGS.gst_rate_pct).toBe(18);
    expect(DEFAULT_STORE_SETTINGS.youtube_url).toBe("");
    expect(DEFAULT_STORE_SETTINGS.twitter_url).toBe("");

    const resolved = resolveStoreSettings({
      standard_shipping_fee: "99",
      gst_rate_pct: "12",
      instagram_url: "",
      youtube_url: "",
      facebook_url: "https://facebook.com/leafandkernel",
    });

    expect(resolved.standard_shipping_fee).toBe(99);
    expect(resolved.gst_rate_pct).toBe(12);
    expect(resolved.instagram_url).toBe(DEFAULT_STORE_SETTINGS.instagram_url);
    expect(resolved.youtube_url).toBe("");
    expect(resolved.facebook_url).toBe("https://facebook.com/leafandkernel");
  });

  it("builds organization and product JSON-LD without empty social links or placeholder.svg", () => {
    const org = generateOrganizationSchema({
      store_name: "UVEDIQ",
      support_phone: "+91 8796745590",
      contact_email: "customercare@leafandkernel.com",
      instagram_url: "https://instagram.com/leafandkernel",
      facebook_url: "",
      youtube_url: "",
      twitter_url: "",
    });
    expect(org.name).toBe("UVEDIQ");
    expect(org.sameAs).toEqual(["https://instagram.com/leafandkernel"]);

    const prod = generateProductSchema({
      id: "p-1",
      name: "UVEDIQ Moringa Powder 200g",
      slug: "uvediq-moringa-powder-200g",
      price: 225,
      stock_quantity: 100,
    });
    expect(prod?.image).toEqual(["https://www.leafandkernel.com/logo.png"]);
  });

  it("ships clean sitemap.xml with active UVEDIQ slugs and zero discontinued URLs", () => {
    const sitemap = fs.readFileSync(path.resolve(process.cwd(), "public/sitemap.xml"), "utf8");
    expect(sitemap).toContain("uvediq-ashwagandha-powder-capsules");
    expect(sitemap).toContain("uvediq-moringa-powder-200g");
    expect(sitemap).toContain("uvediq-wheatgrass-powder-200g");
    expect(sitemap).toContain("uvediq-jumbo-phool-makhana-200g");
    expect(sitemap).toContain("powerhouse-trio-combo");

    expect(sitemap).not.toContain("/product/spirulina");
    expect(sitemap).not.toContain("/product/brahmi");
    expect(sitemap).not.toContain("/product/shilajit");
    expect(sitemap).not.toContain("/product/tulsi-tea");
  });
});
