-- ==============================================================================
-- Migration: CMS Controls, Categories/Combos Separation, Bundle Specs,
--            Homepage Collections, Canonical GSTIN, Banners/Announcements RLS,
--            Quiz Atomic Publishing, & Blog Image Alt Text
-- ==============================================================================

-- 1. Categories: ensure is_active, tighten public read policy, restore missing
--    core catalog categories safely, separate Bundles from Shop, and link Capsules
ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_categories_is_active
  ON public.categories (is_active);

DROP POLICY IF EXISTS "Categories are public" ON public.categories;
CREATE POLICY "Categories are public"
  ON public.categories FOR SELECT
  TO anon, authenticated
  USING (
    is_active = true
    OR public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'editor'::app_role)
    OR public.has_role(auth.uid(), 'content_manager'::app_role)
    OR public.has_role(auth.uid(), 'inventory_manager'::app_role)
  );

-- Restore core storefront categories idempotently without duplicating existing slugs
INSERT INTO public.categories (name, slug, description, sort_order, is_active)
SELECT v.name, v.slug, v.description, v.sort_order, v.is_active
FROM (
  VALUES
    ('Ayurvedic Powders', 'ayurvedic-powders', '100% natural, single-origin botanical herbs and root powders.', 1, true),
    ('Capsules', 'capsules', 'Easy-to-take herbal capsules', 2, true),
    ('Superfoods & Snacks', 'superfoods-snacks', 'Nutrient-dense Ayurvedic superfoods and healthy snacks', 3, true),
    ('Seeds & Grains', 'seeds-grains', 'Nutrient-dense seeds and ancient grains', 4, true)
) AS v(name, slug, description, sort_order, is_active)
WHERE NOT EXISTS (
  SELECT 1 FROM public.categories c
  WHERE lower(c.slug) = v.slug OR lower(c.name) = lower(v.name)
);

-- Ensure Ashwagandha Capsules is linked to the Capsules category so Quiz & Shop filters work cleanly
UPDATE public.products p
SET category_id = c.id
FROM public.categories c
WHERE (p.slug = 'uvediq-ashwagandha-powder-capsules' OR p.id = '44444444-4444-4444-4444-444444444401')
  AND p.category_id IS NULL
  AND c.slug IN ('capsules', 'herbal-capsules');

-- Separate combos from Shop products: deactivate duplicate combo product & Bundles shop category
-- (Preserves order_items, product_health_concerns, and billing history)
UPDATE public.products
SET is_active = false, is_featured = false, updated_at = now()
WHERE slug = 'powerhouse-trio-combo' OR id = '66e8b568-d853-4854-927c-3b1eb2e817d3';

UPDATE public.categories
SET is_active = false
WHERE slug = 'bundles';

-- Ensure previously removed health concerns and placeholder test bundles stay inactive
UPDATE public.health_concerns
SET is_active = false
WHERE slug IN ('gut-care', 'joint-care', 'skin-hair', 'metabolism', 'mens-health', 'womens-health');

UPDATE public.product_bundles
SET is_active = false, updated_at = now()
WHERE slug = 'abcde' AND lower(trim(name)) = 'abcde';

-- 2. Exclude products belonging to inactive categories in SQL recommendation RPCs
CREATE OR REPLACE FUNCTION public.get_trending_products(p_limit int DEFAULT 8)
RETURNS SETOF public.products
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.* FROM public.products p
  LEFT JOIN public.categories c ON c.id = p.category_id
  JOIN (
    SELECT product_id, COUNT(*) FILTER (WHERE activity_type='view') * 1
         + COUNT(*) FILTER (WHERE activity_type='add_to_cart') * 3
         + COUNT(*) FILTER (WHERE activity_type='purchase') * 5 AS score
    FROM public.user_activity
    WHERE created_at > now() - interval '14 days' AND product_id IS NOT NULL
    GROUP BY product_id
  ) s ON s.product_id = p.id
  WHERE p.is_active = true
    AND (p.category_id IS NULL OR c.is_active = true)
  ORDER BY s.score DESC, p.rating DESC NULLS LAST
  LIMIT p_limit;
$$;

