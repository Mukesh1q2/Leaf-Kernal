-- ==============================================================================
-- Migration: Hero Quiz CTA Settings, Bundle Short Summary, & Product Archive/Delete RPC Repair
--
-- Forward-only, idempotent migration. Do NOT apply destructively.
--
-- Covers:
--   1. CMS settings for the Hero secondary Quiz CTA (enabled, label, link)
--   2. product_bundles.short_summary + updated save_bundle_atomic RPC
--   3. products.is_archived / archived_at / archived_by / archive_reason columns
--   4. Repair check_product_references & delete_or_archive_product_atomic to use
--      canonical public.stock_movements (instead of nonexistent inventory_movements)
--      and preserve immutable stock ledger history.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Hero secondary Quiz CTA settings (shared by active banners & fallback hero)
-- ------------------------------------------------------------------------------
INSERT INTO public.site_settings (key, value, updated_at)
VALUES
  ('hero_quiz_cta_enabled', 'true', now()),
  ('hero_quiz_cta_label', '✨ Take the 60s Quiz', now()),
  ('hero_quiz_cta_link', '/quiz', now())
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 2. Bundle short summary + save_bundle_atomic update
-- ------------------------------------------------------------------------------
ALTER TABLE public.product_bundles
  ADD COLUMN IF NOT EXISTS short_summary text;

DROP FUNCTION IF EXISTS public.save_bundle_atomic(
  uuid, text, text, text, text, numeric, numeric, boolean, jsonb,
  boolean, integer, numeric, numeric, numeric
);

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
  p_height_cm numeric DEFAULT 15,
  p_short_summary text DEFAULT NULL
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
      short_summary = NULLIF(trim(COALESCE(p_short_summary, '')), ''),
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
      name, slug, short_summary, description, image_url, bundle_price, original_total,
      is_active, is_value_pack, weight_grams, length_cm, width_cm, height_cm,
      created_at, updated_at
    ) VALUES (
      trim(p_name), trim(lower(p_slug)), NULLIF(trim(COALESCE(p_short_summary, '')), ''),
      p_description, p_image_url, p_bundle_price, COALESCE(p_original_total, 0),
      COALESCE(p_is_active, true), COALESCE(p_is_value_pack, false),
      v_weight, v_l, v_w, v_h, now(), now()
    )
    RETURNING id INTO v_id;
  END IF;

  DELETE FROM public.bundle_items WHERE bundle_id = v_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_prod_id := (v_item->>'product_id')::uuid;
    v_qty := GREATEST(1, COALESCE((v_item->>'quantity')::int, 1));
    INSERT INTO public.bundle_items (bundle_id, product_id, quantity)
    VALUES (v_id, v_prod_id, v_qty);
  END LOOP;

  SELECT to_jsonb(b) INTO v_result FROM public.product_bundles b WHERE b.id = v_id;
  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_bundle_atomic(
  uuid, text, text, text, text, numeric, numeric, boolean, jsonb,
  boolean, integer, numeric, numeric, numeric, text
) TO authenticated;

-- ------------------------------------------------------------------------------
-- 3. Explicit product archive metadata (preserves order & stock ledger history)
-- ------------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archive_reason text;

CREATE INDEX IF NOT EXISTS idx_products_is_archived
  ON public.products (is_archived)
  WHERE is_archived = true;

