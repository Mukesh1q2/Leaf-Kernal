/**
 * Shared storefront wellness concern filtering & normalization.
 * Keeps retired concerns hidden across storefront navigation, filters, and quiz
 * while preserving underlying CMS/order history safely.
 */

export const RETIRED_HEALTH_CONCERN_SLUGS = [
  "gut-care",
  "joint-care",
  "skin-hair",
  "radiant-skin-hair",
  "metabolism",
  "mens-health",
  "womens-health",
] as const;

export const RETIRED_HEALTH_CONCERN_NAMES = [
  "gut care",
  "joint care",
  "skin & hair",
  "radiant skin & hair",
  "metabolism",
  "men's health",
  "mens health",
  "women's health",
  "womens health",
] as const;

const retiredSlugSet = new Set<string>(RETIRED_HEALTH_CONCERN_SLUGS);
const retiredNameSet = new Set<string>(RETIRED_HEALTH_CONCERN_NAMES);

export function isRetiredHealthConcern(concern: {
  slug?: string | null;
  name?: string | null;
  is_active?: boolean | null;
}): boolean {
  if (!concern) return true;
  if (concern.is_active === false) return true;
  const slug = (concern.slug || "").trim().toLowerCase();
  const name = (concern.name || "").trim().toLowerCase();
  return retiredSlugSet.has(slug) || retiredNameSet.has(name);
}

export function filterActiveStorefrontConcerns<
  T extends { slug?: string | null; name?: string | null; is_active?: boolean | null }
>(concerns: T[]): T[] {
  return (concerns || []).filter((c) => !isRetiredHealthConcern(c));
}
