import { supabase } from "@/integrations/supabase/client";
import {
  fetchStorefrontPromotions,
  formatDiscountLabel,
  formatCouponTerms,
  type StorefrontCoupon,
} from "./couponPromotions";

export type AnnouncementStatus = "draft" | "published";
export type CouponLinkMode = "automatic" | "manual" | "none";

export interface AnnouncementBarConfig {
  id: string;
  name: string;
  is_enabled: boolean;
  status: AnnouncementStatus;
  priority: number;
  sort_order?: number;
  free_shipping_threshold: number;
  announcement_copy: string;
  link_url?: string | null;
  link_label?: string | null;
  coupon_link_mode: CouponLinkMode;
  selected_coupon_id?: string | null;
  selected_coupon_code?: string | null;
  coupon_template: string;
  starts_at?: string | null;
  ends_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface ActiveStorefrontAnnouncement {
  id: string;
  name: string;
  announcement_copy: string;
  free_shipping_threshold: number;
  link_url?: string | null;
  link_label?: string | null;
  coupon: {
    id: string;
    code: string;
    discount_label: string;
    formatted_callout: string;
    display_title?: string | null;
    display_message?: string | null;
    terms?: string | null;
  } | null;
}

export type AnnouncementDisplayMode = "rotate" | "single" | "marquee";
export type AnnouncementMarqueeDirection = "left" | "right";

export interface AnnouncementStripPayload {
  announcements: ActiveStorefrontAnnouncement[];
  displayMode: AnnouncementDisplayMode;
  rotationSeconds: number;
  marqueeSpeedSeconds: number;
  marqueeDirection: AnnouncementMarqueeDirection;
}

export interface CouponOption {
  id: string;
  code: string;
  discount_label: string;
  discount_type: "percentage" | "fixed" | "free_shipping";
  discount_value: number;
  display_title?: string | null;
  status: "active" | "scheduled" | "expired" | "inactive" | "depleted";
  status_reason: string;
  is_eligible_now: boolean;
  show_on_storefront: boolean;
  raw: StorefrontCoupon;
}

export const DEFAULT_ANNOUNCEMENT_BAR: AnnouncementBarConfig = {
  id: "default-announcement",
  name: "Storewide Free Shipping & Launch Promotion",
  is_enabled: true,
  status: "published",
  priority: 0,
  free_shipping_threshold: 999,
  announcement_copy: "Free shipping on orders above ₹{threshold} 🌿 Pure, Plant-Powered Ayurvedic Superfoods",
  coupon_link_mode: "automatic",
  coupon_template: "Use code {code} for {discount}",
  starts_at: null,
  ends_at: null,
};

/**
 * Validates start and end dates for announcements: end must be strictly after start.
 */
export function validateAnnouncementSchedule(
  startsAt?: string | null,
  endsAt?: string | null
): { valid: boolean; error?: string } {
  if (!startsAt || !endsAt) {
    return { valid: true };
  }

  const startMs = new Date(startsAt).getTime();
  const endMs = new Date(endsAt).getTime();

  if (isNaN(startMs)) {
    return { valid: false, error: "Invalid schedule start date" };
  }
  if (isNaN(endMs)) {
    return { valid: false, error: "Invalid schedule end date" };
  }
  if (endMs <= startMs) {
    return { valid: false, error: "Schedule end date & time must be after the start date & time" };
  }

  return { valid: true };
}

/**
 * Evaluates whether an announcement's schedule is active at a given moment.
 */
export function isAnnouncementScheduledAndActive(
  announcement: Pick<AnnouncementBarConfig, "is_enabled" | "status" | "starts_at" | "ends_at">,
  now: Date = new Date()
): boolean {
  if (!announcement.is_enabled) return false;
  if (announcement.status !== "published") return false;

  const nowMs = now.getTime();
  if (announcement.starts_at) {
    const startMs = new Date(announcement.starts_at).getTime();
    if (isNaN(startMs) || nowMs < startMs) return false;
  }
  if (announcement.ends_at) {
    const endMs = new Date(announcement.ends_at).getTime();
    if (isNaN(endMs) || nowMs >= endMs) return false;
  }

  return true;
}

/**
 * Evaluates coupon eligibility and returns detailed status information.
 */
export function getCouponEligibilityState(
  coupon: StorefrontCoupon & { is_active?: boolean; max_uses?: number | null; used_count?: number | null; show_on_storefront?: boolean },
  now: Date = new Date()
): { status: "active" | "scheduled" | "expired" | "inactive" | "depleted"; reason: string; eligible: boolean } {
  if (coupon.is_active === false) {
    return { status: "inactive", reason: "Coupon is deactivated in CMS", eligible: false };
  }

  if (coupon.show_on_storefront === false) {
    return { status: "inactive", reason: "Coupon is marked private (not shown on storefront)", eligible: false };
  }

  if (coupon.max_uses != null && (coupon.used_count || 0) >= coupon.max_uses) {
    return { status: "depleted", reason: "Maximum usage limit reached", eligible: false };
  }

  const nowMs = now.getTime();

  // Check validity schedule
  if (coupon.valid_from) {
    const fromMs = new Date(coupon.valid_from).getTime();
    if (!isNaN(fromMs) && nowMs < fromMs) {
      return { status: "scheduled", reason: `Valid from ${new Date(coupon.valid_from).toLocaleDateString()}`, eligible: false };
    }
  }

  if (coupon.valid_to) {
    const toMs = new Date(coupon.valid_to).getTime();
    if (!isNaN(toMs) && nowMs >= toMs) {
      return { status: "expired", reason: `Expired on ${new Date(coupon.valid_to).toLocaleDateString()}`, eligible: false };
    }
  }

  // Check storefront display schedule
  if (coupon.display_from) {
    const dispFromMs = new Date(coupon.display_from).getTime();
    if (!isNaN(dispFromMs) && nowMs < dispFromMs) {
      return { status: "scheduled", reason: `Display scheduled from ${new Date(coupon.display_from).toLocaleDateString()}`, eligible: false };
    }
  }

  if (coupon.display_to) {
    const dispToMs = new Date(coupon.display_to).getTime();
    if (!isNaN(dispToMs) && nowMs >= dispToMs) {
      return { status: "expired", reason: `Display ended on ${new Date(coupon.display_to).toLocaleDateString()}`, eligible: false };
    }
  }

  return { status: "active", reason: "Active and eligible for promotion", eligible: true };
}

/**
 * Calculates priority score for coupons in automatic selection mode.
 * Gives preference to site-wide promotions, higher discount amounts, and scheduled campaigns.
 */
export function getCouponPriorityScore(coupon: StorefrontCoupon): number {
  let score = 0;

  // Site-wide coupons get top priority for the global top bar
  if (!coupon.applicable_to || coupon.applicable_to === "all") {
    score += 1000;
  }

  // Value calculation
  if (coupon.discount_type === "percentage") {
    score += (coupon.discount_value || 0) * 10;
    if (coupon.max_discount && coupon.max_discount > 0) {
      score += Math.min(coupon.max_discount / 10, 50);
    }
  } else if (coupon.discount_type === "fixed") {
    score += (coupon.discount_value || 0);
  } else if (coupon.discount_type === "free_shipping") {
    score += 150;
  }

  return score;
}

/**
 * Selects the best eligible public coupon according to priority score.
 */
export function selectBestAutomaticCoupon(
  publicCoupons: StorefrontCoupon[],
  now: Date = new Date()
): StorefrontCoupon | null {
  const eligible = publicCoupons.filter((c) => {
    const state = getCouponEligibilityState(c, now);
    return state.eligible;
  });

  if (eligible.length === 0) return null;

  // Sort descending by priority score
  eligible.sort((a, b) => getCouponPriorityScore(b) - getCouponPriorityScore(a));
  return eligible[0];
}

/**
 * Interpolates variables in announcement text (e.g. {threshold}).
 */
export function formatAnnouncementText(
  text: string,
  vars: { threshold?: number | string } = {}
): string {
  const thresholdVal = vars.threshold != null ? String(vars.threshold) : "999";
  return text.replace(/\{threshold\}/g, thresholdVal);
}

/**
 * Interpolates coupon variables in coupon callout templates (e.g. {code}, {discount}, {title}, {terms}, {threshold}).
 */
export function formatCouponCallout(
  template: string,
  coupon: StorefrontCoupon,
  vars: { threshold?: number | string } = {}
): string {
  const discountLabel = formatDiscountLabel(coupon);
  const termsText = formatCouponTerms(coupon);
  const thresholdVal = vars.threshold != null ? String(vars.threshold) : "999";

  return template
    .replace(/\{code\}/g, coupon.code)
    .replace(/\{discount\}/g, discountLabel)
    .replace(/\{title\}/g, coupon.display_title || "")
    .replace(/\{terms\}/g, termsText)
    .replace(/\{threshold\}/g, thresholdVal)
    .replace(/\s+/g, " ")
    .trim();
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function sanitizeAnnouncementLink(rawUrl?: string | null): string | null {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\") || trimmed.startsWith("\\")) {
    return null;
  }
  if (trimmed.startsWith("/")) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return null;
}

function resolveAnnouncementCouponAndCopy(
  selectedAnnouncement: AnnouncementBarConfig,
  publicCoupons: StorefrontCoupon[],
  now: Date
): ActiveStorefrontAnnouncement {
  let linkedCoupon: StorefrontCoupon | null = null;

  if (selectedAnnouncement.coupon_link_mode === "manual") {
    if (selectedAnnouncement.selected_coupon_id || selectedAnnouncement.selected_coupon_code) {
      const found = publicCoupons.find(
        (c) =>
          c.id === selectedAnnouncement.selected_coupon_id ||
          (selectedAnnouncement.selected_coupon_code &&
            c.code.toUpperCase() === selectedAnnouncement.selected_coupon_code.toUpperCase())
      );

      if (found) {
        const state = getCouponEligibilityState(found, now);
        if (state.eligible) {
          linkedCoupon = found;
        }
      }
    }
  } else if (selectedAnnouncement.coupon_link_mode === "automatic") {
    linkedCoupon = selectBestAutomaticCoupon(publicCoupons, now);
  }

  const interpolatedCopy = formatAnnouncementText(selectedAnnouncement.announcement_copy, {
    threshold: selectedAnnouncement.free_shipping_threshold,
  });

  let couponPayload = null;
  if (linkedCoupon) {
    const discountLabel = formatDiscountLabel(linkedCoupon);
    const callout = formatCouponCallout(
      selectedAnnouncement.coupon_template || "Use code {code} for {discount}",
      linkedCoupon,
      { threshold: selectedAnnouncement.free_shipping_threshold }
    );
    const terms = formatCouponTerms(linkedCoupon);

    couponPayload = {
      id: linkedCoupon.id,
      code: linkedCoupon.code,
      discount_label: discountLabel,
      formatted_callout: callout,
      display_title: linkedCoupon.display_title || null,
      display_message: linkedCoupon.display_message || null,
      terms: terms || null,
    };
  }

  return {
    id: selectedAnnouncement.id,
    name: selectedAnnouncement.name,
    announcement_copy: interpolatedCopy,
    free_shipping_threshold: selectedAnnouncement.free_shipping_threshold,
    link_url: sanitizeAnnouncementLink(selectedAnnouncement.link_url),
    link_label: (selectedAnnouncement.link_label || "").trim() || null,
    coupon: couponPayload,
  };
}

/**
 * Resolves ALL currently active, published, scheduled announcements ordered by
 * priority DESC, sort_order ASC, updated_at DESC.
 */
export function getActiveAnnouncements(
  announcements: AnnouncementBarConfig[],
  publicCoupons: StorefrontCoupon[],
  now: Date = new Date()
): ActiveStorefrontAnnouncement[] {
  if (!announcements || announcements.length === 0) return [];

  const activeList = announcements.filter((a) => isAnnouncementScheduledAndActive(a, now));
  if (activeList.length === 0) return [];

  activeList.sort((a, b) => {
    if ((b.priority ?? 0) !== (a.priority ?? 0)) {
      return (b.priority ?? 0) - (a.priority ?? 0);
    }
    if ((a.sort_order ?? 0) !== (b.sort_order ?? 0)) {
      return (a.sort_order ?? 0) - (b.sort_order ?? 0);
    }
    const aTime = a.updated_at ? new Date(a.updated_at).getTime() : 0;
    const bTime = b.updated_at ? new Date(b.updated_at).getTime() : 0;
    return bTime - aTime;
  });

  return activeList.map((item) => resolveAnnouncementCouponAndCopy(item, publicCoupons, now));
}

/**
 * Core resolver for determining the highest-priority active storefront announcement.
 */
export function getActiveAnnouncement(
  announcements: AnnouncementBarConfig[],
  publicCoupons: StorefrontCoupon[],
  now: Date = new Date()
): ActiveStorefrontAnnouncement | null {
  const active = getActiveAnnouncements(announcements, publicCoupons, now);
  return active.length > 0 ? active[0] : null;
}

// ---------------------------------------------------------------------------
// Supabase Data Access with Seamless Site Settings Fallback
// ---------------------------------------------------------------------------

import { clearStoreSettingsCache } from "@/hooks/useStoreSettings";

const SITE_SETTINGS_KEY = "announcement_bars";
const SHIPPING_KEY = "free_shipping_threshold";
const DISPLAY_MODE_KEY = "announcement_display_mode";
const ROTATION_SECONDS_KEY = "announcement_rotation_seconds";
const MARQUEE_SPEED_KEY = "announcement_marquee_speed_seconds";
const MARQUEE_DIRECTION_KEY = "announcement_marquee_direction";

/**
 * Fetch free shipping threshold from site_settings or fallback to 999
 */
export async function fetchFreeShippingThreshold(): Promise<number> {
  try {
    const { data } = await supabase
      .from("site_settings")
      .select("value")
      .eq("key", SHIPPING_KEY)
      .maybeSingle();

    if (data?.value) {
      const parsed = parseFloat(data.value);
      if (!isNaN(parsed) && parsed >= 0) return parsed;
    }
  } catch {
    // fallback default
  }
  return 999;
}

export async function fetchAnnouncementDisplaySettings(): Promise<{
  displayMode: AnnouncementDisplayMode;
  rotationSeconds: number;
  marqueeSpeedSeconds: number;
  marqueeDirection: AnnouncementMarqueeDirection;
}> {
  try {
    const { data } = await supabase
      .from("site_settings")
      .select("key, value")
      .in("key", [DISPLAY_MODE_KEY, ROTATION_SECONDS_KEY, MARQUEE_SPEED_KEY, MARQUEE_DIRECTION_KEY]);

    const map = Object.fromEntries((data || []).map((r: any) => [r.key, r.value]));
    const rawMode = map[DISPLAY_MODE_KEY];
    const displayMode: AnnouncementDisplayMode =
      rawMode === "single" || rawMode === "marquee" ? rawMode : "rotate";
    const parsedSec = parseInt(map[ROTATION_SECONDS_KEY] || "6", 10);
    const rotationSeconds = Number.isFinite(parsedSec) ? Math.min(30, Math.max(3, parsedSec)) : 6;
    const parsedSpeed = parseInt(map[MARQUEE_SPEED_KEY] || "28", 10);
    const marqueeSpeedSeconds = Number.isFinite(parsedSpeed) ? Math.min(90, Math.max(10, parsedSpeed)) : 28;
    const marqueeDirection: AnnouncementMarqueeDirection =
      map[MARQUEE_DIRECTION_KEY] === "right" ? "right" : "left";
    return { displayMode, rotationSeconds, marqueeSpeedSeconds, marqueeDirection };
  } catch {
    return {
      displayMode: "rotate",
      rotationSeconds: 6,
      marqueeSpeedSeconds: 28,
      marqueeDirection: "left",
    };
  }
}

export async function saveAnnouncementDisplaySettings(
  displayMode: AnnouncementDisplayMode,
  rotationSeconds: number,
  freeShippingThreshold?: number,
  marqueeSpeedSeconds: number = 28,
  marqueeDirection: AnnouncementMarqueeDirection = "left"
): Promise<{ success: boolean; error?: string }> {
  const safeSeconds = Math.min(30, Math.max(3, Math.round(rotationSeconds || 6)));
  const safeSpeed = Math.min(90, Math.max(10, Math.round(marqueeSpeedSeconds || 28)));
  const safeDirection: AnnouncementMarqueeDirection = marqueeDirection === "right" ? "right" : "left";

  const { error: rpcError } = await (supabase.rpc as any)("save_announcement_display_settings", {
    p_display_mode: displayMode,
    p_rotation_seconds: safeSeconds,
    p_free_shipping_threshold:
      freeShippingThreshold != null && Number.isFinite(freeShippingThreshold)
        ? freeShippingThreshold
        : null,
    p_marquee_speed_seconds: safeSpeed,
    p_marquee_direction: safeDirection,
  });

  if (!rpcError) {
    clearStoreSettingsCache();
    return { success: true };
  }

  // Fallback for environments where the new migration is not yet applied
  const nowIso = new Date().toISOString();
  const rows = [
    { key: DISPLAY_MODE_KEY, value: displayMode, updated_at: nowIso },
    { key: ROTATION_SECONDS_KEY, value: String(safeSeconds), updated_at: nowIso },
    { key: MARQUEE_SPEED_KEY, value: String(safeSpeed), updated_at: nowIso },
    { key: MARQUEE_DIRECTION_KEY, value: safeDirection, updated_at: nowIso },
  ];
  const { error } = await supabase.from("site_settings").upsert(rows, { onConflict: "key" });
  if (error) return { success: false, error: error.message };
  clearStoreSettingsCache();
  return { success: true };
}

/**
 * Fetch active published scheduled announcements strictly from public.announcements.
 * Returns [] cleanly when all announcements are disabled, draft, or out of schedule.
 */
export async function fetchStorefrontAnnouncements(): Promise<AnnouncementBarConfig[]> {
  try {
    const { data, error } = await supabase
      .from("announcements" as any)
      .select("*")
      .order("priority", { ascending: false })
      .order("sort_order", { ascending: true })
      .order("updated_at", { ascending: false });

    if (!error && Array.isArray(data)) {
      return data as AnnouncementBarConfig[];
    }
  } catch {
    // Fall through if table unavailable
  }

  return [];
}

/**
 * Fetch all announcements for CMS management from authoritative public.announcements table.
 */
export async function fetchAllAnnouncementsForCms(): Promise<AnnouncementBarConfig[]> {
  const { data, error } = await supabase
    .from("announcements" as any)
    .select("*")
    .order("priority", { ascending: false })
    .order("sort_order", { ascending: true })
    .order("updated_at", { ascending: false });

  if (!error && Array.isArray(data)) {
    return data as AnnouncementBarConfig[];
  }

  // Only fall back to legacy site_settings if the announcements table failed to query
  try {
    const { data: legacy } = await supabase
      .from("site_settings")
      .select("value")
      .eq("key", SITE_SETTINGS_KEY)
      .maybeSingle();

    if (legacy?.value) {
      const parsed = JSON.parse(legacy.value);
      if (Array.isArray(parsed)) return parsed as AnnouncementBarConfig[];
    }
  } catch {
    // Ignore malformed legacy JSON
  }

  if (error) {
    throw new Error(error.message);
  }
  return [];
}

/**
 * Fetch all active storefront announcements plus display settings.
 */
export async function fetchActiveStorefrontAnnouncements(): Promise<AnnouncementStripPayload> {
  const [announcements, publicCoupons, settings] = await Promise.all([
    fetchStorefrontAnnouncements(),
    fetchStorefrontPromotions(),
    fetchAnnouncementDisplaySettings(),
  ]);

  const resolved = getActiveAnnouncements(announcements, publicCoupons);
  return {
    announcements:
      settings.displayMode === "single" ? resolved.slice(0, 1) : resolved,
    displayMode: settings.displayMode,
    rotationSeconds: settings.rotationSeconds,
    marqueeSpeedSeconds: settings.marqueeSpeedSeconds,
    marqueeDirection: settings.marqueeDirection,
  };
}

/**
 * Fetch the single top active announcement for storefront display.
 */
export async function fetchActiveStorefrontAnnouncement(): Promise<ActiveStorefrontAnnouncement | null> {
  const [announcements, publicCoupons] = await Promise.all([
    fetchStorefrontAnnouncements(),
    fetchStorefrontPromotions(),
  ]);

  return getActiveAnnouncement(announcements, publicCoupons);
}

/**
 * Fetch eligible public coupons for CMS dropdown selection.
 */
export async function fetchPublicCouponsForCms(): Promise<CouponOption[]> {
  try {
    // Query coupons marked show_on_storefront
    const { data, error } = await supabase
      .from("coupons")
      .select("*")
      .eq("show_on_storefront", true)
      .order("created_at", { ascending: false });

    if (!error && Array.isArray(data)) {
      const now = new Date();
      return data.map((coupon: any) => {
        const state = getCouponEligibilityState(coupon, now);
        return {
          id: coupon.id,
          code: coupon.code,
          discount_label: formatDiscountLabel(coupon),
          discount_type: coupon.discount_type,
          discount_value: coupon.discount_value,
          display_title: coupon.display_title || null,
          status: state.status,
          status_reason: state.reason,
          is_eligible_now: state.eligible,
          show_on_storefront: coupon.show_on_storefront === true,
          raw: coupon as StorefrontCoupon,
        };
      });
    }
  } catch (err) {
    console.error("Error fetching public coupons for CMS:", err);
  }

  // Fallback to fetchStorefrontPromotions
  const storefrontOffers = await fetchStorefrontPromotions();
  const now = new Date();
  return storefrontOffers.map((offer) => {
    const state = getCouponEligibilityState(offer, now);
    return {
      id: offer.id,
      code: offer.code,
      discount_label: formatDiscountLabel(offer),
      discount_type: offer.discount_type,
      discount_value: offer.discount_value,
      display_title: offer.display_title || null,
      status: state.status,
      status_reason: state.reason,
      is_eligible_now: state.eligible,
      show_on_storefront: true,
      raw: offer,
    };
  });
}

/**
 * Save announcement configuration in authoritative public.announcements table.
 */
export async function saveAnnouncementInCms(
  announcement: AnnouncementBarConfig
): Promise<{ success: boolean; data?: AnnouncementBarConfig; error?: string }> {
  if (!(announcement.name || "").trim()) {
    return { success: false, error: "Configuration label/name is required." };
  }
  if (!(announcement.announcement_copy || "").trim()) {
    return { success: false, error: "Announcement copy is required." };
  }

  const rawLink = (announcement.link_url || "").trim();
  const safeLink = sanitizeAnnouncementLink(rawLink);
  if (rawLink && !safeLink) {
    return {
      success: false,
      error: "Announcement link URL must start with '/' or 'https://'.",
    };
  }

  const scheduleValidation = validateAnnouncementSchedule(announcement.starts_at, announcement.ends_at);
  if (!scheduleValidation.valid) {
    return { success: false, error: scheduleValidation.error };
  }

  const nowIso = new Date().toISOString();
  const hasRealUuid = UUID_REGEX.test(announcement.id || "");

  const payload: Record<string, any> = {
    ...(hasRealUuid ? { id: announcement.id } : {}),
    name: announcement.name.trim(),
    is_enabled: announcement.is_enabled,
    status: announcement.status,
    priority: Number(announcement.priority || 0),
    sort_order: Number(announcement.sort_order || 0),
    free_shipping_threshold: Number(announcement.free_shipping_threshold ?? 999),
    announcement_copy: announcement.announcement_copy.trim(),
    link_url: safeLink,
    link_label: (announcement.link_label || "").trim() || null,
    coupon_link_mode: announcement.coupon_link_mode,
    selected_coupon_id: announcement.selected_coupon_id || null,
    selected_coupon_code: announcement.selected_coupon_code || null,
    coupon_template: announcement.coupon_template,
    starts_at: announcement.starts_at || null,
    ends_at: announcement.ends_at || null,
    updated_at: nowIso,
  };

  const { data: dbData, error: dbError } = await (supabase.from("announcements" as any) as any)
    .upsert(payload, { onConflict: "id" })
    .select()
    .single();

  if (dbError) {
    return { success: false, error: dbError.message };
  }

  const saved = dbData as AnnouncementBarConfig;

  // Only sync global shipping threshold when this announcement is actively live on storefront
  // so drafts, disabled configs, or future campaigns never alter checkout shipping fees.
  if (isAnnouncementScheduledAndActive(saved) && saved.free_shipping_threshold != null) {
    try {
      const { error: syncRpcError } = await (supabase.rpc as any)("save_announcement_display_settings", {
        p_display_mode: null,
        p_rotation_seconds: null,
        p_free_shipping_threshold: saved.free_shipping_threshold,
      });
      if (syncRpcError) {
        await supabase.from("site_settings").upsert(
          {
            key: SHIPPING_KEY,
            value: String(saved.free_shipping_threshold),
            updated_at: nowIso,
          },
          { onConflict: "key" }
        );
      }
      clearStoreSettingsCache();
    } catch {
      // Keep announcement save successful even if global threshold sync fails
    }
  }

  return { success: true, data: saved };
}

/**
 * Delete an announcement from CMS.
 */
export async function deleteAnnouncementInCms(id: string): Promise<{ success: boolean; error?: string }> {
  if (!UUID_REGEX.test(id || "")) {
    return { success: false, error: "Invalid announcement ID." };
  }

  const { error } = await supabase.from("announcements" as any).delete().eq("id", id);
  if (error) {
    return { success: false, error: error.message };
  }

  clearStoreSettingsCache();
  return { success: true };
}
