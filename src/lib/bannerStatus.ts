export type BannerEffectiveStatus =
  | "Live"
  | "Scheduled"
  | "Expired"
  | "Inactive"
  | "Blocked";

export type BannerDevice = "desktop" | "tablet" | "mobile";
export type BannerDisplayMode = "photo_overlay" | "artwork";
export type BannerImageFit = "cover" | "contain";
export type BannerOverlayStrength = "none" | "light" | "medium" | "dark";

export function normalizeBannerDisplayMode(value?: string | null): BannerDisplayMode {
  return value === "artwork" ? "artwork" : "photo_overlay";
}

export function normalizeBannerImageFit(value?: string | null): BannerImageFit {
  return value === "contain" ? "contain" : "cover";
}

export function normalizeOverlayStrength(value?: string | null): BannerOverlayStrength {
  if (value === "none" || value === "light" || value === "dark") return value;
  return "medium";
}

export function getHeroOverlayGradient(
  device: BannerDevice,
  tintColor: string | null | undefined,
  strength: BannerOverlayStrength
): string {
  if (strength === "none") return "none";
  const tint = tintColor || "#1A4D2E";
  const alphaMap: Record<Exclude<BannerOverlayStrength, "none">, { start: string; mid: string; end: string }> = {
    light: { start: "80", mid: "44", end: "00" },
    medium: { start: "d6", mid: "88", end: "00" },
    dark: { start: "f0", mid: "b8", end: "22" },
  };
  const a = alphaMap[strength];
  if (device === "mobile") {
    return `linear-gradient(0deg, ${tint}${a.start} 0%, ${tint}${a.mid} 55%, ${tint}${a.end} 100%)`;
  }
  return `linear-gradient(90deg, ${tint}${a.start} 0%, ${tint}${a.mid} 55%, ${tint}${a.end} 100%)`;
}

export interface BannerStatusInput {
  is_active?: boolean | null;
  position?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  image_url?: string | null;
  tablet_image_url?: string | null;
  mobile_image_url?: string | null;
  desktop_focal_x?: number | null;
  desktop_focal_y?: number | null;
  tablet_focal_x?: number | null;
  tablet_focal_y?: number | null;
  mobile_focal_x?: number | null;
  mobile_focal_y?: number | null;
  title?: string | null;
}

export interface BannerStatusDetails {
  status: BannerEffectiveStatus;
  reason: string;
  isEligibleForHero: boolean;
}

export interface ResolvedBannerMedia {
  url: string | null;
  sourceDevice: BannerDevice | "fallback";
  objectPosition: string;
  focalX: number;
  focalY: number;
}

export const BANNER_DEVICE_GUIDANCE: Record<
  BannerDevice,
  { label: string; dimensions: string; aspect: string; viewportHint: string }
> = {
  desktop: {
    label: "Desktop",
    dimensions: "1920 × 800 px",
    aspect: "12:5 landscape",
    viewportHint: "≥ 1024 px",
  },
  tablet: {
    label: "Tablet",
    dimensions: "1280 × 720 px",
    aspect: "16:9 landscape",
    viewportHint: "640 – 1023 px",
  },
  mobile: {
    label: "Mobile",
    dimensions: "750 × 900 px (or 1080 × 1080 px)",
    aspect: "5:6 portrait or 1:1 square",
    viewportHint: "< 640 px",
  },
};

export const HERO_CAROUSEL_MIN_INTERVAL_SECONDS = 3;
export const HERO_CAROUSEL_MAX_INTERVAL_SECONDS = 30;
export const HERO_CAROUSEL_DEFAULT_INTERVAL_SECONDS = 6;
export const HERO_BANNERS_CACHE_KEY = "lk_hero_banners_cache_v1";

