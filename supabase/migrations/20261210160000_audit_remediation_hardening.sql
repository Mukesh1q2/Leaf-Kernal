-- ==============================================================================
-- Migration: Comprehensive Audit Remediation & Security/CMS Hardening
-- Fixes:
--  1. Products draft visibility for CMS staff + SEO columns + role restriction trigger
--  2. Cart bundles table + order_items bundle tracking for true bundle pricing
--  3. Storage SELECT/write RLS for product-images bucket across media staff roles
--  4. Role-vs-RLS alignment across blog_posts, banners, faqs, testimonials,
--     product_health_concerns, deliveries, subscriptions, admin_activity_log,
--     and atomic delete RPCs (content_manager / moderator / customer_support)
--  5. Fixes remove_user_role RPC column mismatch (entity_type / entity_id)
--  6. Fixes admin_adjust_loyalty RPC access for authenticated admins
--  7. Fixes get_admin_dashboard_metrics table name (contact_inquiries)
--  8. Expands orders status check to allow 'refunded' + guards NULL user_id triggers
--  9. Removes duplicate delivery notification trigger + prevents duplicate review bonus
-- 10. Tightens record_coupon_redemption to service_role only
-- 11. Adds atomic claim_order_email_dispatch lock & lifecycle email types
-- 12. Adds get_fulfillment_orders_for_staff RPC for inventory_manager least privilege
-- ==============================================================================

SET lock_timeout = '5s';

-- ------------------------------------------------------------------------------
-- 1. Products: Draft visibility for CMS staff + SEO columns
-- ------------------------------------------------------------------------------
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS seo_title TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS seo_description TEXT;

DROP POLICY IF EXISTS "Staff can view all products" ON public.products;
CREATE POLICY "Staff can view all products"
ON public.products FOR SELECT
TO authenticated
USING (
  is_active = true
  OR public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'editor'::app_role)
  OR public.has_role(auth.uid(), 'content_manager'::app_role)
  OR public.has_role(auth.uid(), 'inventory_manager'::app_role)
);

CREATE OR REPLACE FUNCTION public.enforce_editor_product_restrictions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.has_role(auth.uid(), 'admin'::app_role) OR public.is_master_admin(auth.uid()) THEN
    RETURN NEW;
  END IF;

  -- Inventory Manager: only stock_quantity may change
  IF public.has_role(auth.uid(), 'inventory_manager'::app_role) AND
     NOT (public.has_role(auth.uid(), 'editor'::app_role) OR public.has_role(auth.uid(), 'content_manager'::app_role)) THEN
    IF NEW.name IS DISTINCT FROM OLD.name OR
       NEW.slug IS DISTINCT FROM OLD.slug OR
       NEW.price IS DISTINCT FROM OLD.price OR
       NEW.original_price IS DISTINCT FROM OLD.original_price OR
       NEW.description IS DISTINCT FROM OLD.description OR
       NEW.short_description IS DISTINCT FROM OLD.short_description OR
       NEW.image_url IS DISTINCT FROM OLD.image_url OR
       NEW.gallery_urls IS DISTINCT FROM OLD.gallery_urls OR
       NEW.ingredients IS DISTINCT FROM OLD.ingredients OR
       NEW.how_to_use IS DISTINCT FROM OLD.how_to_use OR
       NEW.benefits IS DISTINCT FROM OLD.benefits OR
       NEW.badge IS DISTINCT FROM OLD.badge OR
       NEW.seo_title IS DISTINCT FROM OLD.seo_title OR
       NEW.seo_description IS DISTINCT FROM OLD.seo_description OR
       NEW.category_id IS DISTINCT FROM OLD.category_id OR
       NEW.rating IS DISTINCT FROM OLD.rating OR
       NEW.review_count IS DISTINCT FROM OLD.review_count OR
       NEW.is_active IS DISTINCT FROM OLD.is_active OR
       NEW.is_featured IS DISTINCT FROM OLD.is_featured THEN
      RAISE EXCEPTION 'Inventory managers may only modify stock quantities.';
    END IF;
  END IF;

  -- Editor / Content Manager: content & SEO fields only (no pricing, stock, ratings, activation)
  IF (public.has_role(auth.uid(), 'editor'::app_role) OR public.has_role(auth.uid(), 'content_manager'::app_role)) AND
     NOT public.has_role(auth.uid(), 'inventory_manager'::app_role) THEN
    IF NEW.price IS DISTINCT FROM OLD.price THEN
      RAISE EXCEPTION 'Content editors are not permitted to change product price.';
    END IF;
    IF NEW.original_price IS DISTINCT FROM OLD.original_price THEN
      RAISE EXCEPTION 'Content editors are not permitted to change product original_price.';
    END IF;
    IF NEW.stock_quantity IS DISTINCT FROM OLD.stock_quantity THEN
      RAISE EXCEPTION 'Content editors are not permitted to change product inventory. Use the inventory management workflow.';
    END IF;
    IF NEW.rating IS DISTINCT FROM OLD.rating OR NEW.review_count IS DISTINCT FROM OLD.review_count THEN
      RAISE EXCEPTION 'Product ratings are managed automatically by the customer review engine.';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active OR NEW.is_featured IS DISTINCT FROM OLD.is_featured THEN
      RAISE EXCEPTION 'Content editors are not permitted to alter product store activation status.';
    END IF;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Product ID cannot be changed.';
  END IF;
  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Created timestamp cannot be modified.';
  END IF;

  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 2. Cart Bundles & Order Items Bundle Attribution
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cart_bundles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bundle_id UUID NOT NULL REFERENCES public.product_bundles(id) ON DELETE CASCADE,
  quantity INT NOT NULL DEFAULT 1 CHECK (quantity > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id, bundle_id)
);

