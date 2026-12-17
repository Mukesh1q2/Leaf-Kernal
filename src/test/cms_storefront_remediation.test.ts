import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [], error: null }),
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
  },
}));

import { getBannerEffectiveStatus } from "@/lib/bannerStatus";
import { normalizeAndValidatePincodeRows, buildPincodeCsvTemplate } from "@/lib/pincodeImport";
import { sanitizeActivityDetails } from "@/lib/adminActivityLog";
import { validateQuizConfig, isProductEligibleForQuiz, DEFAULT_QUIZ_CONFIG } from "@/lib/quiz";
import { DEFAULT_ANNOUNCEMENT_BAR } from "@/lib/announcements";

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), "utf-8");

describe("Leaf & Kernel CMS + Storefront Remediation Suite", () => {
  it("1. Categories, Contact/WhatsApp routing & GSTIN canonical precedence", () => {
    const settingsSrc = readRepoFile("src/hooks/useStoreSettings.ts");
    expect(settingsSrc).toContain("07AANFL1400G1ZO");
    expect(settingsSrc).toContain("home_best_sellers_enabled");
    expect(settingsSrc).toContain("home_trending_enabled");

    const footerSrc = readRepoFile("src/components/Footer.tsx");
    expect(footerSrc).toContain("wa.me");
    expect(footerSrc).not.toContain('label: "Contact Customer Care", to: "/contact"');

    const mobileNavSrc = readRepoFile("src/components/MobileBottomNav.tsx");
    expect(mobileNavSrc).toContain("https://wa.me/");

    const headerSrc = readRepoFile("src/components/Header.tsx");
    expect(headerSrc).toContain('.filter((c: any) => c.slug !== "bundles")');
  });

  it("2. Banner effective status helper detects Live, Scheduled, Expired, and Inactive accurately", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    expect(getBannerEffectiveStatus({ is_active: false }, now)).toBe("Inactive");
    expect(
      getBannerEffectiveStatus(
        { is_active: true, starts_at: "2026-12-18T00:00:00Z" },
        now
      )
    ).toBe("Scheduled");
    expect(
      getBannerEffectiveStatus(
        { is_active: true, ends_at: "2026-12-16T23:59:59Z" },
        now
      )
    ).toBe("Expired");
    expect(
      getBannerEffectiveStatus(
        {
          is_active: true,
          starts_at: "2026-12-01T00:00:00Z",
          ends_at: "2026-12-30T00:00:00Z",
        },
        now
      )
    ).toBe("Live");

    const adminBannersSrc = readRepoFile("src/pages/admin/AdminBanners.tsx");
    expect(adminBannersSrc).not.toContain('value="announcement"');
    expect(adminBannersSrc).toContain("getBannerEffectiveStatus");

    const heroSrc = readRepoFile("src/components/HeroSection.tsx");
    expect(heroSrc).toContain('order("created_at", { ascending: false })');
    expect(heroSrc).toContain("prefersReducedMotion");
  });

  it("3. Quiz excludes inactive/bundles categories, respects disabled steps, and uses atomic RPCs", () => {
    expect(
      isProductEligibleForQuiz({
        is_active: true,
        stock_quantity: 5,
        category: { slug: "capsules", is_active: true },
      })
    ).toBe(true);
    expect(
      isProductEligibleForQuiz({
        is_active: true,
        stock_quantity: 5,
        category: { slug: "bundles", is_active: true },
      })
    ).toBe(false);
    expect(
      isProductEligibleForQuiz({
        is_active: true,
        stock_quantity: 5,
        category: { slug: "retired", is_active: false },
      })
    ).toBe(false);

    const allDisabled = {
      ...DEFAULT_QUIZ_CONFIG,
      steps: DEFAULT_QUIZ_CONFIG.steps.map((s) => ({ ...s, enabled: false })),
    };
    const disabledCheck = validateQuizConfig(allDisabled, ["immunity"]);
    expect(disabledCheck.valid).toBe(false);

    const formatDisabled = {
      ...DEFAULT_QUIZ_CONFIG,
      steps: DEFAULT_QUIZ_CONFIG.steps.map((s) =>
        s.type === "format" ? { ...s, enabled: false } : s
      ),
    };
    expect(validateQuizConfig(formatDisabled, ["immunity", "sleep-care", "mind-focus", "heart", "heart-care", "nutrition-support"]).valid).toBe(true);

    const adminQuizSrc = readRepoFile("src/pages/admin/AdminQuiz.tsx");
    expect(adminQuizSrc).toContain("publish_quiz_version");
    expect(adminQuizSrc).toContain("rollback_quiz_version");
  });

  it("4. Announcements preserve focus-within pause, draft state banner, and RPC sync", () => {
    expect(DEFAULT_ANNOUNCEMENT_BAR.status).toBe("published");
    const stripSrc = readRepoFile("src/components/StorefrontPromoStrip.tsx");
    expect(stripSrc).toContain("e.currentTarget.contains(e.relatedTarget");
    expect(stripSrc).toContain("motion-safe:animate-pulse");

    const adminAnnSrc = readRepoFile("src/pages/admin/AdminAnnouncements.tsx");
    expect(adminAnnSrc).toContain("New unsaved announcement draft");
    const annLibSrc = readRepoFile("src/lib/announcements.ts");
    expect(annLibSrc).toContain("save_announcement_display_settings");
  });

  it("5. Verified product reviews use RPCs cleanly without broken FK embeds", () => {
    const revSrc = readRepoFile("src/components/ProductReviews.tsx");
    expect(revSrc).toContain("get_product_approved_reviews");
    expect(revSrc).toContain("can_user_review_product");
    expect(revSrc).not.toContain("profiles:user_id(");
    expect(revSrc).toContain("awaiting moderation approval");
  });

  it("6. Referral 10% single-use coupon messaging, Account link, and OAuth persistence", () => {
    const refSrc = readRepoFile("src/pages/ReferralProgram.tsx");
    expect(refSrc).toContain("10%");
    expect(refSrc).toContain("issued_for_user_id");
    expect(refSrc).toContain(".maybeSingle()");
    expect(refSrc).not.toContain("₹100");

    const accountSrc = readRepoFile("src/pages/Account.tsx");
    expect(accountSrc).toContain('to="/referral"');

    const authSrc = readRepoFile("src/pages/Auth.tsx");
    expect(authSrc).toContain("localStorage.setItem(\"lk_referral_code\"");
    const authCtxSrc = readRepoFile("src/contexts/AuthContext.tsx");
    expect(authCtxSrc).toContain("localStorage.getItem(\"lk_referral_code\")");
  });

  it("7. Pincode CSV/XLSX parser validates formats, duplicates, and global pause state", () => {
    const template = buildPincodeCsvTemplate();
    expect(template).toContain("pincode,city,state,estimated_days,cod_available");

    const missingCol = normalizeAndValidatePincodeRows([{ city: "Delhi" }]);
    expect(missingCol.missingRequiredColumns).toContain("pincode");

    const parsed = normalizeAndValidatePincodeRows([
      { Pincode: "110001", City: "New Delhi", State: "Delhi", estimated_days: "2", cod_available: "yes" },
      { Pincode: "110001", City: "Duplicate", State: "Delhi", estimated_days: "3", cod_available: "true" },
      { Pincode: "012345", City: "Bad Pin", State: "X", estimated_days: "3", cod_available: "true" },
      { Pincode: "400001", City: "Mumbai", State: "Maharashtra", estimated_days: "99", cod_available: "true" },
      { Pincode: "560001", City: "Bengaluru", State: "Karnataka", estimated_days: "4", cod_available: "no" },
    ]);

    expect(parsed.missingRequiredColumns).toHaveLength(0);
    expect(parsed.validRows).toHaveLength(2);
    expect(parsed.validRows[0].cod_available).toBe(true);
    expect(parsed.validRows[1].cod_available).toBe(false);
    expect(parsed.duplicatePincodes).toEqual(["110001"]);
    expect(parsed.invalidRows).toHaveLength(2);

    const pinSvcSrc = readRepoFile("src/lib/pincodeService.ts");
    expect(pinSvcSrc).toContain("disabled_manual_check");
    expect(pinSvcSrc).toContain("pincode_check_enabled");
  });

  it("8. Blog featured/inline image upload & Media library folder indexing", () => {
    const adminBlogSrc = readRepoFile("src/pages/admin/AdminBlog.tsx");
    expect(adminBlogSrc).toContain("<ImageUpload");
    expect(adminBlogSrc).toContain("featured_image_alt");
    expect(adminBlogSrc).toContain('imageFolder="blog"');

    const rteSrc = readRepoFile("src/components/RichTextEditor.tsx");
    expect(rteSrc).toContain("ACCEPTED_IMAGE_TYPES");
    expect(rteSrc).toContain("Insert Inline Image");

    const mediaSrc = readRepoFile("src/pages/admin/AdminMedia.tsx");
    expect(mediaSrc).toContain('"blog"');
    expect(mediaSrc).toContain('"banners"');
    expect(mediaSrc).toContain('"bundles"');
  });

  it("9. Cart combined stock, bundle packed shipping dimensions & Activity log redaction", () => {
    const redacted = sanitizeActivityDetails({
      summary: "Updated store settings",
      email: "owner@example.com",
      phone: "9876543210",
      razorpay_secret: "secret_123",
      nested: { address: "123 Street", title: "Safe Title" },
    });
    expect(redacted.summary).toBe("Updated store settings");
    expect(redacted.email).toBe("[redacted]");
    expect(redacted.phone).toBe("[redacted]");
    expect(redacted.razorpay_secret).toBe("[redacted]");
    expect((redacted.nested as any).address).toBe("[redacted]");
    expect((redacted.nested as any).title).toBe("Safe Title");

    const cartCtxSrc = readRepoFile("src/contexts/CartContext.tsx");
    expect(cartCtxSrc).toContain("getReservedInBundlesForProduct");

    const bigshipSrc = readRepoFile("supabase/functions/_shared/bigship-client.ts");
    expect(bigshipSrc).toContain("weight_grams");
    expect(bigshipSrc).toContain("admin_id");

    const adminActSrc = readRepoFile("src/pages/admin/AdminActivity.tsx");
    expect(adminActSrc).toContain("ACTION_OPTIONS");
    expect(adminActSrc).toContain("ENTITY_OPTIONS");
  });

  it("10. Additive SQL migrations include all required RPCs and fixes", () => {
    const m1 = readRepoFile("supabase/migrations/20261217100000_cms_controls_categories_bundles_blog_quiz.sql");
    expect(m1).toContain("publish_quiz_version");
    expect(m1).toContain("rollback_quiz_version");
    expect(m1).toContain("save_announcement_display_settings");
    expect(m1).toContain("07AANFL1400G1ZO");

    const m2 = readRepoFile("supabase/migrations/20261217101000_reviews_referrals_pincodes_activity.sql");
    expect(m2).toContain("get_product_approved_reviews");
    expect(m2).toContain("can_user_review_product");
    expect(m2).toContain("issue_referral_coupon_for_order");
    expect(m2).toContain("bulk_import_serviceable_pincodes");

    const m3 = readRepoFile("supabase/migrations/20261217103000_audit_remediation_cleanup.sql");
    expect(m3).toContain("pincode_check_enabled");
    expect(m3).toContain("location = 'footer_company'");
    expect(m3).toContain("THE POWERHOUSE 4-PACK COMBO");
  });

  it("11. Guards /checkout/success, deduplicates homepage sections & hides double newsletter", () => {
    const checkoutSuccessSrc = readRepoFile("src/pages/CheckoutSuccess.tsx");
    expect(checkoutSuccessSrc).toContain("Checking your order...");
    expect(checkoutSuccessSrc).toContain("We could not verify an order here");
    expect(checkoutSuccessSrc).toContain("isConfirmedOrder");

    const indexSrc = readRepoFile("src/pages/Index.tsx");
    expect(indexSrc).toContain("onLoadedIds={handleBestSellerIds}");
    expect(indexSrc).toContain("excludeIds={trendingExcludeIds}");

    const recSrc = readRepoFile("src/components/RecommendationWidgets.tsx");
    expect(recSrc).toContain("!excluded.has(p.id)");

    const footerSrc = readRepoFile("src/components/Footer.tsx");
    expect(footerSrc).toContain("showCompactNewsletter");

    const navSrc = readRepoFile("src/lib/navigation.ts");
    expect(navSrc).not.toContain('id: "fc-faq"');

    const unsubSrc = readRepoFile("src/pages/Unsubscribe.tsx");
    expect(unsubSrc).toContain("No unsubscribe token was found");

    const actLogSrc = readRepoFile("src/lib/adminActivityLog.ts");
    expect(actLogSrc).toContain("activity audit log could not be recorded");

    const adminBannersSrc = readRepoFile("src/pages/admin/AdminBanners.tsx");
    expect(adminBannersSrc).toContain("expiredActiveBanners.length > 0");

    const bestSellersSrc = readRepoFile("src/components/BestSellers.tsx");
    const carouselSrc = readRepoFile("src/components/ProductCarousel.tsx");
    const shopSrc = readRepoFile("src/pages/Shop.tsx");
    expect(bestSellersSrc).not.toContain("New Launch");
    expect(carouselSrc).not.toContain("New Launch");
    expect(shopSrc).not.toContain("New Launch");
  });
});
