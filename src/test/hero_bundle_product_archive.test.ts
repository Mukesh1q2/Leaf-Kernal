import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { resolveHeroQuizCta, validateHeroQuizCtaInput } from "@/lib/heroCta";
import { deriveBundleContent } from "@/lib/bundleContent";

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.join(process.cwd(), relPath), "utf8");

describe("Hero Quiz CTA, Bundle Content Layout & Product Archive/Delete Fixes", () => {
  describe("1. CMS-controlled hero Quiz CTA", () => {
    it("respects global quiz toggle and hero CTA toggle strictly", () => {
      // Global quiz OFF always hides CTA even if hero CTA is ON
      expect(
        resolveHeroQuizCta({
          quiz_enabled: false,
          hero_quiz_cta_enabled: true,
          hero_quiz_cta_label: "Take the Quiz",
          hero_quiz_cta_link: "/quiz",
        })
      ).toBeNull();

      // Hero CTA OFF hides CTA even if global quiz is ON
      expect(
        resolveHeroQuizCta({
          quiz_enabled: true,
          hero_quiz_cta_enabled: false,
          hero_quiz_cta_label: "Take the Quiz",
          hero_quiz_cta_link: "/quiz",
        })
      ).toBeNull();

      // Both ON + valid internal link
      expect(
        resolveHeroQuizCta({
          quiz_enabled: true,
          hero_quiz_cta_enabled: true,
          hero_quiz_cta_label: "Find Your Blend",
          hero_quiz_cta_link: "/quiz",
        })
      ).toEqual({ label: "Find Your Blend", href: "/quiz", isExternal: false });

      // Unsafe schemes are rejected
      expect(
        resolveHeroQuizCta({
          quiz_enabled: true,
          hero_quiz_cta_enabled: true,
          hero_quiz_cta_label: "Bad Link",
          hero_quiz_cta_link: "javascript:alert(1)",
        })
      ).toBeNull();

      expect(
        resolveHeroQuizCta({
          quiz_enabled: true,
          hero_quiz_cta_enabled: true,
          hero_quiz_cta_label: "External",
          hero_quiz_cta_link: "https://example.com/quiz",
        })
      ).toEqual({ label: "External", href: "https://example.com/quiz", isExternal: true });
    });

    it("validates CMS hero CTA inputs clearly", () => {
      expect(validateHeroQuizCtaInput(true, "", "/quiz", true).valid).toBe(false);
      expect(validateHeroQuizCtaInput(true, "Quiz", "//evil.com", true).valid).toBe(false);
      expect(validateHeroQuizCtaInput(true, "Quiz", "/quiz", false).valid).toBe(false);
      expect(validateHeroQuizCtaInput(false, "", "", false).valid).toBe(true);
      expect(validateHeroQuizCtaInput(true, "Take Quiz", "/quiz", true).valid).toBe(true);
    });

    it("removes hardcoded /quiz CTA from both HeroSection branches and adds CMS preview", () => {
      const heroSrc = readRepoFile("src/components/HeroSection.tsx");
      const settingsSrc = readRepoFile("src/pages/admin/AdminSettings.tsx");

      expect(heroSrc).toContain("resolveHeroQuizCta(settings)");
      expect(heroSrc).not.toContain('to="/quiz"');
      expect(heroSrc).not.toContain("Take the 60s Quiz");
      expect(settingsSrc).toContain("hero_quiz_cta_enabled");
      expect(settingsSrc).toContain("Live Hero CTA Preview:");
      expect(settingsSrc).toContain("validateHeroQuizCtaInput");
    });
  });

  describe("2. Bundle detail page content layout", () => {
    it("uses CMS short_summary and suppresses duplicate long description", () => {
      const duplicate = deriveBundleContent({
        name: "Powerhouse Trio",
        short_summary: "Daily vitality trio with pure botanicals.",
        description: "Daily vitality trio with pure botanicals.",
      });
      expect(duplicate.summary).toBe("Daily vitality trio with pure botanicals.");
      expect(duplicate.hasLongDescription).toBe(false);
      expect(duplicate.longDescription).toBeNull();

      const separate = deriveBundleContent({
        name: "Powerhouse Trio",
        short_summary: "Daily vitality trio.",
        description: "Full botanical guide covering ingredients, routine timing, and storage instructions.",
      });
      expect(separate.summary).toBe("Daily vitality trio.");
      expect(separate.hasLongDescription).toBe(true);
      expect(separate.longDescription).toContain("storage instructions");
    });

    it("derives a concise intro and expandable detail when short_summary is empty", () => {
      const longText =
        "This curated combo combines Ashwagandha capsules, Moringa powder, and Wheatgrass powder for everyday wellness. Each pouch is lab-tested for purity with zero added preservatives and packed fresh in Rohini, New Delhi so you get authentic Ayurvedic quality in every serving.";
      const layout = deriveBundleContent({
        name: "Powerhouse Trio",
        description: longText,
      });

      expect(layout.summary.length).toBeLessThan(longText.length);
      expect(layout.summary).toContain("everyday wellness.");
      expect(layout.hasLongDescription).toBe(true);
      expect(layout.longDescription).toBe(longText);

      const shortOnly = deriveBundleContent({
        name: "Starter Pack",
        description: "Two bestselling superfoods in one pack.",
      });
      expect(shortOnly.hasLongDescription).toBe(false);
    });

    it("wires accessible expandable details in BundleDetail and CMS field in AdminBundles", () => {
      const detailSrc = readRepoFile("src/pages/BundleDetail.tsx");
      const adminBundlesSrc = readRepoFile("src/pages/admin/AdminBundles.tsx");

      expect(detailSrc).toContain("deriveBundleContent");
      expect(detailSrc).toContain("More about this combo");
      expect(detailSrc).toContain("aria-expanded={detailsExpanded}");
      expect(detailSrc).toContain('aria-controls="bundle-more-details-panel"');
      expect(adminBundlesSrc).toContain("short_summary");
      expect(adminBundlesSrc).toContain("p_short_summary");
    });
  });

  describe("3. Product archive and permanent deletion repair", () => {
    it("uses canonical public.stock_movements table and blocks delete when ledger rows exist", () => {
      const sql = readRepoFile(
        "supabase/migrations/20261220110000_hero_quiz_cta_bundle_summary_product_archive.sql"
      );

      expect(sql).toContain("FROM public.stock_movements WHERE product_id = p_product_id");
      expect(sql).not.toContain("FROM public.inventory_movements");
      expect(sql).toContain("immutable stock movement ledger entry(ies)");
      expect(sql).toContain("ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false");
      expect(sql).toContain("INSERT INTO public.admin_activity_log");
      expect(sql).toContain("CASE WHEN v_mode = 'delete' THEN 'delete' ELSE 'archive' END");
    });

    it("fixes AdminProducts fallback queries, reference display, archived badge & filter", () => {
      const adminProductsSrc = readRepoFile("src/pages/admin/AdminProducts.tsx");

      expect(adminProductsSrc).not.toContain('.from("product_reviews")');
      expect(adminProductsSrc).toContain('.from("reviews")');
      expect(adminProductsSrc).toContain('.from("stock_movements")');
      expect(adminProductsSrc).toContain('value="archived"');
      expect(adminProductsSrc).toContain("Stock Ledger");
      expect(adminProductsSrc).toContain("p.is_archived ?");
      expect(adminProductsSrc).toContain("order_items_total");
    });
  });
});