ALTER TABLE public.cart_bundles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own cart bundles" ON public.cart_bundles;
CREATE POLICY "Users manage own cart bundles"
ON public.cart_bundles FOR ALL
TO authenticated
USING (auth.uid() = user_id)
WITH CHECK (auth.uid() = user_id);

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS bundle_id UUID REFERENCES public.product_bundles(id) ON DELETE SET NULL;
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS bundle_name TEXT;

-- ------------------------------------------------------------------------------
-- 3. Storage RLS for 'product-images' bucket (Media Library & ImageUpload)
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Product images are publicly accessible" ON storage.objects;
DROP POLICY IF EXISTS "Public can view product images" ON storage.objects;
CREATE POLICY "Public can view product images"
ON storage.objects FOR SELECT
TO public
USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS "Admins can upload product images" ON storage.objects;
DROP POLICY IF EXISTS "Staff can upload product images" ON storage.objects;
CREATE POLICY "Staff can upload product images"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'product-images'
  AND (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'editor'::app_role)
    OR public.has_role(auth.uid(), 'content_manager'::app_role)
    OR public.has_role(auth.uid(), 'moderator'::app_role)
    OR public.has_role(auth.uid(), 'inventory_manager'::app_role)
  )
);

DROP POLICY IF EXISTS "Admins can update product images" ON storage.objects;
DROP POLICY IF EXISTS "Staff can update product images" ON storage.objects;
CREATE POLICY "Staff can update product images"
ON storage.objects FOR UPDATE
TO authenticated
USING (
  bucket_id = 'product-images'
  AND (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'editor'::app_role)
    OR public.has_role(auth.uid(), 'content_manager'::app_role)
    OR public.has_role(auth.uid(), 'moderator'::app_role)
  )
);

DROP POLICY IF EXISTS "Admins can delete product images" ON storage.objects;
DROP POLICY IF EXISTS "Staff can delete product images" ON storage.objects;
CREATE POLICY "Staff can delete product images"
ON storage.objects FOR DELETE
TO authenticated
USING (
  bucket_id = 'product-images'
  AND (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'editor'::app_role)
    OR public.has_role(auth.uid(), 'content_manager'::app_role)
  )
);

-- ------------------------------------------------------------------------------
-- 4. Role vs RLS Alignment & Atomic RPCs
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Admins and editors manage blog posts" ON public.blog_posts;
DROP POLICY IF EXISTS "Staff manage blog posts" ON public.blog_posts;
CREATE POLICY "Staff manage blog posts"
ON public.blog_posts FOR ALL
TO authenticated
USING (
  public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'editor'::app_role)
  OR public.has_role(auth.uid(), 'content_manager'::app_role)
)
WITH CHECK (
  public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'editor'::app_role)
  OR public.has_role(auth.uid(), 'content_manager'::app_role)
);

DROP POLICY IF EXISTS "Admins and editors manage banners" ON public.banners;
DROP POLICY IF EXISTS "Staff manage banners" ON public.banners;
CREATE POLICY "Staff manage banners"
ON public.banners FOR ALL
TO authenticated
USING (
  public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'editor'::app_role)
  OR public.has_role(auth.uid(), 'content_manager'::app_role)
)
WITH CHECK (
  public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'editor'::app_role)
  OR public.has_role(auth.uid(), 'content_manager'::app_role)
);

DROP POLICY IF EXISTS "Admins and editors manage faqs" ON public.faqs;
DROP POLICY IF EXISTS "Staff manage faqs" ON public.faqs;
CREATE POLICY "Staff manage faqs"
ON public.faqs FOR ALL
TO authenticated
USING (
  public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'editor'::app_role)
  OR public.has_role(auth.uid(), 'content_manager'::app_role)
)
WITH CHECK (
  public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'editor'::app_role)
  OR public.has_role(auth.uid(), 'content_manager'::app_role)
);

DROP POLICY IF EXISTS "Admins and editors manage testimonials" ON public.testimonials;
DROP POLICY IF EXISTS "Staff manage testimonials" ON public.testimonials;
CREATE POLICY "Staff manage testimonials"
ON public.testimonials FOR ALL
TO authenticated
USING (
  public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'editor'::app_role)
  OR public.has_role(auth.uid(), 'content_manager'::app_role)
  OR public.has_role(auth.uid(), 'moderator'::app_role)
)
WITH CHECK (
  public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'editor'::app_role)
  OR public.has_role(auth.uid(), 'content_manager'::app_role)
  OR public.has_role(auth.uid(), 'moderator'::app_role)
);

