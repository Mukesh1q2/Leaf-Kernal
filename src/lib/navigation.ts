import { supabase } from "@/integrations/supabase/client";

export type NavigationLocation = "header" | "mobile_drawer" | "footer_company" | "footer_support";

export interface NavigationItemRecord {
  id: string;
  location: NavigationLocation;
  parent_id: string | null;
  label: string;
  url: string;
  is_external: boolean;
  open_in_new_tab: boolean;
  sort_order: number;
  is_active: boolean;
}

export interface HeaderNavNode {
  id: string;
  label: string;
  href: string;
  isExternal?: boolean;
  openInNewTab?: boolean;
  children?: HeaderNavNode[];
}

export const DEFAULT_HEADER_NAV: HeaderNavNode[] = [
  { id: "default-home", label: "Home", href: "/" },
  { id: "default-shop", label: "Shop", href: "/shop" },
  { id: "default-bundles", label: "Combos & Bundles", href: "/bundles" },
  { id: "default-about", label: "About", href: "/about" },
  { id: "default-quiz", label: "Quiz", href: "/quiz" },
  { id: "default-blog", label: "Blog", href: "/blog" },
  { id: "default-faq", label: "FAQ", href: "/faq" },
  { id: "default-contact", label: "Contact", href: "/contact" },
];

export const DEFAULT_MOBILE_DRAWER_NAV: NavigationItemRecord[] = [
  { id: "mob-account", location: "mobile_drawer", parent_id: null, label: "My account", url: "/account", is_external: false, open_in_new_tab: false, sort_order: 10, is_active: true },
  { id: "mob-wishlist", location: "mobile_drawer", parent_id: null, label: "Wishlist", url: "/wishlist", is_external: false, open_in_new_tab: false, sort_order: 20, is_active: true },
  { id: "mob-track", location: "mobile_drawer", parent_id: null, label: "Track an order", url: "/track", is_external: false, open_in_new_tab: false, sort_order: 30, is_active: true },
  { id: "mob-quiz", location: "mobile_drawer", parent_id: null, label: "Wellness quiz", url: "/quiz", is_external: false, open_in_new_tab: false, sort_order: 40, is_active: true },
  { id: "mob-about", location: "mobile_drawer", parent_id: null, label: "About us", url: "/about", is_external: false, open_in_new_tab: false, sort_order: 50, is_active: true },
  { id: "mob-blog", location: "mobile_drawer", parent_id: null, label: "Journal", url: "/blog", is_external: false, open_in_new_tab: false, sort_order: 60, is_active: true },
  { id: "mob-faq", location: "mobile_drawer", parent_id: null, label: "FAQs", url: "/faq", is_external: false, open_in_new_tab: false, sort_order: 70, is_active: true },
  { id: "mob-contact", location: "mobile_drawer", parent_id: null, label: "Contact", url: "/contact", is_external: false, open_in_new_tab: false, sort_order: 80, is_active: true },
  { id: "mob-whatsapp-care", location: "mobile_drawer", parent_id: null, label: "Customer Care (WhatsApp)", url: "https://wa.me/918796745590", is_external: true, open_in_new_tab: true, sort_order: 85, is_active: true },
];

export const DEFAULT_FOOTER_COMPANY_NAV: NavigationItemRecord[] = [
  { id: "fc-about", location: "footer_company", parent_id: null, label: "About Us", url: "/about", is_external: false, open_in_new_tab: false, sort_order: 10, is_active: true },
  { id: "fc-blog", location: "footer_company", parent_id: null, label: "Blog", url: "/blog", is_external: false, open_in_new_tab: false, sort_order: 20, is_active: true },
  { id: "fc-contact", location: "footer_company", parent_id: null, label: "Contact Us", url: "/contact", is_external: false, open_in_new_tab: false, sort_order: 30, is_active: true },
  { id: "fc-quiz", location: "footer_company", parent_id: null, label: "Wellness Quiz", url: "/quiz", is_external: false, open_in_new_tab: false, sort_order: 40, is_active: true },
];

export const DEFAULT_FOOTER_SUPPORT_NAV: NavigationItemRecord[] = [
  { id: "fs-faq", location: "footer_support", parent_id: null, label: "FAQs", url: "/faq", is_external: false, open_in_new_tab: false, sort_order: 10, is_active: true },
  { id: "fs-contact", location: "footer_support", parent_id: null, label: "Contact Customer Care", url: "https://wa.me/918796745590", is_external: true, open_in_new_tab: true, sort_order: 20, is_active: true },
  { id: "fs-account", location: "footer_support", parent_id: null, label: "My Account", url: "/account", is_external: false, open_in_new_tab: false, sort_order: 30, is_active: true },
  { id: "fs-track", location: "footer_support", parent_id: null, label: "Track Order", url: "/track", is_external: false, open_in_new_tab: false, sort_order: 40, is_active: true },
  { id: "fs-ship", location: "footer_support", parent_id: null, label: "Shipping Policy", url: "/shipping-policy", is_external: false, open_in_new_tab: false, sort_order: 50, is_active: true },
  { id: "fs-ret", location: "footer_support", parent_id: null, label: "Return & Refund", url: "/return-policy", is_external: false, open_in_new_tab: false, sort_order: 60, is_active: true },
  { id: "fs-priv", location: "footer_support", parent_id: null, label: "Privacy Policy", url: "/privacy-policy", is_external: false, open_in_new_tab: false, sort_order: 70, is_active: true },
  { id: "fs-terms", location: "footer_support", parent_id: null, label: "Terms & Conditions", url: "/terms-conditions", is_external: false, open_in_new_tab: false, sort_order: 80, is_active: true },
];

