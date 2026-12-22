import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  clampFocalPoint,
  filterLiveHeroBanners,
  formatObjectPosition,
  getBannerStatusDetails,
  getHeroOverlayGradient,
  normalizeBannerDisplayMode,
  normalizeBannerImageFit,
  normalizeOverlayStrength,
  resolveBannerImageForDevice,
  shouldAutoplayHeroCarousel,
  validateHeroCarouselInterval,
} from "@/lib/bannerStatus";
import { resolveStoreSettings } from "@/hooks/useStoreSettings";

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.join(process.cwd(), relPath), "utf8");

describe("Responsive Hero Banners & Carousel Controls", () => {
  const now = new Date("2026-12-22T12:00:00Z");

  describe("1. Banner count & ordering (0, 1, 5, and >5 live banners)", () => {
    it("handles 0, 1, 5, and 7 active hero banners with no 5-banner cap", () => {
      // 0 banners -> empty array (storefront shows Store Settings fallback)
      expect(filterLiveHeroBanners([], now)).toEqual([]);

      // 1 banner
      const one = filterLiveHeroBanners(
        [{ is_active: true, position: "hero", title: "Solo", sort_order: 1 }],
        now
      );
      expect(one.length).toBe(1);
      expect(one[0].title).toBe("Solo");

      // 5 banners
      const fiveInput = Array.from({ length: 5 }, (_, i) => ({
        is_active: true,
        position: "hero",
        title: `Slide ${5 - i}`,
        sort_order: 5 - i,
      }));
      const five = filterLiveHeroBanners(fiveInput, now);
      expect(five.length).toBe(5);
      expect(five.map((b) => b.title)).toEqual([
        "Slide 1",
        "Slide 2",
        "Slide 3",
        "Slide 4",
        "Slide 5",
      ]);

      // 7 banners (> 5) — all 7 must be returned in sort_order ASC
      const sevenInput = Array.from({ length: 7 }, (_, i) => ({
        is_active: true,
        position: "hero",
        title: `Hero ${i + 1}`,
        sort_order: 70 - i * 10,
      }));
      const seven = filterLiveHeroBanners(sevenInput, now);
      expect(seven.length).toBe(7);
      expect(seven[0].title).toBe("Hero 7");
      expect(seven[6].title).toBe("Hero 1");
    });

    it("filters scheduled, expired, inactive, blocked, and non-hero banners cleanly", () => {
      const mixed = [
        { is_active: true, position: "hero", title: "Live 1", sort_order: 10 },
        { is_active: false, position: "hero", title: "Inactive", sort_order: 1 },
        { is_active: true, position: "hero", title: "Scheduled", starts_at: "2027-01-01T00:00:00Z", sort_order: 2 },
        { is_active: true, position: "hero", title: "Expired", ends_at: "2026-12-01T00:00:00Z", sort_order: 3 },
        { is_active: true, position: "popup", title: "Legacy Slot", sort_order: 4 },
        { is_active: true, position: "promo", title: "Promo Banner", sort_order: 5 },
        { is_active: true, position: "hero", title: "Live 2", sort_order: 20 },
      ];
      expect(filterLiveHeroBanners(mixed, now).map((b) => b.title)).toEqual(["Live 1", "Live 2"]);

      expect(
        getBannerStatusDetails(
          { is_active: true, position: "hero", title: "Bad Range", starts_at: "2026-12-25T00:00:00Z", ends_at: "2026-12-20T00:00:00Z" },
          now
        ).status
      ).toBe("Blocked");
    });
  });

  describe("2. Desktop / Tablet / Mobile image selection & focal point fallbacks", () => {
    it("selects device-specific image & focal point when available", () => {
      const banner = {
        image_url: "https://cdn.example/desktop.jpg",
        tablet_image_url: "https://cdn.example/tablet.jpg",
        mobile_image_url: "https://cdn.example/mobile.jpg",
        desktop_focal_x: 80,
        desktop_focal_y: 40,
        tablet_focal_x: 60,
        tablet_focal_y: 50,
        mobile_focal_x: 30,
        mobile_focal_y: 20,
      };

      expect(resolveBannerImageForDevice(banner, "desktop")).toEqual({
        url: "https://cdn.example/desktop.jpg",
        sourceDevice: "desktop",
        focalX: 80,
        focalY: 40,
        objectPosition: "80% 40%",
      });
      expect(resolveBannerImageForDevice(banner, "tablet")).toEqual({
        url: "https://cdn.example/tablet.jpg",
        sourceDevice: "tablet",
        focalX: 60,
        focalY: 50,
        objectPosition: "60% 50%",
      });
      expect(resolveBannerImageForDevice(banner, "mobile")).toEqual({
        url: "https://cdn.example/mobile.jpg",
        sourceDevice: "mobile",
        focalX: 30,
        focalY: 20,
        objectPosition: "30% 20%",
      });
    });

    it("falls back to legacy image_url or other uploaded device image when missing", () => {
      // Legacy banner with only image_url -> inherits desktop focal when mobile is untouched (50, 50)
      const legacy = {
        image_url: "https://cdn.example/legacy.jpg",
        desktop_focal_x: 75,
        desktop_focal_y: 50,
      };
      expect(resolveBannerImageForDevice(legacy, "tablet").url).toBe("https://cdn.example/legacy.jpg");
      expect(resolveBannerImageForDevice(legacy, "mobile").url).toBe("https://cdn.example/legacy.jpg");
      expect(resolveBannerImageForDevice(legacy, "mobile").sourceDevice).toBe("desktop");
      expect(resolveBannerImageForDevice(legacy, "mobile").objectPosition).toBe("75% 50%");

      // Explicit mobile focal point overrides desktop focal point even when falling back to desktop image
      const recroppedMobile = {
        ...legacy,
        mobile_focal_x: 25,
        mobile_focal_y: 35,
      };
      expect(resolveBannerImageForDevice(recroppedMobile, "mobile").url).toBe("https://cdn.example/legacy.jpg");
      expect(resolveBannerImageForDevice(recroppedMobile, "mobile").sourceDevice).toBe("desktop");
      expect(resolveBannerImageForDevice(recroppedMobile, "mobile").objectPosition).toBe("25% 35%");

      // Only mobile uploaded -> desktop and tablet still resolve cleanly
      const mobileOnly = { mobile_image_url: "https://cdn.example/mob-only.jpg" };
      expect(resolveBannerImageForDevice(mobileOnly, "desktop").url).toBe("https://cdn.example/mob-only.jpg");
      expect(resolveBannerImageForDevice(mobileOnly, "tablet").url).toBe("https://cdn.example/mob-only.jpg");

      // No images at all -> fallback marker
      expect(resolveBannerImageForDevice({}, "desktop").sourceDevice).toBe("fallback");
      expect(resolveBannerImageForDevice({}, "desktop").url).toBeNull();
    });

    it("clamps focal points safely to 0..100", () => {
      expect(clampFocalPoint(-10)).toBe(0);
      expect(clampFocalPoint(150)).toBe(100);
      expect(clampFocalPoint(undefined)).toBe(50);
      expect(formatObjectPosition(25, 120)).toBe("25% 100%");
    });
  });

  describe("3. Autoplay, interval validation, pause & reduced-motion behavior", () => {
    it("enforces autoplay rules strictly", () => {
      expect(shouldAutoplayHeroCarousel({ bannerCount: 0, autoplayEnabled: true, paused: false, prefersReducedMotion: false })).toBe(false);
      expect(shouldAutoplayHeroCarousel({ bannerCount: 1, autoplayEnabled: true, paused: false, prefersReducedMotion: false })).toBe(false);
      expect(shouldAutoplayHeroCarousel({ bannerCount: 3, autoplayEnabled: false, paused: false, prefersReducedMotion: false })).toBe(false);
      expect(shouldAutoplayHeroCarousel({ bannerCount: 3, autoplayEnabled: true, paused: true, prefersReducedMotion: false })).toBe(false);
      expect(shouldAutoplayHeroCarousel({ bannerCount: 3, autoplayEnabled: true, paused: false, prefersReducedMotion: true })).toBe(false);
      expect(shouldAutoplayHeroCarousel({ bannerCount: 3, autoplayEnabled: true, paused: false, prefersReducedMotion: false })).toBe(true);
    });

    it("validates rotation interval between 3 and 30 integer seconds", () => {
      expect(validateHeroCarouselInterval(2).valid).toBe(false);
      expect(validateHeroCarouselInterval(31).valid).toBe(false);
      expect(validateHeroCarouselInterval(5.5).valid).toBe(false);
      expect(validateHeroCarouselInterval(3)).toEqual({ valid: true, value: 3 });
      expect(validateHeroCarouselInterval(12)).toEqual({ valid: true, value: 12 });
      expect(validateHeroCarouselInterval(30)).toEqual({ valid: true, value: 30 });
    });

    it("resolves carousel settings safely in useStoreSettings", () => {
      const defaults = resolveStoreSettings({});
      expect(defaults.hero_carousel_autoplay_enabled).toBe(true);
      expect(defaults.hero_carousel_interval_seconds).toBe(6);

      const custom = resolveStoreSettings({
        hero_carousel_autoplay_enabled: "false",
        hero_carousel_interval_seconds: "15",
      });
      expect(custom.hero_carousel_autoplay_enabled).toBe(false);
      expect(custom.hero_carousel_interval_seconds).toBe(15);
    });
  });

  describe("4. Storefront, CMS preview & migration alignment", () => {
    it("wires responsive media, focus/hover pause, and accessible controls in HeroSection & AdminBanners", () => {
      const hero = readRepoFile("src/components/HeroSection.tsx");
      const admin = readRepoFile("src/pages/admin/AdminBanners.tsx");
      const sql = readRepoFile("supabase/migrations/20261222120000_responsive_hero_banners.sql");

      expect(hero).toContain("resolveBannerImageForDevice");
      expect(hero).toContain("shouldAutoplayHeroCarousel");
      expect(hero).toContain("onMouseEnter={() => setPaused(true)}");
      expect(hero).toContain("onFocusCapture={() => setPaused(true)}");
      expect(hero).toContain("prefersReducedMotion");
      expect(hero).toContain('aria-current={idx === safeIndex ? "true" : undefined}');
      expect(hero).not.toContain(".slice(0, 5)");

      expect(admin).toContain("tablet_image_url");
      expect(admin).toContain("mobile_image_url");
      expect(admin).toContain("HeroPreviewCanvas");
      expect(admin).toContain("save_hero_carousel_settings");
      expect(admin).toContain("BANNER_DEVICE_GUIDANCE");

      expect(sql).toContain("ADD COLUMN IF NOT EXISTS tablet_image_url text");
      expect(sql).toContain("ADD COLUMN IF NOT EXISTS mobile_image_url text");
      expect(sql).toContain("save_hero_carousel_settings");
      expect(sql).not.toContain("DROP POLICY");
    });

    it("supports artwork mode, image_fit, show_overlay_text, and overlay_strength controls", () => {
      expect(normalizeBannerDisplayMode("artwork")).toBe("artwork");
      expect(normalizeBannerDisplayMode("unknown")).toBe("photo_overlay");
      expect(normalizeBannerImageFit("contain")).toBe("contain");
      expect(normalizeBannerImageFit(null)).toBe("cover");
      expect(normalizeOverlayStrength("none")).toBe("none");
      expect(normalizeOverlayStrength("light")).toBe("light");
      expect(normalizeOverlayStrength("dark")).toBe("dark");
      expect(normalizeOverlayStrength(undefined)).toBe("medium");

      expect(getHeroOverlayGradient("desktop", "#1A4D2E", "none")).toBe("none");
      expect(getHeroOverlayGradient("mobile", "#1A4D2E", "medium")).toContain("0deg");
      expect(getHeroOverlayGradient("desktop", "#1A4D2E", "dark")).toContain("90deg");

      const hero = readRepoFile("src/components/HeroSection.tsx");
      const admin = readRepoFile("src/pages/admin/AdminBanners.tsx");
      expect(hero).toContain("isArtworkMode");
      expect(hero).toContain("object-contain mx-auto block");
      expect(admin).toContain("Full Artwork Poster");
      expect(admin).toContain("overlay_strength");
      expect(admin).toContain("show_overlay_text");
    });
  });
});