-- ------------------------------------------------------------------------------
-- 4. Repair check_product_references using canonical public.stock_movements
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_product_references(p_product_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_prod record;
  v_total_order_items int := 0;
  v_paid_order_items int := 0;
  v_bundle_refs int := 0;
  v_review_refs int := 0;
  v_sub_refs int := 0;
  v_cart_refs int := 0;
  v_wishlist_refs int := 0;
  v_campaign_refs int := 0;
  v_movement_refs int := 0;
  v_can_permanent_delete boolean := false;
  v_blocking_parts text[] := ARRAY[]::text[];
BEGIN
  IF NOT public.has_marketing_permission(auth.uid(), 'master_product_deletion', 'read') THEN
    RAISE EXCEPTION 'Insufficient permissions or Product Deletion feature is disabled.' USING ERRCODE = '42501';
  END IF;

  SELECT
    p.id, p.name, p.slug, p.is_active, p.is_archived,
    p.archived_at, p.price, p.stock_quantity, c.name AS category_name
  INTO v_prod
  FROM public.products p
  LEFT JOIN public.categories c ON c.id = p.category_id
  WHERE p.id = p_product_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE o.status IN ('confirmed', 'shipped', 'delivered', 'refunded'))::int
  INTO v_total_order_items, v_paid_order_items
  FROM public.order_items oi
  JOIN public.orders o ON o.id = oi.order_id
  WHERE oi.product_id = p_product_id;

  SELECT COUNT(*)::int INTO v_bundle_refs FROM public.bundle_items WHERE product_id = p_product_id;
  SELECT COUNT(*)::int INTO v_review_refs FROM public.reviews WHERE product_id = p_product_id;
  SELECT COUNT(*)::int INTO v_sub_refs FROM public.subscriptions WHERE product_id = p_product_id;
  SELECT COUNT(*)::int INTO v_cart_refs FROM public.cart_items WHERE product_id = p_product_id;
  SELECT COUNT(*)::int INTO v_wishlist_refs FROM public.wishlist_items WHERE product_id = p_product_id;
  SELECT COUNT(*)::int INTO v_campaign_refs FROM public.marketing_campaigns WHERE product_id = p_product_id;
  -- Canonical inventory audit ledger table is public.stock_movements
  SELECT COUNT(*)::int INTO v_movement_refs FROM public.stock_movements WHERE product_id = p_product_id;

  IF v_total_order_items > 0 THEN
    v_blocking_parts := array_append(v_blocking_parts, format('%s order item(s)', v_total_order_items));
  END IF;
  IF v_bundle_refs > 0 THEN
    v_blocking_parts := array_append(v_blocking_parts, format('%s bundle item(s)', v_bundle_refs));
  END IF;
  IF v_review_refs > 0 THEN
    v_blocking_parts := array_append(v_blocking_parts, format('%s review(s)', v_review_refs));
  END IF;
  IF v_sub_refs > 0 THEN
    v_blocking_parts := array_append(v_blocking_parts, format('%s subscription(s)', v_sub_refs));
  END IF;
  IF v_campaign_refs > 0 THEN
    v_blocking_parts := array_append(v_blocking_parts, format('%s marketing campaign(s)', v_campaign_refs));
  END IF;
  IF v_movement_refs > 0 THEN
    v_blocking_parts := array_append(v_blocking_parts, format('%s immutable stock movement ledger entry(ies)', v_movement_refs));
  END IF;

  -- Permanent deletion is strictly blocked whenever any protected history/reference exists
  v_can_permanent_delete := (array_length(v_blocking_parts, 1) IS NULL);

  RETURN jsonb_build_object(
    'product', to_jsonb(v_prod),
    'references', jsonb_build_object(
      'order_items_total', v_total_order_items,
      'paid_order_items', v_paid_order_items,
      'bundle_items', v_bundle_refs,
      'reviews', v_review_refs,
      'subscriptions', v_sub_refs,
      'cart_items', v_cart_refs,
      'wishlist_items', v_wishlist_refs,
      'marketing_campaigns', v_campaign_refs,
      'stock_movements', v_movement_refs,
      -- Backward-compatible alias for older clients
      'inventory_movements', v_movement_refs
    ),
    'can_permanent_delete', v_can_permanent_delete,
    'blocking_reason', CASE
      WHEN v_can_permanent_delete THEN NULL
      ELSE format(
        'Permanent deletion is blocked to preserve history (%s). Use Safe Archive / Deactivate instead.',
        array_to_string(v_blocking_parts, ', ')
      )
    END
  );
END;
$$;