CREATE OR REPLACE FUNCTION public.get_recommended_products(p_user_id uuid, p_limit int DEFAULT 8)
RETURNS SETOF public.products
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH recent AS (
    SELECT product_id FROM public.user_activity
    WHERE user_id = p_user_id AND product_id IS NOT NULL
      AND created_at > now() - interval '60 days'
    ORDER BY created_at DESC LIMIT 30
  ),
  cats AS (
    SELECT DISTINCT category_id FROM public.products WHERE id IN (SELECT product_id FROM recent)
  ),
  concerns AS (
    SELECT DISTINCT concern_id FROM public.product_health_concerns
    WHERE product_id IN (SELECT product_id FROM recent)
  )
  SELECT p.* FROM public.products p
  LEFT JOIN public.categories c ON c.id = p.category_id
  WHERE p.is_active = true
    AND (p.category_id IS NULL OR c.is_active = true)
    AND p.id NOT IN (SELECT product_id FROM recent)
    AND (
      p.category_id IN (SELECT category_id FROM cats)
      OR EXISTS (
        SELECT 1 FROM public.product_health_concerns phc
        WHERE phc.product_id = p.id AND phc.concern_id IN (SELECT concern_id FROM concerns)
      )
    )
  ORDER BY p.rating DESC NULLS LAST, p.review_count DESC NULLS LAST
  LIMIT p_limit;
$$;

CREATE OR REPLACE FUNCTION public.get_frequently_bought_together(p_product_id uuid, p_limit int DEFAULT 4)
RETURNS SETOF public.products
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.* FROM public.products p
  LEFT JOIN public.categories c ON c.id = p.category_id
  JOIN (
    SELECT oi2.product_id, COUNT(*) AS freq
    FROM public.order_items oi1
    JOIN public.order_items oi2 ON oi1.order_id = oi2.order_id AND oi1.product_id <> oi2.product_id
    WHERE oi1.product_id = p_product_id
    GROUP BY oi2.product_id
    ORDER BY freq DESC
    LIMIT 20
  ) s ON s.product_id = p.id
  WHERE p.is_active = true
    AND (p.category_id IS NULL OR c.is_active = true)
  ORDER BY s.freq DESC
  LIMIT p_limit;
$$;

-- 3. Product Bundles: add Value Pack grouping + explicit packed parcel weight/dimensions
ALTER TABLE public.product_bundles
  ADD COLUMN IF NOT EXISTS is_value_pack BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS weight_grams INTEGER NOT NULL DEFAULT 300,
  ADD COLUMN IF NOT EXISTS length_cm NUMERIC(6, 2) NOT NULL DEFAULT 22,
  ADD COLUMN IF NOT EXISTS width_cm NUMERIC(6, 2) NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS height_cm NUMERIC(6, 2) NOT NULL DEFAULT 15;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'product_bundles_shipping_dimensions_positive'
  ) THEN
    ALTER TABLE public.product_bundles
      ADD CONSTRAINT product_bundles_shipping_dimensions_positive
      CHECK (weight_grams > 0 AND length_cm > 0 AND width_cm > 0 AND height_cm > 0);
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.save_bundle_atomic(uuid, text, text, text, text, numeric, numeric, boolean, jsonb);

