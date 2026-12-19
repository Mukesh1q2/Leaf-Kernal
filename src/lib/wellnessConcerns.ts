import {
  Activity,
  Apple,
  Brain,
  CheckCircle2,
  Droplets,
  Flame,
  Flower2,
  Heart,
  Leaf,
  Moon,
  Shield,
  Smile,
  Sparkles,
  Sprout,
  Star,
  Sun,
  Zap,
  type LucideIcon,
} from "lucide-react";

/**
 * Shared storefront wellness concern visibility & icon resolution.
 * Visibility is strictly CMS/database-driven via `is_active` — no hardcoded
 * retired slug/name filtering on the storefront.
 */

export const CONCERN_ICON_MAP: Record<string, LucideIcon> = {
  activity: Activity,
  apple: Apple,
  brain: Brain,
  "mind-focus": Brain,
  "check-circle": CheckCircle2,
  check: CheckCircle2,
  droplets: Droplets,
  flame: Flame,
  flower: Flower2,
  heart: Heart,
  "heart-care": Heart,
  leaf: Leaf,
  nutrition: Leaf,
  "nutrition-support": Leaf,
  moon: Moon,
  "sleep-care": Moon,
  "stress-relief": Moon,
  shield: Shield,
  immunity: Shield,
  smile: Smile,
  sparkles: Sparkles,
  sprout: Sprout,
  star: Star,
  sun: Sun,
  zap: Zap,
  energy: Zap,
};

export const SUPPORTED_CONCERN_ICON_NAMES = [
  "Shield",
  "Moon",
  "Leaf",
  "Heart",
  "Brain",
  "Zap",
  "Sun",
  "Sparkles",
  "Flame",
  "Droplets",
  "Sprout",
  "Apple",
  "Activity",
  "Smile",
  "Flower",
  "Star",
] as const;

const EMOJI_RE = /\p{Extended_Pictographic}/u;

export function isEmojiIcon(value?: string | null): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 12) return false;
  // Pure ASCII words like "Moon" or "Leaf" must NEVER be treated as emojis
  if (/^[a-z0-9\s_-]+$/i.test(trimmed)) return false;
  return EMOJI_RE.test(trimmed);
}

export function resolveConcernIcon(
  iconValue?: string | null,
  slug?: string | null
): { kind: "emoji"; emoji: string } | { kind: "lucide"; Icon: LucideIcon } {
  const trimmed = (iconValue || "").trim();
  if (isEmojiIcon(trimmed)) {
    return { kind: "emoji", emoji: trimmed };
  }

  const normalizedKey = trimmed.toLowerCase().replace(/\s+/g, "-");
  if (normalizedKey && CONCERN_ICON_MAP[normalizedKey]) {
    return { kind: "lucide", Icon: CONCERN_ICON_MAP[normalizedKey] };
  }

  const slugKey = (slug || "").trim().toLowerCase();
  if (slugKey && CONCERN_ICON_MAP[slugKey]) {
    return { kind: "lucide", Icon: CONCERN_ICON_MAP[slugKey] };
  }

  return { kind: "lucide", Icon: Leaf };
}

/**
 * Returns true only when a concern is missing or explicitly deactivated in CMS (`is_active === false`).
 * Visibility is strictly CMS-controlled rather than hardcoded by slug or name.
 */
export function isRetiredHealthConcern(concern: {
  slug?: string | null;
  name?: string | null;
  is_active?: boolean | null;
}): boolean {
  if (!concern) return true;
  return concern.is_active === false;
}

export function filterActiveStorefrontConcerns<
  T extends { slug?: string | null; name?: string | null; is_active?: boolean | null }
>(concerns: T[]): T[] {
  return (concerns || []).filter((c) => !isRetiredHealthConcern(c));
}
