import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { Moon, Leaf, Shield } from "lucide-react";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [], error: null }),
        }),
      }),
    }),
  },
}));

import { resolveConcernIcon, isEmojiIcon, filterActiveStorefrontConcerns } from "@/lib/wellnessConcerns";
import { getBannerStatusDetails, filterLiveHeroBanners } from "@/lib/bannerStatus";
import {
  buildHeaderNavigation,
  DEFAULT_FOOTER_COMPANY_NAV,
  DEFAULT_MOBILE_DRAWER_NAV,
  filterQuizNavItems,
} from "@/lib/navigation";
import { resolveStoreSettings } from "@/hooks/useStoreSettings";

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.join(process.cwd(), relPath), "utf8");

describe("Pre-Launch 9 Fixes Regression Suite", () => {
  it("1. Announcement bar supports continuous marquee with single accessible tree and reduced motion", () => {
    const css = readRepoFile("src/index.css");
    const strip = readRepoFile("src/components/StorefrontPromoStrip.tsx");
    const admin = readRepoFile("src/pages/admin/AdminAnnouncements.tsx");

    expect(css).toContain("@keyframes lk-marquee-left");
    expect(css).toContain("@keyframes lk-marquee-right");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(strip).toContain('displayMode === "marquee" && !prefersReducedMotion');
    expect(strip).toContain('aria-hidden="true"');
    expect(strip).toContain("tabIndex={isDecorativeClone ? -1 : undefined}");
    expect(admin).toContain('value="marquee"');
  });

  it("2. Health concerns render Moon and Leaf as Lucide icons (never raw text) and handle genuine emojis", () => {
    expect(isEmojiIcon("Moon")).toBe(false);
    expect(isEmojiIcon("Leaf")).toBe(false);
    expect(isEmojiIcon("🌿")).toBe(true);
    expect(isEmojiIcon("🛡️")).toBe(true);

    const moon = resolveConcernIcon("Moon", "sleep-care");
    expect(moon.kind).toBe("lucide");
    if (moon.kind === "lucide") expect(moon.Icon).toBe(Moon);

    const leaf = resolveConcernIcon("Leaf", "nutrition-support");
    expect(leaf.kind).toBe("lucide");
    if (leaf.kind === "lucide") expect(leaf.Icon).toBe(Leaf);

    const shield = resolveConcernIcon("Shield", "immunity");
    expect(shield.kind).toBe("lucide");
    if (shield.kind === "lucide") expect(shield.Icon).toBe(Shield);

    const emoji = resolveConcernIcon("🌿", "custom");
    expect(emoji).toEqual({ kind: "emoji", emoji: "🌿" });

    const fallback = resolveConcernIcon("UnknownIconName", "custom-slug");
    expect(fallback.kind).toBe("lucide");
    if (fallback.kind === "lucide") expect(fallback.Icon).toBe(Leaf);

    // CMS-managed visibility: reactivated concerns appear, inactive stay hidden
    const active = filterActiveStorefrontConcerns([
      { slug: "custom-a", name: "Custom A", is_active: true },
      { slug: "custom-b", name: "Custom B", is_active: false },
    ]);
    expect(active.map((c) => c.slug)).toEqual(["custom-a"]);
  });

  it("3. Combos & bundles have a dedicated detail route and avoid nested links", () => {
    const appSrc = readRepoFile("src/App.tsx");
    const detailSrc = readRepoFile("src/pages/BundleDetail.tsx");
    const bundlesSrc = readRepoFile("src/pages/Bundles.tsx");

    expect(appSrc).toContain('path="/bundles/:slug"');
    expect(detailSrc).toContain("addBundleToCart");
    expect(detailSrc).toContain("Combo Not Found");
    expect(bundlesSrc).toContain("/bundles/${bundle.slug}");
    expect(bundlesSrc).toContain("View Combo Details");
  });

  it("4. Product reviews expose pending, approved, and rejected moderation states", () => {
    const reviewsUi = readRepoFile("src/components/ProductReviews.tsx");
    const adminReviews = readRepoFile("src/pages/admin/AdminReviews.tsx");
    const migration = readRepoFile("supabase/migrations/20261220100000_prelaunch_nine_fixes.sql");

    expect(reviewsUi).toContain("moderation_status");
    expect(reviewsUi).toContain("rejection_reason");
    expect(adminReviews).toContain("moderate_product_review");
    expect(adminReviews).toContain('value="rejected"');
    expect(migration).toContain("reviews_moderation_status_check");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.moderate_product_review");
  });

  it("5. Referral registration waits for confirmed email and retains code on transient failure", () => {
    const authCtx = readRepoFile("src/contexts/AuthContext.tsx");
    const authPage = readRepoFile("src/pages/Auth.tsx");

    expect(authCtx).toContain("email_confirmed_at");
    expect(authCtx).toContain("isPermanentFailure");
    expect(authPage).toContain("Supabase has been asked to send an activation link");
    expect(authPage).toContain("handleResendVerification");
  });

  it("6. Quiz navigation obeys quiz_enabled toggle in populated, empty, and fallback menus", () => {
    const headerWhenEnabled = buildHeaderNavigation([], [], true);
    const headerWhenDisabled = buildHeaderNavigation([], [], false);
    expect(headerWhenEnabled.some((i) => i.href === "/quiz")).toBe(true);
    expect(headerWhenDisabled.some((i) => i.href === "/quiz")).toBe(false);

    const footerWhenDisabled = filterQuizNavItems(DEFAULT_FOOTER_COMPANY_NAV, false);
    const footerWhenEnabled = filterQuizNavItems(DEFAULT_FOOTER_COMPANY_NAV, true);
    expect(footerWhenEnabled.some((i) => i.url === "/quiz")).toBe(true);
    expect(footerWhenDisabled.some((i) => i.url === "/quiz")).toBe(false);

    const mobileWhenDisabled = filterQuizNavItems(DEFAULT_MOBILE_DRAWER_NAV, false);
    expect(mobileWhenDisabled.some((i) => i.url === "/quiz")).toBe(false);

    const cmsWithQuiz = [
      { id: "1", location: "header" as const, parent_id: null, label: "Quiz", url: "/quiz", is_external: false, open_in_new_tab: false, sort_order: 10, is_active: true },
      { id: "2", location: "header" as const, parent_id: null, label: "Shop", url: "/shop", is_external: false, open_in_new_tab: false, sort_order: 20, is_active: true },
    ];
    expect(buildHeaderNavigation(cmsWithQuiz, [], false).some((i) => i.href === "/quiz")).toBe(false);
    expect(buildHeaderNavigation(cmsWithQuiz, [], true).some((i) => i.href === "/quiz")).toBe(true);
  });

  it("7. Main banner effective status distinguishes Live, Scheduled, Expired, Inactive, and Blocked", () => {
    const now = new Date("2026-12-20T12:00:00Z");

    expect(getBannerStatusDetails({ is_active: false, position: "hero", title: "A" }, now).status).toBe("Inactive");
    expect(getBannerStatusDetails({ is_active: true, position: "popup", title: "Legacy" }, now).status).toBe("Blocked");
    expect(getBannerStatusDetails({ is_active: true, position: "hero", title: "Past", ends_at: "2026-12-01T00:00:00Z" }, now).status).toBe("Expired");
    expect(getBannerStatusDetails({ is_active: true, position: "hero", title: "Future", starts_at: "2026-12-25T00:00:00Z" }, now).status).toBe("Scheduled");
    expect(getBannerStatusDetails({ is_active: true, position: "hero", title: "Live", starts_at: "2026-12-19T00:00:00Z", ends_at: "2026-12-25T00:00:00Z" }, now).status).toBe("Live");

    const filtered = filterLiveHeroBanners(
      [
        { is_active: true, position: "hero", title: "Second", sort_order: 2, created_at: "2026-12-01T00:00:00Z" },
        { is_active: true, position: "hero", title: "Expired", sort_order: 0, ends_at: "2026-12-10T00:00:00Z" },
        { is_active: true, position: "hero", title: "First", sort_order: 1, created_at: "2026-12-01T00:00:00Z" },
        { is_active: true, position: "promo", title: "Promo", sort_order: 0 },
      ],
      now
    );
    expect(filtered.map((b) => b.title)).toEqual(["First", "Second"]);
  });

  it("8. Refer & Earn tab is present in Account dashboard and backed by RPC migration", () => {
    const accountSrc = readRepoFile("src/pages/Account.tsx");
    const migration = readRepoFile("supabase/migrations/20261220100000_prelaunch_nine_fixes.sql");

    expect(accountSrc).toContain('id: "referrals", label: "Refer & Earn"');
    expect(accountSrc).toContain("get_my_referral_summary");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.get_my_referral_summary");
  });

  it("9. Return policy is CMS-managed with nullable product-level override (default 7 days)", () => {
    const defaults = resolveStoreSettings({});
    expect(defaults.return_policy_summary).toContain("7-day");

    const overridden = resolveStoreSettings({
      return_policy_title: "Custom Returns",
      return_policy_effective_date: "2027-01-01",
      return_policy_html: "<p>Custom policy body</p>",
    });
    expect(overridden.return_policy_title).toBe("Custom Returns");
    expect(overridden.return_policy_effective_date).toBe("2027-01-01");
    expect(overridden.return_policy_html).toBe("<p>Custom policy body</p>");

    const returnPage = readRepoFile("src/pages/ReturnRefundPolicy.tsx");
    const productPage = readRepoFile("src/pages/ProductDetail.tsx");
    const adminProducts = readRepoFile("src/pages/admin/AdminProducts.tsx");

    expect(returnPage).toContain("sanitizeHtml(settings.return_policy_html)");
    expect(returnPage).not.toContain("July 21, 2026");
    expect(productPage).toContain("product.return_policy_override");
    expect(productPage).not.toContain("30 Day Returns");
    expect(adminProducts).toContain("return_policy_override");
  });
});
