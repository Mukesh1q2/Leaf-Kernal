import { isQuizNavUrl, isValidNavigationUrl } from "@/lib/navigation";

export interface HeroQuizCtaSettings {
  quiz_enabled: boolean;
  hero_quiz_cta_enabled: boolean;
  hero_quiz_cta_label: string;
  hero_quiz_cta_link: string;
}

export interface ResolvedHeroQuizCta {
  label: string;
  href: string;
  isExternal: boolean;
}

/**
 * Resolves the secondary Hero Quiz CTA for both active CMS banners and the
 * fallback Store Settings hero.
 *
 * Rules:
 * - If global `quiz_enabled` is false, NEVER render the Quiz CTA (even if the
 *   hero toggle is enabled).
 * - If `hero_quiz_cta_enabled` is false, do not render.
 * - Validate target URL with `isValidNavigationUrl`; reject unsafe schemes.
 */
export function resolveHeroQuizCta(
  settings: HeroQuizCtaSettings
): ResolvedHeroQuizCta | null {
  if (!settings.quiz_enabled) return null;
  if (!settings.hero_quiz_cta_enabled) return null;

  const rawLink = (settings.hero_quiz_cta_link || "/quiz").trim();
  if (!isValidNavigationUrl(rawLink)) return null;

  // Extra safety if a custom link points elsewhere while quiz_enabled is already true
  const isExternal = /^https?:\/\//i.test(rawLink);
  const label = (settings.hero_quiz_cta_label || "Take the 60s Quiz").trim();
  if (!label) return null;

  return {
    label,
    href: rawLink,
    isExternal,
  };
}

export function validateHeroQuizCtaInput(
  enabled: boolean,
  label: string,
  link: string,
  globalQuizEnabled: boolean
): { valid: boolean; error?: string } {
  if (!enabled) return { valid: true };
  if (!label.trim()) {
    return { valid: false, error: "Hero Quiz CTA label cannot be empty when enabled." };
  }
  const cleanLink = link.trim() || "/quiz";
  if (!isValidNavigationUrl(cleanLink)) {
    return {
      valid: false,
      error: "Hero Quiz CTA link must start with '/' (e.g. /quiz) or 'https://'.",
    };
  }
  if (!globalQuizEnabled && isQuizNavUrl(cleanLink)) {
    return {
      valid: false,
      error: "Global Wellness Quiz is disabled — enable it first or change the CTA destination.",
    };
  }
  return { valid: true };
}