DROP POLICY IF EXISTS "Admins can manage product concerns" ON public.product_health_concerns;
DROP POLICY IF EXISTS "Staff manage product concerns" ON public.product_health_concerns;
CREATE POLICY "Staff manage product concerns"
ON public.product_health_concerns FOR ALL
TO authenticated
USING (
  public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'editor'::app_role)
  OR public.has_role(auth.uid(), 'content_manager'::app_role)
)
WITH CHECK (
  public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'editor'::app_role)
  OR public.has_role(auth.uid(), 'content_manager'::app_role)
);

DROP POLICY IF EXISTS "Staff can insert deliveries" ON public.deliveries;
CREATE POLICY "Staff can insert deliveries"
ON public.deliveries FOR INSERT
TO authenticated
WITH CHECK (
  public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'inventory_manager'::app_role)
  OR public.has_role(auth.uid(), 'customer_support'::app_role)
);

DROP POLICY IF EXISTS "Staff can view subscriptions" ON public.subscriptions;
CREATE POLICY "Staff can view subscriptions"
ON public.subscriptions FOR SELECT
TO authenticated
USING (
  auth.uid() = user_id
  OR public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'customer_support'::app_role)
);

DROP POLICY IF EXISTS "Staff can update subscriptions" ON public.subscriptions;
CREATE POLICY "Staff can update subscriptions"
ON public.subscriptions FOR UPDATE
TO authenticated
USING (
  auth.uid() = user_id
  OR public.has_role(auth.uid(), 'admin'::app_role)
  OR public.has_role(auth.uid(), 'customer_support'::app_role)
);

DROP POLICY IF EXISTS "Admins can view activity log" ON public.admin_activity_log;
DROP POLICY IF EXISTS "Staff can view activity log" ON public.admin_activity_log;
CREATE POLICY "Staff can view activity log"
ON public.admin_activity_log FOR SELECT
TO authenticated
USING (public.has_cms_access(auth.uid()));

DROP POLICY IF EXISTS "Admins can insert activity log" ON public.admin_activity_log;
DROP POLICY IF EXISTS "Staff can insert activity log" ON public.admin_activity_log;
CREATE POLICY "Staff can insert activity log"
ON public.admin_activity_log FOR INSERT
TO authenticated
WITH CHECK (
  public.has_cms_access(auth.uid())
  AND admin_id = auth.uid()
);

