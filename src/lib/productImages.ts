/**
 * Product Image Resolution & Fallback Engine
 *
 * Maps active UVEDIQ product slugs and names to authentic local assets
 * when remote storage URLs are unavailable or unconfigured.
 */

import heroSuperfoods from "@/assets/hero-superfoods.jpg";

export const DEFAULT_FALLBACK_IMAGE = heroSuperfoods;

const ASSET_KEYWORDS: { keywords: string[]; asset: string }[] = [
  {
    keywords: ["ashwagandha", "withania"],
    asset: "/images/products/uvediq-ashwagandha-capsules-hero.jpg",
  },
  {
    keywords: ["moringa", "drumstick"],
    asset: "/images/products/uvediq-moringa-powder-front.png",
  },
  {
    keywords: ["wheatgrass"],
    asset: "/images/products/uvediq-wheatgrass-powder-front.jpg",
  },
  {
    keywords: ["makhana", "fox nut", "lotus seed"],
    asset: "/images/products/uvediq-jumbo-makhana-pack.png",
  },
  {
    keywords: ["bundle", "combo", "trio", "pack"],
    asset: heroSuperfoods,
  },
];

/**
 * Resolve the best local fallback asset based on slug or product name.
 */
export const getLocalFallbackImage = (slugOrName?: string | null): string => {
  if (!slugOrName) return DEFAULT_FALLBACK_IMAGE;

  const normalized = slugOrName.toLowerCase().replace(/[-_]/g, " ");

  for (const item of ASSET_KEYWORDS) {
    if (item.keywords.some((kw) => normalized.includes(kw))) {
      return item.asset;
    }
  }

  return DEFAULT_FALLBACK_IMAGE;
};

/**
 * Build rich, descriptive, accessibility-compliant alt text for products.
 */
export const buildProductAltText = (
  name?: string | null,
  context?: { category?: string | null; index?: number }
): string => {
  const brand = "UVEDIQ";
  const productName = (name || "Ayurvedic Superfood").trim();
  const prefixedName = productName.toUpperCase().startsWith(brand)
    ? productName
    : `${brand} ${productName}`;

  if (context?.index !== undefined && context.index > 0) {
    return `${prefixedName} - Product view ${context.index + 1}`;
  }

  if (context?.category) {
    return `${prefixedName} - Premium ${context.category}`;
  }

  return `${prefixedName} - Pure Ayurvedic Plant Nutrition`;
};
