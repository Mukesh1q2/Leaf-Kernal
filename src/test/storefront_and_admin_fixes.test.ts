import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          order: async () => ({ data: [], error: null }),
          gt: async () => ({ data: [], error: null }),
        }),
      }),
    }),
  },
}));

import {
  isRetiredHealthConcern,
  filterActiveStorefrontConcerns,
  RETIRED_HEALTH_CONCERN_SLUGS,
} from "@/lib/wellnessConcerns";
import { deriveQuizFormatOptions, scoreProductsForQuiz } from "@/lib/quiz";

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.join(process.cwd(), relPath), "utf8");

describe("Storefront & Admin Fixes Regression Suite", () => {
  describe("1. Retired health concerns removal", () => {
    it("identifies and filters all 6 retired health concerns cleanly", () => {
      const dbConcerns = [
        { slug: "gut-care", name: "Gut Care", is_active: true },
        { slug: "immunity", name: "Immunity", is_active: true },
        { slug: "joint-care", name: "Joint Care", is_active: true },
        { slug: "sleep-care", name: "Sleep Care", is_active: true },
        { slug: "skin-hair", name: "Skin & Hair", is_active: true },
        { slug: "metabolism", name: "Metabolism", is_active: true },
        { slug: "mind-focus", name: "Mind & Focus", is_active: true },
        { slug: "mens-health", name: "Men's Health", is_active: true },
        { slug: "womens-health", name: "Women's Health", is_active: true },
        { slug: "nutrition-support", name: "Nutrition Support", is_active: true },
        { slug: "heart", name: "Heart", is_active: true },
      ];

      expect(isRetiredHealthConcern({ slug: "gut-care", name: "Gut Care", is_active: true })).toBe(true);
      expect(isRetiredHealthConcern({ slug: "radiant-skin-hair", name: "Radiant Skin & Hair", is_active: true })).toBe(true);
      expect(isRetiredHealthConcern({ slug: "womens-health", name: "Women's Health", is_active: true })).toBe(true);
      expect(isRetiredHealthConcern({ slug: "immunity", name: "Immunity", is_active: true })).toBe(false);
      expect(isRetiredHealthConcern({ slug: "immunity", name: "Immunity", is_active: false })).toBe(true);

      const activeOnly = filterActiveStorefrontConcerns(dbConcerns);
      expect(activeOnly.map((c) => c.slug)).toEqual([
        "immunity",
        "sleep-care",
        "mind-focus",
        "nutrition-support",
        "heart",
      ]);
      for (const retiredSlug of RETIRED_HEALTH_CONCERN_SLUGS) {
        expect(activeOnly.some((c) => c.slug === retiredSlug)).toBe(false);
      }
    });

    it("removes hardcoded retired concern fallbacks from storefront components and includes a reversible deactivation migration", () => {
      const filesToAudit = [
        "src/components/Header.tsx",
        "src/components/Footer.tsx",
        "src/components/MobileBottomNav.tsx",
        "src/components/HealthConcerns.tsx",
        "src/pages/Quiz.tsx",
        "src/lib/quiz.ts",
      ];

      const forbiddenPatterns = [
        "gut-care",
        "joint-care",
        "skin-hair",
        "mens-health",
        "womens-health",
        "Gut Care",
        "Joint Care",
        "Skin & Hair",
        "Men's Health",
        "Women's Health",
      ];

      for (const file of filesToAudit) {
        const src = readRepoFile(file);
        for (const pattern of forbiddenPatterns) {
          expect(src).not.toContain(pattern);
        }
      }

      const migrationSql = readRepoFile(
        "supabase/migrations/20261211120000_storefront_concerns_quiz_perf.sql"
      );
      expect(migrationSql).toContain("UPDATE public.health_concerns");
      expect(migrationSql).toContain("SET is_active = false");
      expect(migrationSql).not.toContain("DELETE FROM public.health_concerns");
      expect(migrationSql).not.toContain("DELETE FROM public.product_health_concerns");
    });
  });

  describe("2. Shop by Goal navigation removal", () => {
    it("removes Shop by Goal from header and mobile drawer without breaking /shop concern filtering", () => {
      const headerSrc = readRepoFile("src/components/Header.tsx");
      const mobileSrc = readRepoFile("src/components/MobileBottomNav.tsx");
      const shopSrc = readRepoFile("src/pages/Shop.tsx");

      expect(headerSrc).not.toContain("Shop by Goal");
      expect(mobileSrc).not.toContain("Shop by wellness goal");
      expect(shopSrc).toContain("filterActiveStorefrontConcerns");
      expect(shopSrc).toContain('searchParams.get("concern")');
    });
  });

  describe("3. Quiz alignment with current active offerings", () => {
    const sampleCatalog = [
      {
        id: "p-ashwa",
        name: "UVEDIQ Ashwagandha Powder Capsules",
        slug: "uvediq-ashwagandha-powder-capsules",
        is_active: true,
        stock_quantity: 50,
        rating: 4.8,
        review_count: 4,
        short_description: "Ashwagandha Root Capsules for vitality and stress balance",
        benefits: "Vitality, stress balance, and calm",
        ingredients: "Ashwagandha Root Powder 500 mg",
        category: { slug: "herbal-capsules", name: "Herbal Capsules" },
        product_health_concerns: [
          { health_concerns: { slug: "sleep-care", name: "Sleep Care", is_active: true } },
          { health_concerns: { slug: "joint-care", name: "Joint Care", is_active: true } }, // retired concern must be ignored
        ],
      },
      {
        id: "p-moringa",
        name: "UVEDIQ Moringa Powder 200g",
        slug: "uvediq-moringa-powder-200g",
        is_active: true,
        stock_quantity: 10,
        rating: 0,
        review_count: 0,
        short_description: "Premium Moringa Leaf Powder",
        benefits: "Vitamins, minerals, and antioxidant everyday nutrition",
        ingredients: "Moringa Leaf Powder 100%",
        category: { slug: "ayurvedic-powders", name: "Ayurvedic Powders" },
        product_health_concerns: [],
      },
      {
        id: "p-oos",
        name: "Sold Out Tea",
        slug: "sold-out-tea",
        is_active: true,
        stock_quantity: 0,
        category: { slug: "teas-infusions", name: "Teas & Infusions" },
        product_health_concerns: [],
      },
      {
        id: "p-inactive",
        name: "Retired Ghee",
        slug: "retired-ghee",
        is_active: false,
        stock_quantity: 20,
        category: { slug: "oils-ghee", name: "Oils & Ghee" },
        product_health_concerns: [],
      },
    ];

    it("derives available quiz format choices strictly from active in-stock categories", () => {
      const formats = deriveQuizFormatOptions(sampleCatalog);
      expect(formats.map((f) => f.id)).toEqual(["herbal-capsules", "ayurvedic-powders", "any"]);
      expect(formats.some((f) => f.id === "teas-infusions")).toBe(false);
      expect(formats.some((f) => f.id === "oils-ghee")).toBe(false);
    });

    it("excludes retired concerns, inactive/OOS items, and handles small match counts cleanly", () => {
      const results = scoreProductsForQuiz(
        sampleCatalog,
        { concerns: ["sleep-care", "joint-care"], lifestyle: "stressed", ageBand: "31-45", format: "herbal-capsules" },
        6,
        { "sleep-care": "Sleep Care", "joint-care": "Joint Care" }
      );

      expect(results.some((r) => r.product.id === "p-oos")).toBe(false);
      expect(results.some((r) => r.product.id === "p-inactive")).toBe(false);
      expect(results[0].product.id).toBe("p-ashwa");
      expect(results[0].matchType).toBe("exact");
      expect(results[0].reasons.join(" ")).not.toContain("Joint Care");
      // Small catalog still returns active catalog alternatives cleanly labeled `catalog`
      const extra = results.find((r) => r.product.id === "p-moringa");
      expect(extra?.matchType).toBe("catalog");
    });

    it("removes unverified dosage wording and hardcoded unavailable formats from Quiz page", () => {
      const quizSrc = readRepoFile("src/pages/Quiz.tsx");
      expect(quizSrc).not.toContain("tune dosages");
      expect(quizSrc).not.toContain("Oils & Ghee");
      expect(quizSrc).not.toContain("Teas & Infusions");
    });
  });

  describe("4. Combos/Bundles page & cart behavior", () => {
    it("supports /bundles and /combos routes, error retry, accurate totals, and active item checks", () => {
      const appSrc = readRepoFile("src/App.tsx");
      const bundlesSrc = readRepoFile("src/pages/Bundles.tsx");
      const cartCtxSrc = readRepoFile("src/contexts/CartContext.tsx");

      expect(appSrc).toContain('path="/bundles"');
      expect(appSrc).toContain('path="/combos"');

      expect(bundlesSrc).toContain("Try Again");
      expect(bundlesSrc).toContain("computedItemTotal");
      expect(bundlesSrc).toContain("hasUnavailableItem");
      expect(bundlesSrc).toContain("outOfStock");
      expect(bundlesSrc).toContain('from("product_bundles")');
      expect(bundlesSrc).toContain("is_value_pack");
      expect(bundlesSrc).toContain("/product/${item.product.slug}");

      expect(cartCtxSrc).toContain("row.products.is_active === false");
      expect(cartCtxSrc).toContain("activeItems.length >= expectedCount");
    });
  });

  describe("5. Blog & FAQ visibility, draft privacy, and safe HTML rendering", () => {
    it("supports /blog, /blogs, /faq, /faqs routes with empty/error states and draft privacy", () => {
      const appSrc = readRepoFile("src/App.tsx");
      const blogSrc = readRepoFile("src/pages/Blog.tsx");
      const blogPostSrc = readRepoFile("src/pages/BlogPost.tsx");
      const faqSrc = readRepoFile("src/pages/FAQ.tsx");

      expect(appSrc).toContain('path="/blog"');
      expect(appSrc).toContain('path="/blogs"');
      expect(appSrc).toContain('path="/faq"');
      expect(appSrc).toContain('path="/faqs"');

      expect(blogSrc).toContain("No Journal Articles Published Yet");
      expect(blogSrc).toContain("Unable to Load Blog");
      expect(blogSrc).toContain('.eq("is_published", true)');

      expect(blogPostSrc).toContain("isPreviewRequested && isAuthorizedPreview");
      expect(blogPostSrc).toContain("sanitizeHtml");

      expect(faqSrc).toContain('.eq("is_active", true)');
      expect(faqSrc).toContain("sanitizeHtml");
      expect(faqSrc).toContain("Retry");
    });
  });

  describe("6. Admin loading performance & state resilience", () => {
    it("optimizes queries, lazy-loads RichTextEditor, debounces realtime listeners, and surfaces loading/error states", () => {
      const adminOrdersSrc = readRepoFile("src/pages/admin/AdminOrders.tsx");
      const adminProductsSrc = readRepoFile("src/pages/admin/AdminProducts.tsx");
      const adminBlogSrc = readRepoFile("src/pages/admin/AdminBlog.tsx");
      const adminDeliveriesSrc = readRepoFile("src/pages/admin/AdminDeliveries.tsx");
      const adminAnalyticsSrc = readRepoFile("src/pages/admin/AdminAnalytics.tsx");
      const adminCustomersSrc = readRepoFile("src/pages/admin/AdminCustomers.tsx");
      const adminUsersSrc = readRepoFile("src/pages/admin/AdminUsers.tsx");
      const adminLayoutSrc = readRepoFile("src/components/admin/AdminLayout.tsx");
      const viteCfgSrc = readRepoFile("vite.config.ts");

      expect(adminOrdersSrc).not.toContain('.select("*")');
      expect(adminOrdersSrc).toContain(".range(from, to)");
      expect(adminOrdersSrc).toContain("AdminErrorBanner");
      expect(adminOrdersSrc).toContain("debounceTimerRef");

      expect(adminProductsSrc).toContain('lazy(() => import("@/components/RichTextEditor"))');
      expect(adminProductsSrc).toContain("AdminPaginationBar");
      expect(adminBlogSrc).toContain('lazy(() => import("@/components/RichTextEditor"))');

      expect(adminDeliveriesSrc).toContain('.in("order_id", orderIds)');
      expect(adminDeliveriesSrc).not.toContain("bigship_raw");
      expect(adminDeliveriesSrc).toContain("debounceRef");

      expect(adminAnalyticsSrc).toContain("Promise.all([");
      expect(adminAnalyticsSrc).toContain("AdminErrorBanner");

      expect(adminCustomersSrc).toContain("Promise.all([");
      expect(adminCustomersSrc).toContain("AdminErrorBanner");

      expect(adminUsersSrc).toContain("Promise.all([");
      expect(adminUsersSrc).toContain("AdminErrorBanner");

      expect(adminLayoutSrc).toContain("verifiedUserIdRef");
      expect(adminLayoutSrc).toContain("roleError");

      expect(viteCfgSrc).toContain("manualChunks");
    });
  });
});
