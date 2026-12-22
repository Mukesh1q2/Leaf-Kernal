import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface StoreSettings {
  store_name: string;
  store_tagline: string;
  contact_email: string;
  support_phone: string;
  whatsapp_number: string;
  business_address: string;
  fssai_number: string;
  gstin: string;
  instagram_url: string;
  facebook_url: string;
  youtube_url: string;
  twitter_url: string;
  free_shipping_threshold: number;
  standard_shipping_fee: number;
  gst_rate_pct: number;
  cod_enabled: boolean;
  cod_fee: number;
  maintenance_mode: boolean;
  seo_title_template: string;
  seo_default_description: string;
  hero_headline: string;
  hero_subtitle: string;
  hero_cta_text: string;
  hero_cta_link: string;
  hero_quiz_cta_enabled: boolean;
  hero_quiz_cta_label: string;
  hero_quiz_cta_link: string;
  hero_carousel_autoplay_enabled: boolean;
  hero_carousel_interval_seconds: number;
  quality_statement: string;
  stat_plant_based: string;
  stat_heritage: string;
  stat_quality: string;
  stat_delivery: string;
  home_best_sellers_enabled: boolean;
  home_best_sellers_eyebrow: string;
  home_best_sellers_title: string;
  home_best_sellers_subtitle: string;
  home_best_sellers_mode: "auto" | "manual";
  home_best_sellers_product_ids: string[];
  home_best_sellers_limit: number;
  home_trending_enabled: boolean;
  home_trending_title: string;
  home_trending_subtitle: string;
  home_trending_mode: "auto" | "manual";
  home_trending_product_ids: string[];
  home_trending_limit: number;
  pincode_check_enabled: boolean;
  quiz_enabled: boolean;
  return_policy_title: string;
  return_policy_summary: string;
  return_policy_effective_date: string;
  return_policy_html: string;
  shipping_policy_effective_date: string;
  shipping_policy_damage_window: string;
  terms_effective_date: string;
  referral_reward_pct: number;
  referral_min_order_inr: number;
  referral_coupon_expiry_days: number;
}