export function clearHeroBannersCache(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(HERO_BANNERS_CACHE_KEY);
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

const ACTIVE_SLOTS = new Set(["hero", "promo"]);

export function clampFocalPoint(value?: number | null): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 50;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function formatObjectPosition(x?: number | null, y?: number | null): string {
  return `${clampFocalPoint(x)}% ${clampFocalPoint(y)}%`;
}

/**
 * Resolves the best available banner image URL and focal point for the given
 * viewport tier, falling back cleanly to legacy `image_url` or any other
 * uploaded device image so existing banners continue working without edits.
 */
export function resolveBannerImageForDevice(
  banner: BannerStatusInput,
  device: BannerDevice
): ResolvedBannerMedia {
  const clean = (u?: string | null) => {
    const trimmed = (u || "").trim();
    return trimmed.length > 0 ? trimmed : null;
  };

  const candidates: Record<BannerDevice, Array<{ dev: BannerDevice; url: string | null }>> = {
    desktop: [
      { dev: "desktop", url: clean(banner.image_url) },
      { dev: "tablet", url: clean(banner.tablet_image_url) },
      { dev: "mobile", url: clean(banner.mobile_image_url) },
    ],
    tablet: [
      { dev: "tablet", url: clean(banner.tablet_image_url) },
      { dev: "desktop", url: clean(banner.image_url) },
      { dev: "mobile", url: clean(banner.mobile_image_url) },
    ],
    mobile: [
      { dev: "mobile", url: clean(banner.mobile_image_url) },
      { dev: "tablet", url: clean(banner.tablet_image_url) },
      { dev: "desktop", url: clean(banner.image_url) },
    ],
  };

  const focalMap: Record<BannerDevice, { x: number; y: number }> = {
    desktop: {
      x: clampFocalPoint(banner.desktop_focal_x),
      y: clampFocalPoint(banner.desktop_focal_y),
    },
    tablet: {
      x: clampFocalPoint(banner.tablet_focal_x),
      y: clampFocalPoint(banner.tablet_focal_y),
    },
    mobile: {
      x: clampFocalPoint(banner.mobile_focal_x),
      y: clampFocalPoint(banner.mobile_focal_y),
    },
  };

  const match = candidates[device].find((c) => Boolean(c.url));
  const targetFocal = focalMap[device];
  const hasExplicitTargetFocal =
    targetFocal.x !== 50 || targetFocal.y !== 50;
  // Let a device re-crop a fallback image if its own focal slider was adjusted;
  // otherwise inherit the matched source image's focal point.
  const focal =
    match && (match.dev === device || !hasExplicitTargetFocal)
      ? focalMap[match.dev]
      : targetFocal;

  return {
    url: match?.url ?? null,
    sourceDevice: match ? match.dev : "fallback",
    focalX: focal.x,
    focalY: focal.y,
    objectPosition: `${focal.x}% ${focal.y}%`,
  };
}

export function validateHeroCarouselInterval(
  intervalSeconds: number
): { valid: boolean; value: number; error?: string } {
  const num = Number(intervalSeconds);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    return {
      valid: false,
      value: HERO_CAROUSEL_DEFAULT_INTERVAL_SECONDS,
      error: "Rotation interval must be a whole number of seconds.",
    };
  }
  if (num < HERO_CAROUSEL_MIN_INTERVAL_SECONDS || num > HERO_CAROUSEL_MAX_INTERVAL_SECONDS) {
    return {
      valid: false,
      value: Math.max(HERO_CAROUSEL_MIN_INTERVAL_SECONDS, Math.min(HERO_CAROUSEL_MAX_INTERVAL_SECONDS, num)),
      error: `Rotation interval must be between ${HERO_CAROUSEL_MIN_INTERVAL_SECONDS} and ${HERO_CAROUSEL_MAX_INTERVAL_SECONDS} seconds.`,
    };
  }
  return { valid: true, value: num };
}

export function shouldAutoplayHeroCarousel(params: {
  bannerCount: number;
  autoplayEnabled: boolean;
  paused: boolean;
  prefersReducedMotion: boolean;
}): boolean {
  return (
    params.bannerCount > 1 &&
    params.autoplayEnabled &&
    !params.paused &&
    !params.prefersReducedMotion
  );
}

export function getBannerStatusDetails(
  banner: BannerStatusInput,
  now: Date = new Date()
): BannerStatusDetails {
  if (!banner.is_active) {
    return {
      status: "Inactive",
      reason: "Banner toggle is turned off (Draft / Inactive).",
      isEligibleForHero: false,
    };
  }

  const slot = (banner.position || "").trim().toLowerCase();
  if (slot && !ACTIVE_SLOTS.has(slot)) {
    return {
      status: "Blocked",
      reason: `Slot "${banner.position}" is a legacy/unused slot. Move it to "hero" or "promo" to display.`,
      isEligibleForHero: false,
    };
  }

  if (banner.title !== undefined && !String(banner.title || "").trim()) {
    return {
      status: "Blocked",
      reason: "Missing banner title.",
      isEligibleForHero: false,
    };
  }

  const nowMs = now.getTime();
  const startsMs = banner.starts_at ? Date.parse(banner.starts_at) : NaN;
  const endsMs = banner.ends_at ? Date.parse(banner.ends_at) : NaN;

  if (!Number.isNaN(startsMs) && !Number.isNaN(endsMs) && endsMs <= startsMs) {
    return {
      status: "Blocked",
      reason: "End date/time is before or equal to start date/time.",
      isEligibleForHero: false,
    };
  }

  if (!Number.isNaN(endsMs) && endsMs < nowMs) {
    return {
      status: "Expired",
      reason: `Ended on ${new Date(endsMs).toLocaleString("en-IN")}.`,
      isEligibleForHero: false,
    };
  }

  if (!Number.isNaN(startsMs) && startsMs > nowMs) {
    return {
      status: "Scheduled",
      reason: `Starts on ${new Date(startsMs).toLocaleString("en-IN")}.`,
      isEligibleForHero: false,
    };
  }

  const hasAnyImage = Boolean(
    (banner.image_url || "").trim() ||
      (banner.tablet_image_url || "").trim() ||
      (banner.mobile_image_url || "").trim()
  );

  return {
    status: "Live",
    reason: hasAnyImage
      ? "Active and within schedule window."
      : "Live now (using default hero fallback image since no banner image is uploaded).",
    isEligibleForHero: slot === "hero",
  };
}

export function getBannerEffectiveStatus(
  banner: BannerStatusInput,
  now: Date = new Date()
): BannerEffectiveStatus {
  return getBannerStatusDetails(banner, now).status;
}

/**
 * Filters and deterministically orders ALL live hero banners with NO max count cap.
 */
export function filterLiveHeroBanners<
  T extends BannerStatusInput & { sort_order?: number | null; created_at?: string | null }
>(banners: T[], now: Date = new Date()): T[] {
  return (banners || [])
    .filter(
      (b) =>
        (b.position || "").toLowerCase() === "hero" &&
        getBannerStatusDetails(b, now).status === "Live"
    )
    .sort((a, b) => {
      const orderDiff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
      if (orderDiff !== 0) return orderDiff;
      const aMs = a.created_at ? Date.parse(a.created_at) : 0;
      const bMs = b.created_at ? Date.parse(b.created_at) : 0;
      return bMs - aMs;
    });
}