-- ------------------------------------------------------------------------------
-- 5. Repair delete_or_archive_product_atomic (archive metadata + stock ledger protection)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_or_archive_product_atomic(
  p_product_id uuid,
  p_mode text,
  p_confirm_name text,
  p_reason text DEFAULT NULL,
  p_approval_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_master boolean := public.is_master_admin(auth.uid());
  v_mode text := lower(trim(COALESCE(p_mode, 'archive')));
  v_prod record;
  v_refs jsonb;
  v_can_delete boolean := false;
  v_blocking_reason text;
  v_clean_reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
  v_app record;
BEGIN
  IF NOT public.is_feature_enabled('master_product_deletion') THEN
    RAISE EXCEPTION 'Product deletion control is currently disabled in Feature Controls.' USING ERRCODE = '42501';
  END IF;

  IF v_mode NOT IN ('archive', 'delete') THEN
    RAISE EXCEPTION 'Mode must be "archive" or "delete".' USING ERRCODE = '22023';
  END IF;

  IF NOT v_is_master THEN
    IF NOT public.has_marketing_permission(v_uid, 'master_product_deletion', 'delete') THEN
      RAISE EXCEPTION 'Only Master Admin or an explicitly delegated user with delete permission may perform this action.'
        USING ERRCODE = '42501';
    END IF;
    IF p_approval_request_id IS NULL THEN
      RAISE EXCEPTION 'Delegated product deletion/archival requires an approved review request.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_app FROM public.marketing_approval_requests
    WHERE id = p_approval_request_id
      AND request_type = 'product_delete'
      AND entity_id = p_product_id::text
      AND status = 'approved'
      AND reviewed_by IS NOT NULL
      AND reviewed_by <> requested_by
      AND requested_by = v_uid
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Valid higher-privileged approval (non-self) is required before executing.' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT * INTO v_prod FROM public.products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found.' USING ERRCODE = 'P0002';
  END IF;

  IF trim(COALESCE(p_confirm_name, '')) <> trim(v_prod.name) THEN
    RAISE EXCEPTION 'Confirmation failed: typed product name "%" does not match exact name "%".', p_confirm_name, v_prod.name
      USING ERRCODE = '22023';
  END IF;

  v_refs := public.check_product_references(p_product_id);
  v_can_delete := COALESCE((v_refs->>'can_permanent_delete')::boolean, false);
  v_blocking_reason := v_refs->>'blocking_reason';

  IF v_mode = 'delete' THEN
    IF NOT v_can_delete THEN
      RAISE EXCEPTION '%', COALESCE(
        v_blocking_reason,
        format('Permanent deletion blocked for "%s": protected historical references exist. Use Archive instead.', v_prod.name)
      ) USING ERRCODE = '23503';
    END IF;

    DELETE FROM public.product_health_concerns WHERE product_id = p_product_id;
    DELETE FROM public.cart_items WHERE product_id = p_product_id;
    DELETE FROM public.wishlist_items WHERE product_id = p_product_id;
    DELETE FROM public.products WHERE id = p_product_id;
  ELSE
    UPDATE public.products
    SET
      is_active = false,
      is_featured = false,
      is_archived = true,
      archived_at = COALESCE(archived_at, now()),
      archived_by = COALESCE(archived_by, v_uid),
      archive_reason = COALESCE(v_clean_reason, archive_reason),
      updated_at = now()
    WHERE id = p_product_id;
  END IF;

  IF p_approval_request_id IS NOT NULL THEN
    UPDATE public.marketing_approval_requests
    SET status = 'executed',
        executed_at = now(),
        execution_result = jsonb_build_object('mode', v_mode, 'product_id', p_product_id),
        updated_at = now()
    WHERE id = p_approval_request_id AND status = 'approved';
  END IF;

  INSERT INTO public.admin_activity_log (admin_id, action, entity_type, entity_id, details)
  VALUES (
    v_uid,
    CASE WHEN v_mode = 'delete' THEN 'delete' ELSE 'archive' END,
    'product',
    p_product_id::text,
    jsonb_build_object(
      'summary', format('%s product "%s"', CASE WHEN v_mode = 'delete' THEN 'Permanently deleted' ELSE 'Archived (deactivated)' END, v_prod.name),
      'mode', v_mode,
      'product_name', v_prod.name,
      'reason', v_clean_reason,
      'approval_request_id', p_approval_request_id,
      'references_at_action', v_refs->'references'
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'mode', v_mode,
    'product_id', p_product_id,
    'product_name', v_prod.name,
    'is_archived', (v_mode = 'archive')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_product_references(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_or_archive_product_atomic(uuid, text, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_product_references(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_or_archive_product_atomic(uuid, text, text, text, uuid) TO authenticated;