function parseJsonIdArray(raw?: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string" && id.trim().length > 0) : [];
  } catch {
    return [];
  }
}

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  store_name: "Leaf & Kernel",
  store_tagline: "Plant-Powered Superfoods & Ayurvedic Wellness",
  contact_email: "customercare@leafandkernel.com",
  support_phone: "+91 8796745590",
  whatsapp_number: "918796745590",
  business_address: "Shop No. 4, Ground Floor, F-8/25, Sector 15, Rohini, New Delhi – 110089, India",
  fssai_number: "13326998000385",
  gstin: "07AANFL1400G1ZO",
  instagram_url: "https://instagram.com/leafandkernel",
  facebook_url: "https://facebook.com/leafandkernel",
  youtube_url: "",
  twitter_url: "",
  free_shipping_threshold: 799,
  standard_shipping_fee: 79,
  gst_rate_pct: 18,
  cod_enabled: true,
  cod_fee: 49,
  maintenance_mode: false,
  seo_title_template: "{page} | Leaf & Kernel",
  seo_default_description: "Shop pure, plant-powered Ayurvedic superfoods, Ashwagandha capsules, Moringa, Wheatgrass & Jumbo Makhana. Free shipping on orders above ₹999.",
  hero_headline: "Plant-powered superfoods for modern life",
  hero_subtitle: "Rooted in ancient Ayurvedic wisdom, crafted with care for your everyday wellness journey.",
  hero_cta_text: "Shop Superfoods",
  hero_cta_link: "/shop",
  hero_quiz_cta_enabled: true,
  hero_quiz_cta_label: "✨ Take the 60s Quiz",
  hero_quiz_cta_link: "/quiz",
  hero_carousel_autoplay_enabled: true,
  hero_carousel_interval_seconds: 6,
  quality_statement: "Pure green goodness and authentic Ayurvedic superfoods, crafted with complete integrity for your everyday wellness.",
  stat_plant_based: "100%",
  stat_heritage: "Pure",
  stat_quality: "Lab-Tested",
  stat_delivery: "Pan-India",
  home_best_sellers_enabled: true,
  home_best_sellers_eyebrow: "Customer Favorites",
  home_best_sellers_title: "Our Best Sellers",
  home_best_sellers_subtitle: "",
  home_best_sellers_mode: "auto",
  home_best_sellers_product_ids: [],
  home_best_sellers_limit: 8,
  home_trending_enabled: true,
  home_trending_title: "Trending Now",
  home_trending_subtitle: "What our community is loving this week",
  home_trending_mode: "auto",
  home_trending_product_ids: [],
  home_trending_limit: 8,
  pincode_check_enabled: true,
  quiz_enabled: true,
  return_policy_title: "Return & Replacement Policy",
  return_policy_summary: "7-day return & replacement window for damaged, wrong, defective, or missing items.",
  return_policy_effective_date: "2026-12-20",
  shipping_policy_effective_date: "2026-12-22",
  shipping_policy_damage_window: "7 days",
  terms_effective_date: "2026-12-22",
  return_policy_html:
    "<h2>1. Return &amp; Replacement Eligibility</h2><p>We accept returns or replacements only in the following cases:</p><ul><li>You received a damaged product.</li><li>You received the wrong product.</li><li>The product is defective or unfit for use upon delivery.</li><li>The product is missing from your order.</li></ul><p>To be eligible, you must notify us within <strong>7 days</strong> of receiving your order.</p><h2>2. Products Not Eligible for Return</h2><p>For safety and hygiene reasons, we do not accept returns or exchanges for:</p><ul><li>Opened or used products.</li><li>Products damaged due to improper storage or misuse after delivery.</li><li>Products returned without their original packaging.</li><li>Products reported after the 7-day eligible period.</li></ul><h2>3. How to Request a Return or Replacement</h2><p>Please contact our Customer Support with your Order Number, product name, brief description, and clear photos of the product, packaging, and shipping label. Our team responds within <strong>2 business days</strong>.</p><h2>4. Replacement &amp; Refunds</h2><p>If approved, we ship a replacement at no additional cost (subject to stock availability). If a replacement cannot be arranged, approved refunds are processed to the original payment method within <strong>5–10 business days</strong>. Shipping charges are non-refundable unless the return is due to our error.</p><h2>5. Order Cancellation</h2><p>Orders may be cancelled before they are shipped. Once dispatched, orders cannot be cancelled — but you may request a return or replacement if eligible under this policy.</p>",
  referral_reward_pct: 10,
  referral_min_order_inr: 499,
  referral_coupon_expiry_days: 30,
};

