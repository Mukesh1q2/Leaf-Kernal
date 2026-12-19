export type BannerEffectiveStatus =
  | "Live"
  | "Scheduled"
  | "Expired"
  | "Inactive"
  | "Blocked";

export interface BannerStatusInput {
  is_active?: boolean | null;
  position?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  image_url?: string | null;
  title?: string | null;
}

export interface BannerStatusDetails {
  status: BannerEffectiveStatus;
  reason: string;
  isEligibleForHero: boolean;
}

const ACTIVE_SLOTS = new Set(["hero", "promo"]);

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

  return {
    status: "Live",
    reason: banner.image_url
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

export function filterLiveHeroBanners<T extends BannerStatusInput & { sort_order?: number | null; created_at?: string | null }>(
  banners: T[],
  now: Date = new Date()
): T[] {
  return (banners || [])
    .filter((b) => (b.position || "").toLowerCase() === "hero" && getBannerStatusDetails(b, now).status === "Live")
    .sort((a, b) => {
      const orderDiff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
      if (orderDiff !== 0) return orderDiff;
      const aMs = a.created_at ? Date.parse(a.created_at) : 0;
      const bMs = b.created_at ? Date.parse(b.created_at) : 0;
      return bMs - aMs;
    });
}