CREATE OR REPLACE FUNCTION public.save_bundle_atomic(
  p_bundle_id uuid,
  p_name text,
  p_slug text,
  p_description text,
  p_image_url text,
  p_bundle_price numeric,
  p_original_total numeric,
  p_is_active boolean,
  p_items jsonb,
  p_is_value_pack boolean DEFAULT false,
  p_weight_grams integer DEFAULT 300,
  p_length_cm numeric DEFAULT 22,
  p_width_cm numeric DEFAULT 15,
  p_height_cm numeric DEFAULT 15
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_item jsonb;
  v_prod_id uuid;
  v_qty int;
  v_result jsonb;
  v_weight int := GREATEST(10, COALESCE(p_weight_grams, 300));
  v_l numeric := GREATEST(1, COALESCE(p_length_cm, 22));
  v_w numeric := GREATEST(1, COALESCE(p_width_cm, 15));
  v_h numeric := GREATEST(1, COALESCE(p_height_cm, 15));
BEGIN
  IF NOT (
    public.has_role(auth.uid(), 'admin'::app_role) OR
    public.has_role(auth.uid(), 'editor'::app_role) OR
    public.has_role(auth.uid(), 'content_manager'::app_role) OR
    public.has_role(auth.uid(), 'inventory_manager'::app_role)
  ) THEN
    RAISE EXCEPTION 'Access denied. You do not have permission to manage product bundles.'
      USING ERRCODE = '42501';
  END IF;

  IF p_name IS NULL OR trim(p_name) = '' THEN
    RAISE EXCEPTION 'Bundle name is required.' USING ERRCODE = '22023';
  END IF;
  IF p_slug IS NULL OR trim(p_slug) = '' THEN
    RAISE EXCEPTION 'Bundle slug is required.' USING ERRCODE = '22023';
  END IF;
  IF p_bundle_price IS NULL OR p_bundle_price <= 0 THEN
    RAISE EXCEPTION 'Bundle price must be greater than zero.' USING ERRCODE = '22023';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) != 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'A bundle must include at least one product item.' USING ERRCODE = '22023';
  END IF;

  IF p_bundle_id IS NOT NULL THEN
    UPDATE public.product_bundles
    SET
      name = trim(p_name),
      slug = trim(lower(p_slug)),
      description = p_description,
      image_url = p_image_url,
      bundle_price = p_bundle_price,
      original_total = COALESCE(p_original_total, 0),
      is_active = COALESCE(p_is_active, true),
      is_value_pack = COALESCE(p_is_value_pack, false),
      weight_grams = v_weight,
      length_cm = v_l,
      width_cm = v_w,
      height_cm = v_h,
      updated_at = now()
    WHERE id = p_bundle_id
    RETURNING id INTO v_id;

    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Bundle with id % does not exist.', p_bundle_id USING ERRCODE = 'P0002';
    END IF;
  ELSE
    INSERT INTO public.product_bundles (
      name, slug, description, image_url, bundle_price, original_total,
      is_active, is_value_pack, weight_grams, length_cm, width_cm, height_cm,
      created_at, updated_at
    ) VALUES (
      trim(p_name), trim(lower(p_slug)), p_description, p_image_url,
      p_bundle_price, COALESCE(p_original_total, 0), COALESCE(p_is_active, true),
      COALESCE(p_is_value_pack, false), v_weight, v_l, v_w, v_h,
      now(), now()
    )
    RETURNING id INTO v_id;
  END IF;

  DELETE FROM public.bundle_items WHERE bundle_id = v_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_prod_id := (v_item->>'product_id')::uuid;
    v_qty := GREATEST(1, COALESCE((v_item->>'quantity')::int, 1));

    IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = v_prod_id) THEN
      RAISE EXCEPTION 'Referenced product % does not exist in catalog.', v_prod_id
        USING ERRCODE = '23503';
    END IF;

    INSERT INTO public.bundle_items (bundle_id, product_id, quantity)
    VALUES (v_id, v_prod_id, v_qty);
  END LOOP;

  SELECT to_jsonb(b) INTO v_result
  FROM public.product_bundles b
  WHERE b.id = v_id;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_bundle_atomic(
  uuid, text, text, text, text, numeric, numeric, boolean, jsonb,
  boolean, integer, numeric, numeric, numeric
) TO authenticated;

-- 4. Blog featured image alt text
ALTER TABLE public.blog_posts
  ADD COLUMN IF NOT EXISTS featured_image_alt TEXT;