export function resolveStoreSettings(map: Record<string, string>): StoreSettings {
  return {
    store_name: map.store_name || DEFAULT_STORE_SETTINGS.store_name,
    store_tagline: map.store_tagline || DEFAULT_STORE_SETTINGS.store_tagline,
    contact_email: map.contact_email || DEFAULT_STORE_SETTINGS.contact_email,
    support_phone: map.support_phone || DEFAULT_STORE_SETTINGS.support_phone,
    whatsapp_number: map.whatsapp_number ? map.whatsapp_number.replace(/\D/g, "") : DEFAULT_STORE_SETTINGS.whatsapp_number,
    business_address: map.business_address || DEFAULT_STORE_SETTINGS.business_address,
    fssai_number: map.fssai_number || DEFAULT_STORE_SETTINGS.fssai_number,
    gstin: map.gstin || DEFAULT_STORE_SETTINGS.gstin,
    instagram_url: map.instagram_url || DEFAULT_STORE_SETTINGS.instagram_url,
    facebook_url: map.facebook_url || DEFAULT_STORE_SETTINGS.facebook_url,
    youtube_url: map.youtube_url || DEFAULT_STORE_SETTINGS.youtube_url,
    twitter_url: map.twitter_url || map.x_url || DEFAULT_STORE_SETTINGS.twitter_url,
    free_shipping_threshold: map.free_shipping_threshold !== undefined && map.free_shipping_threshold !== "" ? Number(map.free_shipping_threshold) : DEFAULT_STORE_SETTINGS.free_shipping_threshold,
    standard_shipping_fee: map.standard_shipping_fee !== undefined && map.standard_shipping_fee !== "" ? Math.max(0, Number(map.standard_shipping_fee)) : DEFAULT_STORE_SETTINGS.standard_shipping_fee,
    gst_rate_pct: map.gst_rate_pct !== undefined && map.gst_rate_pct !== "" ? Math.max(0, Number(map.gst_rate_pct)) : DEFAULT_STORE_SETTINGS.gst_rate_pct,
    cod_enabled: map.cod_enabled !== undefined ? map.cod_enabled === "true" : DEFAULT_STORE_SETTINGS.cod_enabled,
    cod_fee: map.cod_fee ? Number(map.cod_fee) : DEFAULT_STORE_SETTINGS.cod_fee,
    maintenance_mode: map.maintenance_mode === "true",
    seo_title_template: map.seo_title_template || DEFAULT_STORE_SETTINGS.seo_title_template,
    seo_default_description: map.seo_default_description || DEFAULT_STORE_SETTINGS.seo_default_description,
    hero_headline: map.hero_headline || DEFAULT_STORE_SETTINGS.hero_headline,
    hero_subtitle: map.hero_subtitle || DEFAULT_STORE_SETTINGS.hero_subtitle,
    hero_cta_text: map.hero_cta_text || DEFAULT_STORE_SETTINGS.hero_cta_text,
    hero_cta_link: map.hero_cta_link || DEFAULT_STORE_SETTINGS.hero_cta_link,
    hero_quiz_cta_enabled:
      map.hero_quiz_cta_enabled !== undefined ? map.hero_quiz_cta_enabled !== "false" : true,
    hero_quiz_cta_label: map.hero_quiz_cta_label || DEFAULT_STORE_SETTINGS.hero_quiz_cta_label,
    hero_quiz_cta_link: map.hero_quiz_cta_link || DEFAULT_STORE_SETTINGS.hero_quiz_cta_link,
    hero_carousel_autoplay_enabled:
      map.hero_carousel_autoplay_enabled !== undefined
        ? map.hero_carousel_autoplay_enabled !== "false"
        : true,
    hero_carousel_interval_seconds: Math.max(
      3,
      Math.min(30, Math.round(Number(map.hero_carousel_interval_seconds) || 6))
    ),
    quality_statement: map.quality_statement || DEFAULT_STORE_SETTINGS.quality_statement,
    stat_plant_based: map.stat_plant_based || DEFAULT_STORE_SETTINGS.stat_plant_based,
    stat_heritage: map.stat_heritage || DEFAULT_STORE_SETTINGS.stat_heritage,
    stat_quality: map.stat_quality || DEFAULT_STORE_SETTINGS.stat_quality,
    stat_delivery: map.stat_delivery || DEFAULT_STORE_SETTINGS.stat_delivery,
    home_best_sellers_enabled:
      map.home_best_sellers_enabled !== undefined ? map.home_best_sellers_enabled !== "false" : true,
    home_best_sellers_eyebrow: map.home_best_sellers_eyebrow ?? DEFAULT_STORE_SETTINGS.home_best_sellers_eyebrow,
    home_best_sellers_title: map.home_best_sellers_title || DEFAULT_STORE_SETTINGS.home_best_sellers_title,
    home_best_sellers_subtitle: map.home_best_sellers_subtitle ?? "",
    home_best_sellers_mode: map.home_best_sellers_mode === "manual" ? "manual" : "auto",
    home_best_sellers_product_ids: parseJsonIdArray(map.home_best_sellers_product_ids),
    home_best_sellers_limit: Math.max(1, Math.min(16, Number(map.home_best_sellers_limit) || 8)),
    home_trending_enabled:
      map.home_trending_enabled !== undefined ? map.home_trending_enabled !== "false" : true,
    home_trending_title: map.home_trending_title || DEFAULT_STORE_SETTINGS.home_trending_title,
    home_trending_subtitle: map.home_trending_subtitle ?? DEFAULT_STORE_SETTINGS.home_trending_subtitle,
    home_trending_mode: map.home_trending_mode === "manual" ? "manual" : "auto",
    home_trending_product_ids: parseJsonIdArray(map.home_trending_product_ids),
    home_trending_limit: Math.max(1, Math.min(16, Number(map.home_trending_limit) || 8)),
    pincode_check_enabled:
      map.pincode_check_enabled !== undefined ? map.pincode_check_enabled !== "false" : true,
    quiz_enabled:
      map.quiz_enabled !== undefined ? map.quiz_enabled !== "false" : true,
    return_policy_title: map.return_policy_title || DEFAULT_STORE_SETTINGS.return_policy_title,
    return_policy_summary: map.return_policy_summary || DEFAULT_STORE_SETTINGS.return_policy_summary,
    return_policy_effective_date:
      map.return_policy_effective_date || DEFAULT_STORE_SETTINGS.return_policy_effective_date,
    return_policy_html: map.return_policy_html || DEFAULT_STORE_SETTINGS.return_policy_html,
    shipping_policy_effective_date:
      map.shipping_policy_effective_date || DEFAULT_STORE_SETTINGS.shipping_policy_effective_date,
    shipping_policy_damage_window:
      map.shipping_policy_damage_window || DEFAULT_STORE_SETTINGS.shipping_policy_damage_window,
    terms_effective_date:
      map.terms_effective_date || DEFAULT_STORE_SETTINGS.terms_effective_date,
    referral_reward_pct: Math.max(1, Math.min(50, Number(map.referral_reward_pct) || 10)),
    referral_min_order_inr:
      map.referral_min_order_inr !== undefined && map.referral_min_order_inr !== ""
        ? Math.max(0, Number(map.referral_min_order_inr))
        : DEFAULT_STORE_SETTINGS.referral_min_order_inr,
    referral_coupon_expiry_days: Math.max(1, Math.min(365, Number(map.referral_coupon_expiry_days) || 30)),
  };
}

