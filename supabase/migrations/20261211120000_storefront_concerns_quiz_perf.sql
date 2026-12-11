-- ==============================================================================
-- Storefront Concern Cleanup, Grounded Active Product Mapping, & Query Indexes
-- Safe & reversible:
--   - Deactivates retired health concerns (is_active = false) without deleting
--     any historical records or product_health_concerns rows.
--   - Maps currently active products cleanly to active concerns where grounded.
--   - Adds indexes to speed up admin & storefront lookups.
-- ==============================================================================

-- 1. Deactivate retired health concerns cleanly (reversible via is_active = true)
UPDATE public.health_concerns
SET is_active = false
WHERE lower(slug) IN (
  'gut-care',
  'joint-care',
  'skin-hair',
  'radiant-skin-hair',
  'metabolism',
  'mens-health',
  'womens-health'
)
OR lower(name) IN (
  'gut care',
  'joint care',
  'skin & hair',
  'radiant skin & hair',
  'metabolism',
  'men''s health',
  'mens health',
  'women''s health',
  'womens health'
);

-- 2. Grounded product_health_concerns links for active catalog products
--    Only inserts missing links for existing active products & active concerns.
WITH desired_mappings(product_slug, concern_slug) AS (
  VALUES
    -- Ashwagandha Powder Capsules (vitality, stress balance, and calm)
    ('uvediq-ashwagandha-powder-capsules', 'immunity'),
    ('uvediq-ashwagandha-powder-capsules', 'sleep-care'),
    ('uvediq-ashwagandha-powder-capsules', 'mind-focus'),
    -- Moringa Powder 200g (naturally occurring vitamins, minerals, antioxidant nutrition)
    ('uvediq-moringa-powder-200g', 'immunity'),
    ('uvediq-moringa-powder-200g', 'nutrition-support'),
    -- Wheatgrass Powder 200g (naturally occurring plant nutrients, antioxidant everyday nutrition)
    ('uvediq-wheatgrass-powder-200g', 'immunity'),
    ('uvediq-wheatgrass-powder-200g', 'nutrition-support'),
    -- Jumbo Phool Makhana 200g (plant protein, dietary fiber, calcium, low glycemic index)
    ('uvediq-jumbo-phool-makhana-200g', 'nutrition-support'),
    ('uvediq-jumbo-phool-makhana-200g', 'heart'),
    ('uvediq-jumbo-phool-makhana-200g', 'heart-care'),
    -- Powerhouse Trio Combo (Moringa + Wheatgrass + Ashwagandha)
    ('powerhouse-trio-combo', 'immunity'),
    ('powerhouse-trio-combo', 'sleep-care'),
    ('powerhouse-trio-combo', 'mind-focus'),
    ('powerhouse-trio-combo', 'nutrition-support')
)
INSERT INTO public.product_health_concerns (product_id, concern_id)
SELECT p.id, hc.id
FROM desired_mappings dm
JOIN public.products p ON p.slug = dm.product_slug AND p.is_active = true
JOIN public.health_concerns hc ON hc.slug = dm.concern_slug AND hc.is_active = true
WHERE NOT EXISTS (
  SELECT 1
  FROM public.product_health_concerns existing
  WHERE existing.product_id = p.id
    AND existing.concern_id = hc.id
);

-- 3. Performance indexes for admin & storefront queries
CREATE INDEX IF NOT EXISTS idx_orders_created_at_desc ON public.orders (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_created_at ON public.orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_user_id ON public.orders (user_id);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_order_id ON public.deliveries (order_id);
CREATE INDEX IF NOT EXISTS idx_blog_posts_published_order ON public.blog_posts (is_published, published_at DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_faqs_active_sort ON public.faqs (is_active, sort_order);
CREATE INDEX IF NOT EXISTS idx_product_bundles_active_created ON public.product_bundles (is_active, created_at DESC);
