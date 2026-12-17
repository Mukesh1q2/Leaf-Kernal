export type BannerEffectiveStatus = "Live" | "Scheduled" | "Expired" | "Inactive";

export interface BannerStatusInput {
  is_active?: boolean | null;
  starts_at?: string | null;
  ends_at?: string | null;
}

export function getBannerEffectiveStatus(
  banner: BannerStatusInput,
  now: Date = new Date()
): BannerEffectiveStatus {
  if (!banner.is_active) {
    return "Inactive";
  }

  const nowMs = now.getTime();
  const startsMs = banner.starts_at ? Date.parse(banner.starts_at) : NaN;
  const endsMs = banner.ends_at ? Date.parse(banner.ends_at) : NaN;

  if (!Number.isNaN(endsMs) && endsMs < nowMs) {
    return "Expired";
  }

  if (!Number.isNaN(startsMs) && startsMs > nowMs) {
    return "Scheduled";
  }

  return "Live";
}