let cachedSettings: StoreSettings | null = null;
let pendingPromise: Promise<StoreSettings> | null = null;

export async function fetchStoreSettings(): Promise<StoreSettings> {
  if (cachedSettings) return cachedSettings;
  if (pendingPromise) return pendingPromise;

  pendingPromise = (async () => {
    try {
      const { data, error } = await supabase.from("site_settings").select("key, value");
      if (error) {
        console.warn("Could not load site_settings from Supabase, using defaults:", error.message);
        return DEFAULT_STORE_SETTINGS;
      }

      const map: Record<string, string> = {};
      (data || []).forEach((row) => {
        if (row.key && row.value !== null && row.value !== undefined) {
          map[row.key] = row.value;
        }
      });

      const merged = resolveStoreSettings(map);
      cachedSettings = merged;
      return merged;
    } catch (e) {
      console.warn("Exception fetching site_settings:", e);
      return DEFAULT_STORE_SETTINGS;
    } finally {
      pendingPromise = null;
    }
  })();

  return pendingPromise;
}

export function clearStoreSettingsCache() {
  cachedSettings = null;
  pendingPromise = null;
}

export function useStoreSettings() {
  const [settings, setSettings] = useState<StoreSettings>(cachedSettings || DEFAULT_STORE_SETTINGS);
  const [loading, setLoading] = useState(!cachedSettings);

  useEffect(() => {
    let mounted = true;
    fetchStoreSettings().then((s) => {
      if (mounted) {
        setSettings(s);
        setLoading(false);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  return { settings, loading };
}