/**
 * Validates navigation link targets. Allows only relative paths starting with a single `/`
 * or explicit http(s) URLs. Blocks protocol-relative `//`, `javascript:`, `data:`, etc.
 */
export function isValidNavigationUrl(url: string): boolean {
  const trimmed = (url || "").trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\") || trimmed.startsWith("\\")) {
    return false;
  }
  if (/[\r\n\0]/.test(trimmed)) return false;
  if (trimmed.startsWith("/")) {
    const pathPart = trimmed.split(/[?#]/)[0];
    return !pathPart.includes(":");
  }
  return /^https?:\/\/[^/\s]+/i.test(trimmed);
}

export function isQuizNavUrl(url?: string | null): boolean {
  const path = (url || "").trim().split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase();
  return path === "/quiz";
}

export function filterQuizNavItems<T extends { url?: string | null; href?: string | null }>(
  items: T[],
  quizEnabled: boolean
): T[] {
  if (quizEnabled) return items || [];
  return (items || []).filter((item) => !isQuizNavUrl(item.url ?? item.href));
}

/**
 * Builds nested header navigation tree from CMS items while keeping active category
 * dropdown injection on `/shop`.
 */
export function buildHeaderNavigation(
  cmsItems: NavigationItemRecord[],
  activeCategories: { slug: string; name: string }[],
  quizEnabled: boolean = true
): HeaderNavNode[] {
  const activeHeader = filterQuizNavItems(
    (cmsItems || [])
      .filter((i) => i.location === "header" && i.is_active && isValidNavigationUrl(i.url))
      .sort((a, b) => a.sort_order - b.sort_order),
    quizEnabled
  );

  if (activeHeader.length === 0) {
    return filterQuizNavItems(DEFAULT_HEADER_NAV, quizEnabled).map((node) => {
      if (node.href === "/shop") {
        return {
          ...node,
          children: [
            { id: "shop-all", label: "All Products", href: "/shop" },
            ...(activeCategories || []).map((c) => ({
              id: `cat-${c.slug}`,
              label: c.name,
              href: `/shop?category=${encodeURIComponent(c.slug)}`,
            })),
          ],
        };
      }
      return node;
    });
  }

  const childrenMap = new Map<string, HeaderNavNode[]>();
  for (const item of activeHeader) {
    if (item.parent_id) {
      const list = childrenMap.get(item.parent_id) || [];
      list.push({
        id: item.id,
        label: item.label,
        href: item.url,
        isExternal: item.is_external || /^https?:\/\//i.test(item.url),
        openInNewTab: item.open_in_new_tab,
      });
      childrenMap.set(item.parent_id, list);
    }
  }

  return activeHeader
    .filter((i) => !i.parent_id)
    .map((item) => {
      const customChildren = childrenMap.get(item.id) || [];
      if (item.url === "/shop" && customChildren.length === 0) {
        return {
          id: item.id,
          label: item.label,
          href: item.url,
          isExternal: item.is_external || /^https?:\/\//i.test(item.url),
          openInNewTab: item.open_in_new_tab,
          children: [
            { id: "shop-all", label: "All Products", href: "/shop" },
            ...(activeCategories || []).map((c) => ({
              id: `cat-${c.slug}`,
              label: c.name,
              href: `/shop?category=${encodeURIComponent(c.slug)}`,
            })),
          ],
        };
      }

      return {
        id: item.id,
        label: item.label,
        href: item.url,
        isExternal: item.is_external || /^https?:\/\//i.test(item.url),
        openInNewTab: item.open_in_new_tab,
        ...(customChildren.length > 0 ? { children: customChildren } : {}),
      };
    });
}

let navCache: NavigationItemRecord[] | null = null;
let navFetchPromise: Promise<NavigationItemRecord[]> | null = null;

export function clearNavigationCache() {
  navCache = null;
  navFetchPromise = null;
}

export async function fetchStorefrontNavigation(): Promise<NavigationItemRecord[]> {
  if (navCache) return navCache;
  if (navFetchPromise) return navFetchPromise;

  navFetchPromise = (async () => {
    try {
      const { data, error } = await (supabase.from("navigation_items" as any) as any)
        .select("id, location, parent_id, label, url, is_external, open_in_new_tab, sort_order, is_active")
        .eq("is_active", true)
        .order("sort_order", { ascending: true });

      if (!error && Array.isArray(data)) {
        navCache = data as NavigationItemRecord[];
        return navCache;
      }
    } catch {
      // Safe fallback handled cleanly by callers
    }
    return [];
  })();

  try {
    return await navFetchPromise;
  } finally {
    navFetchPromise = null;
  }
}