-- Allow public settings read for announcement_bars & invoice identity keys
DROP POLICY IF EXISTS "Public non-sensitive settings are readable" ON public.site_settings;
CREATE POLICY "Public non-sensitive settings are readable"
ON public.site_settings FOR SELECT
TO anon, authenticated
USING (key IN (
  'store_name', 'store_tagline', 'free_shipping_threshold', 'cod_enabled', 'cod_fee',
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

-- Atomic delete RPCs: include content_manager
CREATE OR REPLACE FUNCTION public.delete_bundle_atomic(p_bundle_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT (
    public.has_role(auth.uid(), 'admin'::app_role) OR
    public.has_role(auth.uid(), 'editor'::app_role) OR
    public.has_role(auth.uid(), 'content_manager'::app_role) OR
    public.has_role(auth.uid(), 'inventory_manager'::app_role)
  ) THEN
    RAISE EXCEPTION 'Access denied. You do not have permission to delete product bundles.'
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.bundle_items WHERE bundle_id = p_bundle_id;
  DELETE FROM public.product_bundles WHERE id = p_bundle_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_category_atomic(p_category_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_subcat_count int := 0;
  v_prod_count int := 0;
BEGIN
  IF NOT (
    public.has_role(auth.uid(), 'admin'::app_role) OR
    public.has_role(auth.uid(), 'editor'::app_role) OR
    public.has_role(auth.uid(), 'content_manager'::app_role)
  ) THEN
    RAISE EXCEPTION 'Access denied. You do not have permission to delete categories.'
      USING ERRCODE = '42501';
  END IF;

  SELECT count(*) INTO v_subcat_count FROM public.categories WHERE parent_id = p_category_id;
  IF v_subcat_count > 0 THEN
    RAISE EXCEPTION 'Cannot delete category: % child subcategory(ies) exist. Reassign or delete them first.', v_subcat_count
      USING ERRCODE = '23503';
  END IF;

  SELECT count(*) INTO v_prod_count FROM public.products WHERE category_id = p_category_id;
  UPDATE public.products SET category_id = NULL WHERE category_id = p_category_id;
  DELETE FROM public.categories WHERE id = p_category_id;

  RETURN jsonb_build_object('success', true, 'unassigned_products_count', v_prod_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_health_concern_atomic(p_concern_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_linked_count int := 0;
BEGIN
  IF NOT (
    public.has_role(auth.uid(), 'admin'::app_role) OR
    public.has_role(auth.uid(), 'editor'::app_role) OR
    public.has_role(auth.uid(), 'content_manager'::app_role)
  ) THEN
    RAISE EXCEPTION 'Access denied. You do not have permission to delete health concerns.'
      USING ERRCODE = '42501';
  END IF;

  SELECT count(*) INTO v_linked_count FROM public.product_health_concerns WHERE concern_id = p_concern_id;
  DELETE FROM public.product_health_concerns WHERE concern_id = p_concern_id;
  DELETE FROM public.health_concerns WHERE id = p_concern_id;

  RETURN jsonb_build_object('success', true, 'unlinked_products_count', v_linked_count);
END;
$$;

-- ------------------------------------------------------------------------------
-- 5. Fix remove_user_role RPC (entity_type / entity_id)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.remove_user_role(
  p_user_id uuid,
  p_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_target_master boolean;
  v_caller_is_admin boolean;
  v_caller_is_master boolean;
  v_deleted_count int;
BEGIN
  v_caller_is_master := public.is_master_admin(auth.uid());
  v_caller_is_admin := public.has_role(auth.uid(), 'admin'::app_role);

  IF NOT (v_caller_is_admin OR v_caller_is_master) THEN
    RAISE EXCEPTION 'Access denied: Admin privileges required to revoke roles.';
  END IF;

  SELECT is_master INTO v_is_target_master
  FROM public.user_roles
  WHERE user_id = p_user_id AND role::text = p_role;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Role assignment not found');
  END IF;

  IF v_is_target_master THEN
    RAISE EXCEPTION 'Cannot revoke protected Master Administrator role.';
  END IF;

  IF p_role = 'admin' AND NOT v_caller_is_master THEN
    RAISE EXCEPTION 'Access denied: Only Master Administrator can revoke Admin roles.';
  END IF;

  DELETE FROM public.user_roles
  WHERE user_id = p_user_id AND role::text = p_role;

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

  INSERT INTO public.admin_activity_log (
    admin_id,
    action,
    entity_type,
    entity_id,
    details
  ) VALUES (
    auth.uid(),
    'delete',
    'user_role',
    p_user_id::text,
    jsonb_build_object(
      'revoked_role', p_role,
      'revoked_by', auth.uid(),
      'timestamp', now()
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'deleted_count', v_deleted_count,
    'user_id', p_user_id,
    'role', p_role
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- 6. Fix admin_adjust_loyalty RPC for Authenticated Admins
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_adjust_loyalty(
  p_user_id uuid,
  p_points integer,
  p_reason text DEFAULT 'Manual'::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_service boolean := COALESCE(current_setting('request.jwt.claim.role', true), '') = 'service_role';
BEGIN
  IF NOT v_is_service AND NOT (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.is_master_admin(auth.uid())
  ) THEN
    RAISE EXCEPTION 'Access denied: Admin role required to adjust loyalty points.'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID is required.';
  END IF;

  IF p_points IS NULL OR p_points = 0 THEN
    RAISE EXCEPTION 'Adjustment points must be a non-zero integer.';
  END IF;

  INSERT INTO public.loyalty_points (user_id, points, type, description)
  VALUES (
    p_user_id,
    p_points,
    'adjust',
    COALESCE(NULLIF(trim(p_reason), ''), 'Manual admin adjustment')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_adjust_loyalty(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_adjust_loyalty(uuid, integer, text) TO authenticated, service_role;

-- ------------------------------------------------------------------------------
-- 7. Fix get_admin_dashboard_metrics (contact_inquiries) & Add Fulfillment RPC
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_dashboard_metrics(
  p_start_date timestamptz DEFAULT NULL,
  p_end_date timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_staff boolean;
  v_gross_sales numeric := 0;
  v_refunds numeric := 0;
  v_net_sales numeric := 0;
  v_paid_orders_count bigint := 0;
  v_pending_orders_count bigint := 0;
  v_cancelled_orders_count bigint := 0;
  v_returned_orders_count bigint := 0;
  v_total_orders_count bigint := 0;
  v_period_ordering_customers bigint := 0;
  v_total_registered_customers bigint := 0;
  v_total_products bigint := 0;
  v_low_stock_count bigint := 0;
  v_out_of_stock_count bigint := 0;
  v_pending_reviews_count bigint := 0;
  v_unread_inquiries_count bigint := 0;
  v_overdue_fulfillment_count bigint := 0;
  v_active_coupons_count bigint := 0;
  v_daily_revenue jsonb := '[]'::jsonb;
  v_top_products jsonb := '[]'::jsonb;
  v_orders_by_status jsonb := '[]'::jsonb;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = auth.uid()
      AND ur.role IN ('admin', 'editor', 'content_manager', 'inventory_manager', 'customer_support', 'moderator')
  ) INTO v_is_staff;

  IF NOT v_is_staff THEN
    RAISE EXCEPTION 'Access denied: staff authorization required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT
    COALESCE(SUM(CASE WHEN o.status IN ('confirmed', 'shipped', 'delivered') AND o.stripe_session_id IS NOT NULL THEN o.total ELSE 0 END), 0),
    COUNT(CASE WHEN o.status IN ('confirmed', 'shipped', 'delivered') AND o.stripe_session_id IS NOT NULL THEN 1 END),
    COUNT(CASE WHEN o.status = 'pending' THEN 1 END),
    COUNT(CASE WHEN o.status IN ('cancelled', 'refunded') THEN 1 END),
    COUNT(*),
    COUNT(DISTINCT CASE WHEN o.status IN ('confirmed', 'shipped', 'delivered') AND o.stripe_session_id IS NOT NULL THEN o.user_id END)
  INTO
    v_gross_sales,
    v_paid_orders_count,
    v_pending_orders_count,
    v_cancelled_orders_count,
    v_total_orders_count,
    v_period_ordering_customers
  FROM public.orders o
  WHERE (p_start_date IS NULL OR o.created_at >= p_start_date)
    AND (p_end_date IS NULL OR o.created_at <= p_end_date);

  SELECT
    COALESCE(SUM(o.total), 0),
    COUNT(*)
  INTO
    v_refunds,
    v_returned_orders_count
  FROM public.orders o
  LEFT JOIN public.deliveries d ON d.order_id = o.id
  WHERE (d.status = 'returned' OR o.status = 'refunded')
    AND (p_start_date IS NULL OR o.created_at >= p_start_date)
    AND (p_end_date IS NULL OR o.created_at <= p_end_date);

  v_net_sales := GREATEST(0, v_gross_sales - v_refunds);

  SELECT COUNT(*)
  INTO v_overdue_fulfillment_count
  FROM public.orders o
  WHERE o.status = 'confirmed'
    AND o.stripe_session_id IS NOT NULL
    AND o.created_at < (now() - interval '24 hours');

  SELECT
    COUNT(*),
    COUNT(CASE WHEN stock_quantity > 0 AND stock_quantity < 10 THEN 1 END),
    COUNT(CASE WHEN stock_quantity <= 0 THEN 1 END)
  INTO
    v_total_products,
    v_low_stock_count,
    v_out_of_stock_count
  FROM public.products
  WHERE is_active = true;

  SELECT COUNT(*) INTO v_total_registered_customers FROM public.profiles;
  SELECT COUNT(*) INTO v_pending_reviews_count FROM public.reviews WHERE is_approved = false;

  SELECT COUNT(*) INTO v_unread_inquiries_count
  FROM public.contact_inquiries
  WHERE status IN ('new', 'in_progress', 'pending', 'unread');

  SELECT COUNT(*) INTO v_active_coupons_count FROM public.coupons WHERE is_active = true;

  SELECT jsonb_agg(jsonb_build_object('name', status, 'value', cnt))
  INTO v_orders_by_status
  FROM (
    SELECT status, COUNT(*) AS cnt
    FROM public.orders
    WHERE (p_start_date IS NULL OR created_at >= p_start_date)
      AND (p_end_date IS NULL OR created_at <= p_end_date)
    GROUP BY status
  ) s;

  SELECT jsonb_agg(jsonb_build_object(
    'date', day_date,
    'day', to_char(day_date, 'DD Mon'),
    'gross_sales', sales,
    'orders_count', orders_num
  ))
  INTO v_daily_revenue
  FROM (
    SELECT
      date_trunc('day', created_at AT TIME ZONE 'Asia/Kolkata') AS day_date,
      COALESCE(SUM(CASE WHEN status IN ('confirmed', 'shipped', 'delivered') AND stripe_session_id IS NOT NULL THEN total ELSE 0 END), 0) AS sales,
      COUNT(CASE WHEN status IN ('confirmed', 'shipped', 'delivered') AND stripe_session_id IS NOT NULL THEN 1 END) AS orders_num
    FROM public.orders
    WHERE (p_start_date IS NULL OR created_at >= p_start_date)
      AND (p_end_date IS NULL OR created_at <= p_end_date)
    GROUP BY 1
    ORDER BY 1 ASC
    LIMIT 90
  ) d;

  SELECT jsonb_agg(jsonb_build_object(
    'product_id', product_id,
    'product_name', product_name,
    'units_sold', units_sold,
    'revenue', revenue
  ))
  INTO v_top_products
  FROM (
    SELECT
      oi.product_id,
      oi.product_name,
      SUM(oi.quantity) AS units_sold,
      SUM(oi.price * oi.quantity) AS revenue
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    WHERE o.status IN ('confirmed', 'shipped', 'delivered')
      AND o.stripe_session_id IS NOT NULL
      AND (p_start_date IS NULL OR o.created_at >= p_start_date)
      AND (p_end_date IS NULL OR o.created_at <= p_end_date)
    GROUP BY oi.product_id, oi.product_name
    ORDER BY units_sold DESC
    LIMIT 5
  ) tp;

  RETURN jsonb_build_object(
    'gross_sales', v_gross_sales,
    'net_sales', v_net_sales,
    'refunds', v_refunds,
    'paid_orders_count', v_paid_orders_count,
    'pending_orders_count', v_pending_orders_count,
    'cancelled_orders_count', v_cancelled_orders_count,
    'returned_orders_count', v_returned_orders_count,
    'total_orders_count', v_total_orders_count,
    'period_ordering_customers_count', v_period_ordering_customers,
    'total_registered_customers_count', v_total_registered_customers,
    'total_products_count', v_total_products,
    'low_stock_products_count', v_low_stock_count,
    'out_of_stock_products_count', v_out_of_stock_count,
    'pending_reviews_count', v_pending_reviews_count,
    'unread_inquiries_count', v_unread_inquiries_count,
    'overdue_fulfillment_count', v_overdue_fulfillment_count,
    'active_coupons_count', v_active_coupons_count,
    'daily_revenue', COALESCE(v_daily_revenue, '[]'::jsonb),
    'top_products', COALESCE(v_top_products, '[]'::jsonb),
    'orders_by_status', COALESCE(v_orders_by_status, '[]'::jsonb)
  );
END;
$$;

-- Least-privilege fulfillment queue RPC for inventory_manager / customer_support / admin
CREATE OR REPLACE FUNCTION public.get_fulfillment_orders_for_staff(p_limit integer DEFAULT 200)
RETURNS TABLE (
  id uuid,
  status text,
  total numeric,
  created_at timestamptz,
  recipient_name text,
  shipping_city text,
  shipping_state text,
  shipping_pincode text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'customer_support'::app_role)
    OR public.has_role(auth.uid(), 'inventory_manager'::app_role)
  ) THEN
    RAISE EXCEPTION 'Access denied: fulfillment permissions required.'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    o.id,
    o.status,
    o.total,
    o.created_at,
    COALESCE(o.address_snapshot->>'name', o.address_snapshot->>'full_name', 'Customer') AS recipient_name,
    COALESCE(o.address_snapshot->>'city', '') AS shipping_city,
    COALESCE(o.address_snapshot->>'state', '') AS shipping_state,
    COALESCE(o.address_snapshot->>'pincode', '') AS shipping_pincode
  FROM public.orders o
  ORDER BY o.created_at DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 200), 500));
END;
$$;

REVOKE ALL ON FUNCTION public.get_fulfillment_orders_for_staff(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_fulfillment_orders_for_staff(integer) TO authenticated;

-- ------------------------------------------------------------------------------
-- 8. Orders Status Constraint ('refunded'), Triggers & Review Loyalty Dedupe
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_con text;
BEGIN
  FOR v_con IN (
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.orders'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  ) LOOP
    EXECUTE 'ALTER TABLE public.orders DROP CONSTRAINT ' || quote_ident(v_con);
  END LOOP;
END $$;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_status_check
  CHECK (status IN ('pending', 'confirmed', 'shipped', 'delivered', 'cancelled', 'refunded'));

CREATE OR REPLACE FUNCTION public.validate_order_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status IN ('shipped', 'delivered') THEN
    RAISE EXCEPTION 'Cannot cancel an order that is already %.', OLD.status
      USING ERRCODE = '22000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.notify_order_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND NEW.user_id IS NOT NULL THEN
    -- Skip generic notification when status transitions to confirmed (verify/webhook send richer alerts)
    IF NEW.status <> 'confirmed' THEN
      INSERT INTO public.notifications (user_id, type, title, message, link, metadata)
      VALUES (
        NEW.user_id,
        'order_status',
        'Order ' || NEW.status,
        'Your order #' || substr(NEW.id::text, 1, 8) || ' is now ' || NEW.status,
        '/track/' || NEW.id,
        jsonb_build_object('order_id', NEW.id, 'status', NEW.status)
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_order_loyalty()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_per_rupees int;
  v_points int;
  v_mult numeric;
  v_already_awarded int;
BEGIN
  IF TG_OP <> 'UPDATE' OR NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'delivered' AND OLD.status <> 'delivered' THEN
    SELECT count(*) INTO v_already_awarded FROM public.loyalty_points
      WHERE order_id = NEW.id AND type = 'earn';
    IF v_already_awarded = 0 THEN
      SELECT (value)::int INTO v_per_rupees FROM public.site_settings WHERE key = 'loyalty_earn_per_rupees';
      SELECT multiplier INTO v_mult FROM public.get_user_tier(NEW.user_id);
      v_points := floor((COALESCE(NEW.subtotal, 0) / GREATEST(COALESCE(v_per_rupees, 10), 1)) * COALESCE(v_mult, 1));
      IF v_points > 0 THEN
        INSERT INTO public.loyalty_points (user_id, points, type, order_id, description)
        VALUES (NEW.user_id, v_points, 'earn', NEW.id, 'Earned on order #' || substr(NEW.id::text, 1, 8));
      END IF;
    END IF;
  END IF;

  IF NEW.status IN ('cancelled', 'refunded') AND OLD.status NOT IN ('cancelled', 'refunded') THEN
    SELECT COALESCE(SUM(points), 0) INTO v_points FROM public.loyalty_points
      WHERE order_id = NEW.id AND type = 'earn';
    IF v_points > 0 THEN
      INSERT INTO public.loyalty_points (user_id, points, type, order_id, description)
      VALUES (NEW.user_id, -v_points, 'redeem', NEW.id, 'Reversed: order ' || NEW.status);
    END IF;
    IF COALESCE(NEW.loyalty_points_redeemed, 0) > 0 THEN
      INSERT INTO public.loyalty_points (user_id, points, type, order_id, description)
      VALUES (NEW.user_id, NEW.loyalty_points_redeemed, 'earn', NEW.id, 'Refund: redeemed points returned');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Prevent duplicate review loyalty bonus upon reject + re-approve
ALTER TABLE public.loyalty_points
  ADD COLUMN IF NOT EXISTS review_id UUID REFERENCES public.reviews(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_loyalty_points_review_bonus
  ON public.loyalty_points(review_id)
  WHERE review_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.award_review_bonus()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bonus int;
BEGIN
  IF NEW.user_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF (TG_OP = 'INSERT' AND NEW.is_approved = true)
     OR (TG_OP = 'UPDATE' AND NEW.is_approved = true AND COALESCE(OLD.is_approved, false) = false) THEN
    SELECT (value)::int INTO v_bonus FROM public.site_settings WHERE key = 'loyalty_review_bonus';
    IF COALESCE(v_bonus, 0) > 0 THEN
      INSERT INTO public.loyalty_points (user_id, points, type, description, review_id)
      VALUES (NEW.user_id, v_bonus, 'earn', 'Thanks for your review ⭐', NEW.id)
      ON CONFLICT (review_id) WHERE review_id IS NOT NULL DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Remove duplicate legacy delivery notification trigger; unify in trg_delivery_update
DROP TRIGGER IF EXISTS trg_notify_delivery_update ON public.deliveries;

CREATE OR REPLACE FUNCTION public.handle_delivery_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_title text;
  v_msg text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.carrier IS NOT DISTINCT FROM OLD.carrier
     AND NEW.tracking_id IS NOT DISTINCT FROM OLD.tracking_id THEN
    RETURN NEW;
  END IF;

  SELECT user_id INTO v_user_id FROM public.orders WHERE id = NEW.order_id;
  IF v_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Skip initial 'placed' notification row on automatic order creation insert
  IF TG_OP = 'INSERT' AND NEW.status = 'placed' THEN
    RETURN NEW;
  END IF;

  v_title := CASE NEW.status
    WHEN 'packed' THEN '📦 Order Packed'
    WHEN 'shipped' THEN '🚚 Order Shipped'
    WHEN 'out_for_delivery' THEN '🛵 Out for Delivery'
    WHEN 'delivered' THEN '✅ Order Delivered'
    WHEN 'delayed' THEN '⏳ Shipment Delayed'
    WHEN 'returned' THEN '↩️ Order Returned'
    ELSE '📋 Delivery Status Update'
  END;

  v_msg := CASE NEW.status
    WHEN 'packed' THEN 'Your order #' || substr(NEW.order_id::text, 1, 8) || ' is packed and awaiting courier dispatch.'
    WHEN 'shipped' THEN 'Your order #' || substr(NEW.order_id::text, 1, 8) || ' is in transit via ' || COALESCE(NEW.carrier, 'courier') || CASE WHEN NEW.tracking_id IS NOT NULL THEN ' (Tracking: ' || NEW.tracking_id || ')' ELSE '' END || '.'
    WHEN 'out_for_delivery' THEN 'Your order #' || substr(NEW.order_id::text, 1, 8) || ' is out for delivery today!'
    WHEN 'delivered' THEN 'Your order #' || substr(NEW.order_id::text, 1, 8) || ' has been delivered. Thank you for choosing Leaf & Kernel!'
    WHEN 'delayed' THEN 'Your order #' || substr(NEW.order_id::text, 1, 8) || ' delivery is experiencing a temporary courier delay.'
    WHEN 'returned' THEN 'Your order #' || substr(NEW.order_id::text, 1, 8) || ' has been marked as returned.'
    ELSE 'Status updated to ' || replace(NEW.status, '_', ' ') || '.'
  END;

  INSERT INTO public.notifications (user_id, type, title, message, link, metadata)
  VALUES (
    v_user_id,
    'delivery',
    v_title,
    v_msg,
    '/track/' || NEW.order_id,
    jsonb_build_object(
      'order_id', NEW.order_id,
      'status', NEW.status,
      'carrier', NEW.carrier,
      'tracking_id', NEW.tracking_id,
      'estimated_delivery', NEW.estimated_delivery
    )
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_delivery_update ON public.deliveries;
CREATE TRIGGER trg_delivery_update
AFTER INSERT OR UPDATE OF status, tracking_id, carrier, estimated_delivery ON public.deliveries
FOR EACH ROW EXECUTE FUNCTION public.handle_delivery_update();

-- Restrict record_coupon_redemption to backend service_role
REVOKE ALL ON FUNCTION public.record_coupon_redemption(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_coupon_redemption(uuid, uuid) TO service_role;

-- Update track_order_public to support normalized address_snapshot keys
CREATE OR REPLACE FUNCTION public.track_order_public(
  p_order_id UUID,
  p_email TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_norm_email TEXT;
  v_order RECORD;
  v_delivery RECORD;
  v_items_count INTEGER;
  v_result JSONB;
BEGIN
  IF p_order_id IS NULL OR p_email IS NULL OR trim(p_email) = '' THEN
    RETURN NULL;
  END IF;

  v_norm_email := lower(trim(p_email));

  SELECT o.id, o.status, o.total, o.created_at, o.address_snapshot
  INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND (
      lower(trim(COALESCE(o.address_snapshot->>'email', ''))) = v_norm_email
      OR lower(trim(COALESCE((SELECT u.email FROM auth.users u WHERE u.id = o.user_id), ''))) = v_norm_email
    );

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT d.carrier, d.tracking_id, d.status AS delivery_status, d.estimated_delivery, d.timeline, d.notes
  INTO v_delivery
  FROM public.deliveries d
  WHERE d.order_id = p_order_id;

  SELECT COALESCE(SUM(quantity), 0) INTO v_items_count
  FROM public.order_items
  WHERE order_id = p_order_id;

  v_result := jsonb_build_object(
    'order_id', v_order.id,
    'status', v_order.status,
    'created_at', v_order.created_at,
    'total', v_order.total,
    'items_count', v_items_count,
    'recipient_name', COALESCE(v_order.address_snapshot->>'name', v_order.address_snapshot->>'full_name', 'Customer'),
    'shipping_city', COALESCE(v_order.address_snapshot->>'city', ''),
    'shipping_state', COALESCE(v_order.address_snapshot->>'state', ''),
    'carrier', v_delivery.carrier,
    'tracking_id', v_delivery.tracking_id,
    'delivery_status', COALESCE(v_delivery.delivery_status, 'placed'),
    'estimated_delivery', v_delivery.estimated_delivery,
    'timeline', COALESCE(v_delivery.timeline, '[]'::jsonb),
    'notes', v_delivery.notes
  );

  RETURN v_result;
END;
$$;

-- ------------------------------------------------------------------------------
-- 9. Atomic Email Idempotency Lock & Lifecycle Notification Types
-- ------------------------------------------------------------------------------
DO $$
DECLARE
  v_con text;
BEGIN
  FOR v_con IN (
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.order_email_dispatches'::regclass
      AND contype = 'c'
  ) LOOP
    EXECUTE 'ALTER TABLE public.order_email_dispatches DROP CONSTRAINT ' || quote_ident(v_con);
  END LOOP;
END $$;

ALTER TABLE public.order_email_dispatches
  ADD CONSTRAINT order_email_dispatches_type_check
  CHECK (notification_type IN (
    'customer_confirmation',
    'admin_notification',
    'customer_shipping_update',
    'customer_delivery_update',
    'customer_cancellation',
    'customer_refund'
  ));

ALTER TABLE public.order_email_dispatches
  ADD CONSTRAINT order_email_dispatches_status_check
  CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'skipped'));

CREATE OR REPLACE FUNCTION public.claim_order_email_dispatch(
  p_order_id uuid,
  p_notification_type text,
  p_recipient_email text,
  p_provider text DEFAULT 'gmail_api'
)
RETURNS TABLE (
  outcome text,
  message_id text,
  sent_at timestamptz,
  attempts int
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing public.order_email_dispatches%ROWTYPE;
  v_next_attempts int;
BEGIN
  INSERT INTO public.order_email_dispatches (
    order_id,
    notification_type,
    recipient_email,
    status,
    provider,
    attempts,
    updated_at
  ) VALUES (
    p_order_id,
    p_notification_type,
    p_recipient_email,
    'processing',
    COALESCE(p_provider, 'gmail_api'),
    1,
    now()
  )
  ON CONFLICT (order_id, notification_type) DO NOTHING;

  IF FOUND THEN
    RETURN QUERY SELECT 'claimed'::text, NULL::text, NULL::timestamptz, 1;
    RETURN;
  END IF;

  SELECT * INTO v_existing
  FROM public.order_email_dispatches
  WHERE order_id = p_order_id AND notification_type = p_notification_type
  FOR UPDATE;

  IF v_existing.status = 'sent' THEN
    RETURN QUERY SELECT 'already_sent'::text, v_existing.message_id, v_existing.sent_at, v_existing.attempts;
    RETURN;
  END IF;

  -- Another worker actively sending within last 2 minutes
  IF v_existing.status = 'processing' AND v_existing.updated_at > (now() - interval '2 minutes') THEN
    RETURN QUERY SELECT 'in_flight'::text, v_existing.message_id, v_existing.sent_at, v_existing.attempts;
    RETURN;
  END IF;

  v_next_attempts := COALESCE(v_existing.attempts, 0) + 1;
  UPDATE public.order_email_dispatches
  SET status = 'processing',
      recipient_email = p_recipient_email,
      provider = COALESCE(p_provider, provider),
      attempts = v_next_attempts,
      error_message = NULL,
      updated_at = now()
  WHERE id = v_existing.id;

  RETURN QUERY SELECT 'claimed'::text, NULL::text, NULL::timestamptz, v_next_attempts;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_order_email_dispatch(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_order_email_dispatch(uuid, text, text, text) TO service_role;
