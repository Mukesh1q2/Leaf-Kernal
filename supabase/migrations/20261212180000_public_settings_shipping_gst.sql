-- ==============================================================================
-- Expose standard_shipping_fee and gst_rate_pct in public site_settings policy
-- and seed default rows if absent.
-- ==============================================================================

INSERT INTO public.site_settings (key, value)
VALUES
  ('standard_shipping_fee', '79'),
  ('gst_rate_pct', '18')
ON CONFLICT (key) DO NOTHING;

DROP POLICY IF EXISTS "Public non-sensitive settings are readable" ON public.site_settings;
CREATE POLICY "Public non-sensitive settings are readable"
ON public.site_settings FOR SELECT
TO anon, authenticated
USING (key IN (
  'store_name', 'store_tagline', 'free_shipping_threshold', 'standard_shipping_fee',
  'gst_rate_pct', 'cod_enabled', 'cod_fee',
  'instagram_url', 'facebook_url', 'youtube_url', 'twitter_url', 'x_url',
  'seo_default_description', 'seo_title_template',
  'maintenance_mode', 'subscription_default_discount_pct',
  'loyalty_earn_per_rupees', 'loyalty_max_redeem_pct', 'loyalty_redeem_rate',
  'loyalty_review_bonus', 'loyalty_signup_bonus',
  'loyalty_tier_gold_min', 'loyalty_tier_gold_mult',
  'loyalty_tier_silver_min', 'loyalty_tier_silver_mult',
  'fssai_number', 'gstin',
  'contact_email', 'support_phone', 'whatsapp_number', 'business_address',
  'company_name', 'company_address', 'company_gstin', 'announcement_bars',
  'hero_headline', 'hero_subtitle', 'hero_cta_text', 'hero_cta_link',
  'quality_statement', 'stat_plant_based', 'stat_heritage', 'stat_quality', 'stat_delivery'
));
