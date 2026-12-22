-- Forward-only security & storefront RLS hardening migration
-- 1. Restrict public `product-images` bucket to safe image MIME types and 10 MB max size.
--    Prevents stored XSS (e.g. HTML/SVG uploads) and oversized file abuse.
-- 2. Sync `public.site_settings` public SELECT allowlist with current non-sensitive storefront
--    keys (excluding internal `bigship_*` and `environment` keys), and add explicit WITH CHECK
--    to the admin write policy.

UPDATE storage.buckets
SET
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif'
  ]::text[]
WHERE id = 'product-images';

DROP POLICY IF EXISTS "Admins can manage settings" ON public.site_settings;
CREATE POLICY "Admins can manage settings"
  ON public.site_settings
  FOR ALL
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

DROP POLICY IF EXISTS "Public non-sensitive settings are readable" ON public.site_settings;
CREATE POLICY "Public non-sensitive settings are readable"
  ON public.site_settings
  FOR SELECT
  TO anon, authenticated
  USING (
    key = ANY (ARRAY[
      'store_name'::text,
      'store_tagline'::text,
      'free_shipping_threshold'::text,
      'standard_shipping_fee'::text,
      'gst_rate_pct'::text,
      'cod_enabled'::text,
      'cod_fee'::text,
      'instagram_url'::text,
      'facebook_url'::text,
      'youtube_url'::text,
      'twitter_url'::text,
      'x_url'::text,
      'seo_default_description'::text,
      'seo_title_template'::text,
      'maintenance_mode'::text,
      'subscription_default_discount_pct'::text,
      'loyalty_earn_per_rupees'::text,
      'loyalty_max_redeem_pct'::text,
      'loyalty_redeem_rate'::text,
      'loyalty_review_bonus'::text,
      'loyalty_signup_bonus'::text,
      'loyalty_tier_gold_min'::text,
      'loyalty_tier_gold_mult'::text,
      'loyalty_tier_silver_min'::text,
      'loyalty_tier_silver_mult'::text,
      'fssai'::text,
      'fssai_number'::text,
      'gstin'::text,
      'contact_email'::text,
      'company_email'::text,
      'company_phone'::text,
      'support_phone'::text,
      'whatsapp_number'::text,
      'business_address'::text,
      'company_name'::text,
      'company_address'::text,
      'company_gstin'::text,
      'announcement_bars'::text,
      'announcement_display_mode'::text,
      'announcement_rotation_seconds'::text,
      'announcement_marquee_direction'::text,
      'announcement_marquee_speed_seconds'::text,
      'hero_headline'::text,
      'hero_subtitle'::text,
      'hero_cta_text'::text,
      'hero_cta_link'::text,
      'hero_carousel_autoplay_enabled'::text,
      'hero_carousel_interval_seconds'::text,
      'hero_quiz_cta_enabled'::text,
      'hero_quiz_cta_label'::text,
      'hero_quiz_cta_link'::text,
      'quality_statement'::text,
      'stat_plant_based'::text,
      'stat_heritage'::text,
      'stat_quality'::text,
      'stat_delivery'::text,
      'home_best_sellers_enabled'::text,
      'home_best_sellers_eyebrow'::text,
      'home_best_sellers_title'::text,
      'home_best_sellers_subtitle'::text,
      'home_best_sellers_mode'::text,
      'home_best_sellers_product_ids'::text,
      'home_best_sellers_limit'::text,
      'home_trending_enabled'::text,
      'home_trending_title'::text,
      'home_trending_subtitle'::text,
      'home_trending_mode'::text,
      'home_trending_product_ids'::text,
      'home_trending_limit'::text,
      'pincode_check_enabled'::text,
      'quiz_enabled'::text,
      'referral_reward_pct'::text,
      'referral_min_order_inr'::text,
      'referral_coupon_expiry_days'::text,
      'return_policy_title'::text,
      'return_policy_summary'::text,
      'return_policy_html'::text,
      'return_policy_effective_date'::text,
      'shipping_policy_effective_date'::text,
      'shipping_policy_damage_window'::text,
      'terms_effective_date'::text
    ])
  );