-- 5. Quiz atomic publish & rollback RPCs
CREATE OR REPLACE FUNCTION public.publish_quiz_version(p_version_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_target record;
BEGIN
  IF NOT (
    public.has_role(auth.uid(), 'admin'::app_role) OR
    public.has_role(auth.uid(), 'editor'::app_role) OR
    public.has_role(auth.uid(), 'content_manager'::app_role)
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to publish quiz version.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_target FROM public.quiz_versions WHERE id = p_version_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Quiz version not found.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.quiz_versions
  SET status = 'archived', updated_at = now()
  WHERE status = 'published' AND id <> p_version_id;

  UPDATE public.quiz_versions
  SET status = 'published',
      published_at = now(),
      updated_at = now()
  WHERE id = p_version_id
  RETURNING * INTO v_target;

  RETURN to_jsonb(v_target);
END;
$$;

CREATE OR REPLACE FUNCTION public.rollback_quiz_version(
  p_version_id uuid,
  p_discard_draft boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_target jsonb;
BEGIN
  v_target := public.publish_quiz_version(p_version_id);

  IF COALESCE(p_discard_draft, false) THEN
    DELETE FROM public.quiz_versions
    WHERE status = 'draft' AND id <> p_version_id;
  END IF;

  RETURN v_target;
END;
$$;

GRANT EXECUTE ON FUNCTION public.publish_quiz_version(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rollback_quiz_version(uuid, boolean) TO authenticated;

-- 6. Canonical GSTIN + Homepage Collections + Pincode Toggle + Referral Config
INSERT INTO public.site_settings (key, value)
VALUES
  ('gstin', '07AANFL1400G1ZO'),
  ('company_gstin', '07AANFL1400G1ZO')
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  updated_at = now();

INSERT INTO public.site_settings (key, value)
VALUES
  ('home_best_sellers_enabled', 'true'),
  ('home_best_sellers_eyebrow', 'Customer Favorites'),
  ('home_best_sellers_title', 'Our Best Sellers'),
  ('home_best_sellers_subtitle', ''),
  ('home_best_sellers_mode', 'auto'),
  ('home_best_sellers_product_ids', '[]'),
  ('home_best_sellers_limit', '8'),
  ('home_trending_enabled', 'true'),
  ('home_trending_title', 'Trending Now'),
  ('home_trending_subtitle', 'What our community is loving this week'),
  ('home_trending_mode', 'auto'),
  ('home_trending_product_ids', '[]'),
  ('home_trending_limit', '8'),
  ('pincode_check_enabled', 'true'),
  ('referral_reward_pct', '10'),
  ('referral_min_order_inr', '499'),
  ('referral_coupon_expiry_days', '30')
ON CONFLICT (key) DO NOTHING;

-- Expose announcement display settings, homepage collection settings, pincode toggle,
-- and referral parameters cleanly to the public storefront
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
  'announcement_display_mode', 'announcement_rotation_seconds',
  'hero_headline', 'hero_subtitle', 'hero_cta_text', 'hero_cta_link',
  'quality_statement', 'stat_plant_based', 'stat_heritage', 'stat_quality', 'stat_delivery',
  'home_best_sellers_enabled', 'home_best_sellers_eyebrow', 'home_best_sellers_title',
  'home_best_sellers_subtitle', 'home_best_sellers_mode', 'home_best_sellers_product_ids', 'home_best_sellers_limit',
  'home_trending_enabled', 'home_trending_title', 'home_trending_subtitle',
  'home_trending_mode', 'home_trending_product_ids', 'home_trending_limit',
  'pincode_check_enabled',
  'referral_reward_pct', 'referral_min_order_inr', 'referral_coupon_expiry_days'
));

-- Allow editors/content managers managing announcements to persist announcement display mode/interval safely
CREATE OR REPLACE FUNCTION public.save_announcement_display_settings(
  p_display_mode text,
  p_rotation_seconds integer,
  p_free_shipping_threshold text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mode text := CASE WHEN lower(trim(COALESCE(p_display_mode, ''))) = 'single' THEN 'single' ELSE 'rotate' END;
  v_secs int := GREATEST(3, LEAST(30, COALESCE(p_rotation_seconds, 6)));
BEGIN
  IF NOT (
    public.has_role(auth.uid(), 'admin'::app_role) OR
    public.has_role(auth.uid(), 'editor'::app_role) OR
    public.has_role(auth.uid(), 'content_manager'::app_role)
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to save announcement settings.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.site_settings (key, value)
  VALUES
    ('announcement_display_mode', v_mode),
    ('announcement_rotation_seconds', v_secs::text)
  ON CONFLICT (key) DO UPDATE SET
    value = EXCLUDED.value,
    updated_at = now();

  IF p_free_shipping_threshold IS NOT NULL AND trim(p_free_shipping_threshold) ~ '^\d+$' THEN
    INSERT INTO public.site_settings (key, value)
    VALUES ('free_shipping_threshold', trim(p_free_shipping_threshold))
    ON CONFLICT (key) DO UPDATE SET
      value = EXCLUDED.value,
      updated_at = now();
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_announcement_display_settings(text, integer, text) TO authenticated;

-- 7. Banners: enforce active schedule bounds on public SELECT
DROP POLICY IF EXISTS "Active banners are public" ON public.banners;
CREATE POLICY "Active banners are public"
  ON public.banners FOR SELECT
  TO anon, authenticated
  USING (
    (
      is_active = true
      AND (starts_at IS NULL OR starts_at <= now())
      AND (ends_at IS NULL OR ends_at >= now())
    )
    OR public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'editor'::app_role)
    OR public.has_role(auth.uid(), 'content_manager'::app_role)
  );

-- 8. Contact & Customer Care navigation deduplication: point Customer Care directly to WhatsApp
UPDATE public.navigation_items
SET
  url = 'https://wa.me/918796745590',
  is_external = true,
  open_in_new_tab = true,
  updated_at = now()
WHERE location = 'footer_support'
  AND lower(label) = 'contact customer care'
  AND url = '/contact';
