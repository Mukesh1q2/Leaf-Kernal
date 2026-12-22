import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  HERO_BANNERS_CACHE_KEY,
  clearHeroBannersCache,
} from "@/lib/bannerStatus";

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), "utf8");

describe("Quick Wins & Security Hardening", () => {
  it("mounts ErrorBoundary around both storefront and admin shells", () => {
    const boundary = readRepoFile("src/components/ErrorBoundary.tsx");
    const app = readRepoFile("src/App.tsx");
    const adminLayout = readRepoFile("src/components/admin/AdminLayout.tsx");

    expect(boundary).toContain("getDerivedStateFromError");
    expect(boundary).toContain("componentDidCatch");
    expect(boundary).toContain("import.meta.env.DEV");
    expect(app).toContain('<ErrorBoundary scope="storefront">');
    expect(adminLayout).toContain('<ErrorBoundary scope="admin">');
  });

  it("exports shared hero banner cache key and invalidates it on every AdminBanners mutation", () => {
    expect(HERO_BANNERS_CACHE_KEY).toBe("lk_hero_banners_cache_v1");

    window.sessionStorage.setItem(HERO_BANNERS_CACHE_KEY, "[]");
    clearHeroBannersCache();
    expect(window.sessionStorage.getItem(HERO_BANNERS_CACHE_KEY)).toBeNull();

    const heroSection = readRepoFile("src/components/HeroSection.tsx");
    expect(heroSection).toContain("HERO_BANNERS_CACHE_KEY");
    expect(heroSection).not.toContain('const HERO_BANNERS_CACHE_KEY = "lk_hero_banners_cache_v1"');

    const adminBanners = readRepoFile("src/pages/admin/AdminBanners.tsx");
    const callCount = (adminBanners.match(/clearHeroBannersCache\(\)/g) || []).length;
    // All 5 mutations: saveCarouselSettings, toggleActive, moveBanner, save, confirmDeleteBanner
    expect(callCount).toBeGreaterThanOrEqual(5);
  });

  it("replaces native window.confirm and window.prompt in CMS pages", () => {
    const announcements = readRepoFile("src/pages/admin/AdminAnnouncements.tsx");
    const reviews = readRepoFile("src/pages/admin/AdminReviews.tsx");

    expect(announcements).not.toContain("window.confirm(");
    expect(announcements).toContain("Discard Unsaved Changes?");
    expect(reviews).not.toContain("window.prompt(");
    expect(reviews).toContain("Reject Review");
    expect(reviews).toContain("review-rejection-reason");
  });

  it("guards direct /quiz access when quiz_enabled is false", () => {
    const quiz = readRepoFile("src/pages/Quiz.tsx");
    expect(quiz).toContain("useStoreSettings");
    expect(quiz).toContain("!settings.quiz_enabled");
    expect(quiz).toContain("Wellness Quiz Is Temporarily Paused");
  });

  it("uses lazy RichTextEditor in AdminSettings return policy and dynamic xlsx import in AdminPincodes", () => {
    const adminSettings = readRepoFile("src/pages/admin/AdminSettings.tsx");
    expect(adminSettings).toContain('lazy(() => import("@/components/RichTextEditor"))');
    expect(adminSettings).toContain("<RichTextEditor");
    expect(adminSettings).not.toContain('update("return_policy_html", e.target.value)');

    const adminPincodes = readRepoFile("src/pages/admin/AdminPincodes.tsx");
    expect(adminPincodes).not.toContain('import * as XLSX from "xlsx"');
    const dynamicImports = (adminPincodes.match(/await import\("xlsx"\)/g) || []).length;
    expect(dynamicImports).toBe(2);
  });

  it("hardens index.html CSP, referrer policy, and free-shipping threshold copy", () => {
    const html = readRepoFile("index.html");
    expect(html).not.toContain("'unsafe-eval'");
    expect(html).toContain('name="referrer" content="strict-origin-when-cross-origin"');
    expect(html).toContain("Free shipping on orders above ₹799.");
    expect(html).not.toContain("₹999");
  });

  it("includes database security hardening migration for storage bucket and site_settings", () => {
    const sql = readRepoFile("supabase/migrations/20261222193000_security_hardening.sql");
    expect(sql).toContain("file_size_limit = 10485760");
    expect(sql).toContain("allowed_mime_types");
    expect(sql).toContain("image/webp");
    expect(sql).not.toContain("image/svg+xml");
    expect(sql).toContain("WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role))");
    expect(sql).toContain("'quiz_enabled'::text");
    expect(sql).toContain("'hero_carousel_autoplay_enabled'::text");
    expect(sql).toContain("'return_policy_html'::text");
    expect(sql).not.toContain("'bigship_");
  });
});
