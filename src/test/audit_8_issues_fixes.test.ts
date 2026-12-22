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

import {
  getActiveAnnouncements,
  sanitizeAnnouncementLink,
  type AnnouncementBarConfig,
} from "@/lib/announcements";
import { buildHeaderNavigation, isValidNavigationUrl } from "@/lib/navigation";
import { CURATED_FALLBACK_TESTIMONIALS } from "@/lib/testimonialsData";
import { DEFAULT_QUIZ_CONFIG, scoreProductsForQuiz, validateQuizConfig } from "@/lib/quiz";
import { canAccessRoute } from "@/lib/cmsRoles";

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), "utf-8");

describe("Audit Fixes — 8 Storefront, CMS & Backend Issues", () => {
  it("1. Hardens email registration UI, recovery PKCE, loyalty int cast, and Send Email hook", () => {
    const authSrc = readRepoFile("src/pages/Auth.tsx");
    expect(authSrc).toContain("data.user.identities.length === 0");
    expect(authSrc).toContain("pending_referral_code");
    expect(authSrc).not.toContain("Phone (OTP)");
    expect(authSrc).toContain('htmlFor="auth-email"');

    const resetSrc = readRepoFile("src/pages/ResetPassword.tsx");
    expect(resetSrc).toContain("exchangeCodeForSession");
    expect(resetSrc).toContain("PASSWORD_RECOVERY");

    const loyaltySrc = readRepoFile("src/pages/admin/AdminLoyalty.tsx");
    expect(loyaltySrc).toContain("whole non-negative integer");

    const migrationSrc = readRepoFile(
      "supabase/migrations/20261212120000_auth_announcements_inquiries_nav_newsletter_quiz.sql"
    );
    expect(migrationSrc).toContain("v_raw ~ '^[0-9]+$'");

    const hookSrc = readRepoFile("supabase/functions/auth-send-email/index.ts");
    expect(hookSrc).toContain("verifyStandardWebhookSignature");
    expect(hookSrc).toContain("sendEmailViaConfiguredProvider");

    const configToml = readRepoFile("supabase/config.toml").replace(/\r\n/g, "\n");
    expect(configToml).toContain("[functions.auth-send-email]\nverify_jwt = false");
  });

  it("2 & 3. Supports multiple ordered announcements, zero ghost fallback, and fixed New Announcement UX", () => {
    const now = new Date("2026-12-12T10:00:00Z");
    const list: AnnouncementBarConfig[] = [
      {
        id: "ann-a",
        name: "Lower Priority",
        is_enabled: true,
        status: "published",
        priority: 5,
        sort_order: 20,
        free_shipping_threshold: 999,
        announcement_copy: "Second message",
        coupon_link_mode: "none",
        coupon_template: "",
      },
      {
        id: "ann-b",
        name: "Draft Hidden",
        is_enabled: true,
        status: "draft",
        priority: 100,
        sort_order: 1,
        free_shipping_threshold: 499,
        announcement_copy: "Should never show",
        coupon_link_mode: "none",
        coupon_template: "",
      },
      {
        id: "ann-c",
        name: "Top Priority",
        is_enabled: true,
        status: "published",
        priority: 10,
        sort_order: 10,
        free_shipping_threshold: 799,
        announcement_copy: "Top message above ₹{threshold}",
        link_url: "/bundles",
        link_label: "Shop Combos",
        coupon_link_mode: "none",
        coupon_template: "",
      },
    ];

    const resolved = getActiveAnnouncements(list, [], now);
    expect(resolved.map((r) => r.id)).toEqual(["ann-c", "ann-a"]);
    expect(resolved[0].announcement_copy).toBe("Top message above ₹799");
    expect(resolved[0].link_url).toBe("/bundles");

    expect(sanitizeAnnouncementLink("javascript:alert(1)")).toBeNull();
    expect(sanitizeAnnouncementLink("//evil.com")).toBeNull();
    expect(sanitizeAnnouncementLink("/shop?category=powders")).toBe("/shop?category=powders");

    const adminAnnSrc = readRepoFile("src/pages/admin/AdminAnnouncements.tsx");
    expect(adminAnnSrc).toContain("Creating New Announcement Draft");
    expect(adminAnnSrc).toContain("nameInputRef.current?.focus()");
    expect(adminAnnSrc).toContain("loadData(savedId)");
    expect(adminAnnSrc).not.toContain("announcements.length > 1 &&");

    const promoStripSrc = readRepoFile("src/components/StorefrontPromoStrip.tsx");
    expect(promoStripSrc).toContain("prefers-reduced-motion: reduce");
    expect(promoStripSrc).toContain('aria-live="polite"');
    expect(promoStripSrc).toContain("Previous announcement");
  });

  it("4. Routes Contact Us through rate-limited Edge Function with failure tracking & staff reply", () => {
    const contactSrc = readRepoFile("src/pages/Contact.tsx");
    expect(contactSrc).toContain("submit-contact-inquiry");
    expect(contactSrc).toContain("contact-website");

    const submitFn = readRepoFile("supabase/functions/submit-contact-inquiry/index.ts");
    const insertIdx = submitFn.indexOf('.from("contact_inquiries")');
    const mailIdx = submitFn.indexOf("sendEmailViaConfiguredProvider(");
    expect(insertIdx).toBeGreaterThan(-1);
    expect(mailIdx).toBeGreaterThan(insertIdx);
    expect(submitFn).toContain("check_rate_limit");

    const replyFn = readRepoFile("supabase/functions/reply-contact-inquiry/index.ts");
    expect(replyFn).toContain("retry_admin_alert");
    expect(replyFn).toContain("send_reply");

    const adminInqSrc = readRepoFile("src/pages/admin/AdminInquiries.tsx");
    expect(adminInqSrc).toContain("retryAlert");
    expect(adminInqSrc).toContain("handleSendReply");
    expect(adminInqSrc).toContain("AdminPaginationBar");
  });

  it("5. Validates URLs & builds CMS-driven Header/Drawer/Footer navigation with fallbacks", () => {
    expect(isValidNavigationUrl("/blog")).toBe(true);
    expect(isValidNavigationUrl("https://leafandkernel.com/blog")).toBe(true);
    expect(isValidNavigationUrl("javascript:alert(1)")).toBe(false);
    expect(isValidNavigationUrl("//attacker.com")).toBe(false);
    expect(isValidNavigationUrl("data:text/html,xss")).toBe(false);

    const nodes = buildHeaderNavigation(
      [
        { id: "1", location: "header", parent_id: null, label: "Shop", url: "/shop", is_external: false, open_in_new_tab: false, sort_order: 10, is_active: true },
        { id: "2", location: "header", parent_id: null, label: "Journal", url: "/blog", is_external: false, open_in_new_tab: false, sort_order: 20, is_active: true },
        { id: "3", location: "header", parent_id: null, label: "Hidden", url: "/secret", is_external: false, open_in_new_tab: false, sort_order: 30, is_active: false },
      ],
      [{ slug: "powders", name: "Superfood Powders" }]
    );
    expect(nodes.map((n) => n.label)).toEqual(["Shop", "Journal"]);
    expect(nodes[0].children?.map((c) => c.label)).toEqual(["All Products", "Superfood Powders"]);

    const headerSrc = readRepoFile("src/components/Header.tsx");
    expect(headerSrc).toContain("hasAnyCmsRole");
    expect(headerSrc).toContain("buildHeaderNavigation");

    expect(canAccessRoute(["editor"], "/admin/navigation")).toBe(true);
    expect(canAccessRoute(["customer_support"], "/admin/navigation")).toBe(false);
  });

  it("6. Removes hardcoded Reviews / customer-stories fallback while keeping ProductReviews intact", () => {
    expect(CURATED_FALLBACK_TESTIMONIALS).toHaveLength(0);

    const testimonialsSrc = readRepoFile("src/components/Testimonials.tsx");
    expect(testimonialsSrc).not.toContain("Verified Customer Stories");
    expect(testimonialsSrc).not.toContain("CURATED_FALLBACK_TESTIMONIALS");
    expect(testimonialsSrc).toContain("testimonials.length === 0");

    const testimonialsDataSrc = readRepoFile("src/lib/testimonialsData.ts");
    expect(testimonialsDataSrc).not.toContain("Dr. Ananya Sen");
    expect(testimonialsDataSrc).not.toContain("Vikram Malhotra");
    expect(testimonialsDataSrc).not.toContain("Ritika Sharma");

    const productReviewsSrc = readRepoFile("src/components/ProductReviews.tsx");
    expect(productReviewsSrc).toContain("Verified Reviews");
    expect(productReviewsSrc).toContain("delivered");
  });

  it("7. Completes Newsletter signup, welcome/unsubscribe Edge Function, and Admin viewer", () => {
    const newsletterSrc = readRepoFile("src/components/Newsletter.tsx");
    expect(newsletterSrc).toContain("newsletter-action");
    expect(newsletterSrc).toContain("compact");

    const footerSrc = readRepoFile("src/components/Footer.tsx");
    expect(footerSrc).toContain('<Newsletter variant="compact" />');

    const newsletterFn = readRepoFile("supabase/functions/newsletter-action/index.ts");
    expect(newsletterFn).toContain("unsubscribe_token");
    expect(newsletterFn).toContain("/unsubscribe?token=");
    expect(newsletterFn).toContain("check_rate_limit");

    const unsubPage = readRepoFile("src/pages/Unsubscribe.tsx");
    expect(unsubPage).toContain('action: "unsubscribe"');
    expect(canAccessRoute(["content_manager"], "/admin/newsletter")).toBe(true);
    expect(canAccessRoute(["customer_support"], "/admin/newsletter")).toBe(false);
  });

  it("8. Supports Quiz CMS validation, active age/lifestyle rules, draft preview & rollback", () => {
    const validRes = validateQuizConfig(DEFAULT_QUIZ_CONFIG, [
      "immunity",
      "sleep-care",
      "mind-focus",
      "heart",
      "heart-care",
      "nutrition-support",
    ]);
    expect(validRes.valid).toBe(true);

    const badConfig = structuredClone(DEFAULT_QUIZ_CONFIG);
    badConfig.steps[1].options[0].targetConcerns = ["gut-care"];
    const badRes = validateQuizConfig(badConfig, ["immunity"]);
    expect(badRes.valid).toBe(false);
    expect(badRes.errors.some((e) => e.includes("inactive concern"))).toBe(true);

    const sampleCatalog = [
      {
        id: "p1",
        name: "Makhana",
        slug: "uvediq-jumbo-phool-makhana-200g",
        is_active: true,
        stock_quantity: 10,
        category: { slug: "roasted-snacks", name: "Roasted Snacks" },
        short_description: "Clean plant fiber and calcium with low glycemic index.",
        benefits: "Heart friendly nutrition",
        ingredients: "Lotus seeds",
        product_health_concerns: [],
      },
    ];

    const scored = scoreProductsForQuiz(sampleCatalog, {
      concerns: [],
      lifestyle: "sedentary",
      ageBand: "46-60",
      format: "any",
    });
    expect(scored).toHaveLength(1);
    expect(scored[0].matchType).toBe("exact");
    expect(scored[0].score).toBeGreaterThanOrEqual(2);
    expect(scored[0].reasons.length).toBeGreaterThanOrEqual(2);

    const adminQuizSrc = readRepoFile("src/pages/admin/AdminQuiz.tsx");
    expect(adminQuizSrc).toContain("rollbackToVersion");
    expect(adminQuizSrc).toContain("/quiz?preview=draft");
    expect(canAccessRoute(["content_manager"], "/admin/quiz")).toBe(true);
  });
});
