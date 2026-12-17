-- ==============================================================================
-- Migration: Verified Reviews Fixes, 10% Single-Use Referral Coupon System,
--            Atomic Pincode CSV Import, & Manual Serviceability Flag
-- ==============================================================================

-- 1. Orders manual serviceability flag when global pincode check is disabled
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS manual_serviceability_review BOOLEAN NOT NULL DEFAULT false;

-- 2. Reviews: Fix verified buyer visibility, rating trigger block for staff buyers,
--    and delivery-to-order status progression
CREATE OR REPLACE FUNCTION public.validate_order_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_has_tracking boolean := false;
  v_sync_delivery_override boolean := COALESCE(current_setting('app.internal_delivery_sync', true), '') = 'true';
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status IN ('cancelled', 'refunded') THEN
    RAISE EXCEPTION 'Orders in terminal status "%" cannot transition to "%".', OLD.status, NEW.status
      USING ERRCODE = '22000';
  END IF;

  IF OLD.status = 'pending' THEN
    IF NEW.status NOT IN ('confirmed', 'cancelled', 'refunded') THEN
      RAISE EXCEPTION 'Invalid order status transition from pending to %. Pending orders cannot jump straight to fulfillment.', NEW.status
        USING ERRCODE = '22000';
    END IF;
    IF NEW.status = 'confirmed' AND v_jwt_role <> 'service_role' THEN
      RAISE EXCEPTION 'Orders can only be marked confirmed after server-side payment verification.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'refunded' AND (v_jwt_role <> 'service_role' OR COALESCE(NEW.stripe_session_id, '') NOT LIKE 'pay_%') THEN
      RAISE EXCEPTION 'Cannot refund an unpaid pending order.'
        USING ERRCODE = '22000';
    END IF;
  ELSIF OLD.status = 'confirmed' THEN
    IF NEW.status NOT IN ('shipped', 'cancelled', 'refunded')
       AND NOT (NEW.status = 'delivered' AND v_sync_delivery_override) THEN
      RAISE EXCEPTION 'Invalid order status transition from confirmed to %. Mark shipped with tracking details before delivered.', NEW.status
        USING ERRCODE = '22000';
    END IF;
  ELSIF OLD.status = 'shipped' THEN
    IF NEW.status NOT IN ('delivered', 'refunded') THEN
      RAISE EXCEPTION 'Cannot transition order from shipped to %.', NEW.status
        USING ERRCODE = '22000';
    END IF;
  ELSIF OLD.status = 'delivered' THEN
    IF NEW.status <> 'refunded' THEN
      RAISE EXCEPTION 'Delivered orders can only transition to refunded.'
        USING ERRCODE = '22000';
    END IF;
  END IF;

  IF NEW.status = 'refunded' AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Refunds must be executed via server-side payment gateway integration.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status = 'shipped' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.deliveries d
      WHERE d.order_id = NEW.id
        AND NULLIF(trim(d.tracking_id), '') IS NOT NULL
        AND NULLIF(trim(d.carrier), '') IS NOT NULL
    ) INTO v_has_tracking;

    IF NOT v_has_tracking THEN
      RAISE EXCEPTION 'Tracking number and carrier are required before marking an order shipped.'
        USING ERRCODE = '22000';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_delivery_to_order_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order_status text;
BEGIN
  SELECT status INTO v_order_status
  FROM public.orders
  WHERE id = NEW.order_id;

  IF v_order_status IN ('cancelled', 'refunded', 'pending') THEN
    RETURN NEW;
  END IF;

  PERFORM set_config('app.internal_delivery_sync', 'true', true);

  IF NEW.status IN ('shipped', 'out_for_delivery') AND v_order_status = 'confirmed' THEN
    UPDATE public.orders
    SET status = 'shipped', updated_at = now()
    WHERE id = NEW.order_id;
  ELSIF NEW.status = 'delivered' AND v_order_status IN ('confirmed', 'shipped', 'placed', 'packed', 'out_for_delivery') THEN
    UPDATE public.orders
    SET status = 'delivered', updated_at = now()
    WHERE id = NEW.order_id;
  END IF;

  PERFORM set_config('app.internal_delivery_sync', 'false', true);
  RETURN NEW;
END;
$$;

-- Reconcile any existing orders whose delivery was already marked delivered while order remained confirmed/shipped
DO $$
BEGIN
  PERFORM set_config('app.internal_delivery_sync', 'true', true);
  UPDATE public.orders o
  SET status = 'delivered', updated_at = now()
  FROM public.deliveries d
  WHERE d.order_id = o.id
    AND d.status = 'delivered'
    AND o.status IN ('confirmed', 'shipped');
  PERFORM set_config('app.internal_delivery_sync', 'false', true);
END $$;

-- Allow staff restriction trigger to bypass rating/review_count writes from internal recompute trigger
CREATE OR REPLACE FUNCTION public.enforce_editor_product_restrictions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_internal_rating boolean := COALESCE(current_setting('app.internal_rating_sync', true), '') = 'true';
BEGIN
  IF v_internal_rating
     AND NEW.name IS NOT DISTINCT FROM OLD.name
     AND NEW.slug IS NOT DISTINCT FROM OLD.slug
     AND NEW.price IS NOT DISTINCT FROM OLD.price
     AND NEW.original_price IS NOT DISTINCT FROM OLD.original_price
     AND NEW.stock_quantity IS NOT DISTINCT FROM OLD.stock_quantity
     AND NEW.is_active IS NOT DISTINCT FROM OLD.is_active
     AND NEW.is_featured IS NOT DISTINCT FROM OLD.is_featured THEN
    RETURN NEW;
  END IF;

  IF public.has_role(auth.uid(), 'admin'::app_role) OR public.is_master_admin(auth.uid()) THEN
    RETURN NEW;
  END IF;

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

-- Only recompute product rating when approved reviews actually change (prevents unapproved inserts from zeroing seeded ratings)
CREATE OR REPLACE FUNCTION public.recompute_product_rating()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_product_id UUID;
  v_avg_rating NUMERIC(3,2);
  v_count INT;
BEGIN
  IF TG_OP = 'INSERT' AND NOT COALESCE(NEW.is_approved, false) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' AND NOT COALESCE(OLD.is_approved, false) THEN
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND NOT COALESCE(NEW.is_approved, false) AND NOT COALESCE(OLD.is_approved, false) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    v_product_id := OLD.product_id;
  ELSE
    v_product_id := NEW.product_id;
  END IF;

  SELECT
    COALESCE(ROUND(AVG(rating)::numeric, 2), 0),
    COUNT(*)
  INTO
    v_avg_rating,
    v_count
  FROM public.reviews
  WHERE product_id = v_product_id AND is_approved = true;

  PERFORM set_config('app.internal_rating_sync', 'true', true);
  UPDATE public.products
  SET
    rating = v_avg_rating,
    review_count = v_count,
    updated_at = now()
  WHERE id = v_product_id;
  PERFORM set_config('app.internal_rating_sync', 'false', true);

  RETURN COALESCE(NEW, OLD);
END;
$$;

-- Allow buyers to view their own pending reviews & verified purchasers via either order OR delivered delivery status
DROP POLICY IF EXISTS "Anyone views approved reviews" ON public.reviews;
CREATE POLICY "Anyone views approved reviews"
  ON public.reviews FOR SELECT
  TO anon, authenticated
  USING (
    is_approved = true
    OR auth.uid() = user_id
    OR public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'moderator'::app_role)
    OR public.has_role(auth.uid(), 'editor'::app_role)
  );

DROP POLICY IF EXISTS "Verified purchasers create one review" ON public.reviews;
CREATE POLICY "Verified purchasers create one review"
  ON public.reviews FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND COALESCE(is_approved, false) = false
    AND EXISTS (
      SELECT 1
      FROM public.orders o
      JOIN public.order_items oi ON oi.order_id = o.id
      LEFT JOIN public.deliveries d ON d.order_id = o.id
      WHERE o.user_id = auth.uid()
        AND oi.product_id = reviews.product_id
        AND (o.status = 'delivered' OR d.status = 'delivered')
        AND o.status NOT IN ('cancelled', 'refunded', 'pending')
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.reviews existing
      WHERE existing.user_id = auth.uid()
        AND existing.product_id = reviews.product_id
    )
  );

-- Safe RPC for approved product reviews with display name (avoids broken profiles:user_id FK join & RLS errors)
CREATE OR REPLACE FUNCTION public.get_product_approved_reviews(p_product_id uuid)
RETURNS TABLE (
  id uuid,
  product_id uuid,
  user_id uuid,
  rating integer,
  title text,
  content text,
  is_approved boolean,
  created_at timestamptz,
  reviewer_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    r.id,
    r.product_id,
    r.user_id,
    r.rating,
    r.title,
    r.content,
    r.is_approved,
    r.created_at,
    COALESCE(NULLIF(trim(pr.full_name), ''), 'Verified Buyer') AS reviewer_name
  FROM public.reviews r
  LEFT JOIN public.profiles pr ON pr.user_id = r.user_id
  WHERE r.product_id = p_product_id
    AND r.is_approved = true
  ORDER BY r.created_at DESC;
$$;

GRANT EXECUTE ON FUNCTION public.get_product_approved_reviews(uuid) TO anon, authenticated;

-- Helper RPC letting ProductReviews check verified purchase eligibility safely across orders + deliveries
CREATE OR REPLACE FUNCTION public.can_user_review_product(p_product_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH my_rev AS (
    SELECT id, is_approved, rating, title, content, created_at
    FROM public.reviews
    WHERE user_id = auth.uid() AND product_id = p_product_id
    LIMIT 1
  ),
  delivered_purchase AS (
    SELECT EXISTS (
      SELECT 1
      FROM public.orders o
      JOIN public.order_items oi ON oi.order_id = o.id
      LEFT JOIN public.deliveries d ON d.order_id = o.id
      WHERE o.user_id = auth.uid()
        AND oi.product_id = p_product_id
        AND (o.status = 'delivered' OR d.status = 'delivered')
        AND o.status NOT IN ('cancelled', 'refunded', 'pending')
    ) AS eligible
  )
  SELECT jsonb_build_object(
    'alreadyReviewed', EXISTS(SELECT 1 FROM my_rev),
    'myReview', (SELECT to_jsonb(my_rev) FROM my_rev),
    'canReview', (SELECT eligible FROM delivered_purchase) AND NOT EXISTS(SELECT 1 FROM my_rev)
  );
$$;

GRANT EXECUTE ON FUNCTION public.can_user_review_product(uuid) TO authenticated;

-- 3. Referral 10% Next-Purchase Single-Use Coupon System + Loyalty Clawback Bug Fix
ALTER TABLE public.coupons
  ADD COLUMN IF NOT EXISTS issued_for_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_referral_reward BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.referrals
  ADD COLUMN IF NOT EXISTS reward_coupon_id UUID REFERENCES public.coupons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reward_coupon_code TEXT,
  ADD COLUMN IF NOT EXISTS reward_type TEXT NOT NULL DEFAULT 'coupon_pct_10',
  ADD COLUMN IF NOT EXISTS reward_error TEXT,
  ADD COLUMN IF NOT EXISTS qualifying_order_id UUID;

DROP POLICY IF EXISTS "Users view own referral coupons" ON public.coupons;
CREATE POLICY "Users view own referral coupons"
  ON public.coupons FOR SELECT
  TO authenticated
  USING (issued_for_user_id = auth.uid());

-- Fix loyalty refund clawback bug: only reverse points earned by the buyer (NEW.user_id), never referrer points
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
      WHERE order_id = NEW.id AND user_id = NEW.user_id AND type = 'earn';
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
      WHERE order_id = NEW.id AND user_id = NEW.user_id AND type = 'earn';
    IF v_points > 0 THEN
      INSERT INTO public.loyalty_points (user_id, points, type, order_id, description)
      VALUES (NEW.user_id, -v_points, 'redeem', NEW.id, 'Reversed: order ' || NEW.status);
    END IF;
    IF COALESCE(NEW.loyalty_points_redeemed, 0) > 0 THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.loyalty_points
        WHERE order_id = NEW.id AND user_id = NEW.user_id AND type = 'adjust' AND points > 0
      ) THEN
        INSERT INTO public.loyalty_points (user_id, points, type, order_id, description)
        VALUES (NEW.user_id, NEW.loyalty_points_redeemed, 'earn', NEW.id, 'Refund: redeemed points returned');
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Hardened claim_referral: blocks self-referral by user ID & normalized email, keeps status = 'signed_up' until first qualifying order
CREATE OR REPLACE FUNCTION public.claim_referral(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_email text;
  v_referrer_id uuid;
  v_referrer_email text;
  v_clean_code text := upper(trim(COALESCE(p_code, '')));
  v_existing_ref_id uuid;
BEGIN
  IF v_user IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Not authenticated');
  END IF;

  IF v_clean_code = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Referral code is empty');
  END IF;

  SELECT user_id INTO v_referrer_id
  FROM public.referral_codes
  WHERE code = v_clean_code;

  IF v_referrer_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid referral code');
  END IF;

  IF v_referrer_id = v_user THEN
    RETURN jsonb_build_object('success', false, 'error', 'Cannot use your own referral code');
  END IF;

  SELECT lower(trim(email)) INTO v_email FROM auth.users WHERE id = v_user;
  SELECT lower(trim(email)) INTO v_referrer_email FROM auth.users WHERE id = v_referrer_id;

  IF v_email IS NOT NULL AND v_referrer_email IS NOT NULL AND v_email = v_referrer_email THEN
    RETURN jsonb_build_object('success', false, 'error', 'Self-referrals with the same email are not permitted');
  END IF;

  -- Check if user was already referred
  SELECT id INTO v_existing_ref_id
  FROM public.referrals
  WHERE referred_user_id = v_user
  LIMIT 1;

  IF v_existing_ref_id IS NOT NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'You have already claimed a referral code');
  END IF;

  IF v_email IS NULL THEN
    v_email := 'user_' || substr(v_user::text, 1, 8) || '@leafandkernel.com';
  END IF;

  SELECT id INTO v_existing_ref_id
  FROM public.referrals
  WHERE referred_email = v_email AND referrer_id = v_referrer_id
  LIMIT 1;

  IF v_existing_ref_id IS NOT NULL THEN
    UPDATE public.referrals
    SET referred_user_id = v_user,
        status = CASE WHEN reward_given THEN 'completed' ELSE 'pending_order' END
    WHERE id = v_existing_ref_id;
  ELSE
    INSERT INTO public.referrals (
      referrer_id, referred_email, referred_user_id, referral_code, status, reward_given, reward_type
    )
    VALUES (
      v_referrer_id, v_email, v_user, v_clean_code, 'pending_order', false, 'coupon_pct_10'
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'code', v_clean_code);
END;
$$;

-- Idempotent 10% next-purchase referral coupon generator (server-side only, after qualifying delivered order)
CREATE OR REPLACE FUNCTION public.issue_referral_coupon_for_order(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_order record;
  v_ref record;
  v_prior_orders int := 0;
  v_pct numeric := 10;
  v_min_spend numeric := 499;
  v_expiry_days int := 30;
  v_coupon_code text;
  v_coupon_id uuid;
  v_valid_to timestamptz;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND OR v_order.user_id IS NULL THEN
    RETURN jsonb_build_object('issued', false, 'reason', 'order_or_user_missing');
  END IF;

  IF v_order.status <> 'delivered' OR COALESCE(v_order.stripe_session_id, '') = '' THEN
    RETURN jsonb_build_object('issued', false, 'reason', 'order_not_qualified');
  END IF;

  -- Lock pending referral row for referred user
  SELECT * INTO v_ref
  FROM public.referrals
  WHERE referred_user_id = v_order.user_id
    AND reward_given = false
  FOR UPDATE
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('issued', false, 'reason', 'no_pending_referral');
  END IF;

  IF v_ref.referrer_id = v_order.user_id THEN
    UPDATE public.referrals
    SET status = 'rejected', reward_error = 'Self-referral blocked'
    WHERE id = v_ref.id;
    RETURN jsonb_build_object('issued', false, 'reason', 'self_referral');
  END IF;

  -- Ensure this is the referred user's first qualifying paid order
  SELECT COUNT(*) INTO v_prior_orders
  FROM public.orders
  WHERE user_id = v_order.user_id
    AND id <> v_order.id
    AND status NOT IN ('cancelled', 'refunded', 'pending');

  IF v_prior_orders > 0 THEN
    UPDATE public.referrals
    SET status = 'ineligible', reward_error = 'Only first qualifying order triggers referral reward'
    WHERE id = v_ref.id;
    RETURN jsonb_build_object('issued', false, 'reason', 'not_first_order');
  END IF;

  -- Read referral policy thresholds safely from site_settings
  SELECT COALESCE(NULLIF(value, '')::numeric, 10) INTO v_pct
  FROM public.site_settings WHERE key = 'referral_reward_pct';
  v_pct := GREATEST(1, LEAST(50, COALESCE(v_pct, 10)));

  SELECT COALESCE(NULLIF(value, '')::numeric, 499) INTO v_min_spend
  FROM public.site_settings WHERE key = 'referral_min_order_inr';
  v_min_spend := GREATEST(0, COALESCE(v_min_spend, 499));

  SELECT COALESCE(NULLIF(value, '')::int, 30) INTO v_expiry_days
  FROM public.site_settings WHERE key = 'referral_coupon_expiry_days';
  v_expiry_days := GREATEST(1, LEAST(365, COALESCE(v_expiry_days, 30)));

  IF COALESCE(v_order.total, 0) < v_min_spend THEN
    UPDATE public.referrals
    SET reward_error = format('Qualifying order total ₹%s below ₹%s minimum.', COALESCE(v_order.total, 0), v_min_spend)
    WHERE id = v_ref.id;
    RETURN jsonb_build_object('issued', false, 'reason', 'below_min_spend');
  END IF;

  v_coupon_code := 'REF10-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  v_valid_to := now() + make_interval(days => v_expiry_days);

  INSERT INTO public.coupons (
    code,
    discount_type,
    discount_value,
    min_order_value,
    max_uses,
    used_count,
    per_customer_limit,
    first_order_only,
    applicable_to,
    is_active,
    valid_from,
    valid_to,
    issued_for_user_id,
    is_referral_reward,
    display_title,
    display_message
  ) VALUES (
    v_coupon_code,
    'percentage',
    v_pct,
    v_min_spend,
    1,
    0,
    1,
    false,
    'all',
    true,
    now(),
    v_valid_to,
    v_ref.referrer_id,
    true,
    format('Referral Reward — %s%% Off', v_pct),
    format('Single-use %s%% off your next purchase (min spend ₹%s, valid %s days). Cannot stack with other coupons.', v_pct, v_min_spend, v_expiry_days)
  )
  RETURNING id INTO v_coupon_id;

  UPDATE public.referrals
  SET reward_given = true,
      status = 'completed',
      reward_type = 'coupon_pct_10',
      reward_coupon_id = v_coupon_id,
      reward_coupon_code = v_coupon_code,
      qualifying_order_id = v_order.id,
      reward_error = NULL
  WHERE id = v_ref.id;

  INSERT INTO public.notifications (user_id, type, title, message, link, metadata)
  VALUES (
    v_ref.referrer_id,
    'loyalty',
    format('🎁 You earned %s%% off your next order!', v_pct),
    format('Your friend''s order was delivered! Use single-use coupon %s for %s%% off (valid %s days, min ₹%s).', v_coupon_code, v_pct, v_expiry_days, v_min_spend),
    '/referral',
    jsonb_build_object('order_id', v_order.id, 'coupon_code', v_coupon_code, 'coupon_id', v_coupon_id, 'discount_pct', v_pct)
  );

  RETURN jsonb_build_object('issued', true, 'coupon_id', v_coupon_id, 'coupon_code', v_coupon_code, 'discount_pct', v_pct);
END;
$$;

REVOKE ALL ON FUNCTION public.issue_referral_coupon_for_order(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_referral_coupon_for_order(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.handle_referral_reward()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP <> 'UPDATE' OR NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'delivered' AND OLD.status <> 'delivered' THEN
    PERFORM public.issue_referral_coupon_for_order(NEW.id);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_referral_order_reward ON public.orders;
CREATE TRIGGER trg_referral_order_reward
AFTER UPDATE OF status ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.handle_referral_reward();

-- Enforce user binding on personal referral reward coupons inside validate_coupon
CREATE OR REPLACE FUNCTION public.validate_coupon(
  p_code text,
  p_subtotal numeric,
  p_cart_items jsonb DEFAULT '[]'::jsonb,
  p_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_coupon record;
  v_item jsonb;
  v_prod_id uuid;
  v_cat_id uuid;
  v_item_price numeric;
  v_item_qty integer;
  v_item_total numeric;
  v_eligible_subtotal numeric := 0;
  v_is_eligible boolean := false;
  v_raw_discount numeric := 0;
  v_final_discount numeric := 0;
  v_user_order_count integer := 0;
  v_user_coupon_uses integer := 0;
BEGIN
  IF p_code IS NULL OR TRIM(p_code) = '' THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Coupon code is required');
  END IF;

  SELECT * INTO v_coupon
  FROM public.coupons
  WHERE UPPER(code) = UPPER(TRIM(p_code));

  IF NOT FOUND THEN
    RETURN jsonb_build_object('valid', false, 'error', 'Invalid coupon code');
  END IF;

  IF NOT COALESCE(v_coupon.is_active, false) THEN
    RETURN jsonb_build_object('valid', false, 'error', 'This coupon is no longer active');
  END IF;

  IF v_coupon.issued_for_user_id IS NOT NULL THEN
    IF p_user_id IS NULL THEN
      RETURN jsonb_build_object('valid', false, 'error', 'Sign in to redeem this personal referral reward');
    END IF;
    IF p_user_id <> v_coupon.issued_for_user_id THEN
      RETURN jsonb_build_object('valid', false, 'error', 'This referral reward coupon is assigned to another account');
    END IF;
  END IF;

  IF v_coupon.valid_from IS NOT NULL AND v_coupon.valid_from > now() THEN
    RETURN jsonb_build_object('valid', false, 'error', 'This coupon promotion has not started yet');
  END IF;

  IF v_coupon.valid_to IS NOT NULL AND v_coupon.valid_to < now() THEN
    RETURN jsonb_build_object('valid', false, 'error', 'This coupon has expired');
  END IF;

  IF v_coupon.max_uses IS NOT NULL AND COALESCE(v_coupon.used_count, 0) >= v_coupon.max_uses THEN
    RETURN jsonb_build_object('valid', false, 'error', 'This coupon has reached its maximum usage limit');
  END IF;

  IF COALESCE(v_coupon.first_order_only, false) THEN
    IF p_user_id IS NOT NULL THEN
      SELECT COUNT(*) INTO v_user_order_count
      FROM public.orders
      WHERE user_id = p_user_id
        AND status != 'cancelled';

      IF v_user_order_count > 0 THEN
        RETURN jsonb_build_object('valid', false, 'error', 'This coupon is valid for first orders only');
      END IF;
    END IF;
  END IF;

  IF v_coupon.per_customer_limit IS NOT NULL AND v_coupon.per_customer_limit > 0 AND p_user_id IS NOT NULL THEN
    SELECT COUNT(*) INTO v_user_coupon_uses
    FROM public.orders
    WHERE user_id = p_user_id
      AND (coupon_code = v_coupon.code OR coupon_id = v_coupon.id)
      AND status != 'cancelled';

    IF v_user_coupon_uses >= v_coupon.per_customer_limit THEN
      RETURN jsonb_build_object('valid', false, 'error', 'You have already reached the redemption limit for this coupon');
    END IF;
  END IF;

  IF v_coupon.applicable_to = 'all' OR v_coupon.applicable_to IS NULL THEN
    v_eligible_subtotal := COALESCE(p_subtotal, 0);
  ELSE
    IF jsonb_array_length(p_cart_items) = 0 THEN
      v_eligible_subtotal := COALESCE(p_subtotal, 0);
    ELSE
      FOR v_item IN SELECT * FROM jsonb_array_elements(p_cart_items)
      LOOP
        v_prod_id := NULL;
        v_cat_id := NULL;
        IF v_item ? 'product_id' THEN
          BEGIN
            v_prod_id := (v_item->>'product_id')::uuid;
          EXCEPTION WHEN OTHERS THEN
            v_prod_id := NULL;
          END;
        END IF;

        IF v_item ? 'category_id' AND v_item->>'category_id' IS NOT NULL THEN
          BEGIN
            v_cat_id := (v_item->>'category_id')::uuid;
          EXCEPTION WHEN OTHERS THEN
            v_cat_id := NULL;
          END;
        ELSIF v_prod_id IS NOT NULL THEN
          SELECT category_id INTO v_cat_id FROM public.products WHERE id = v_prod_id;
        END IF;

        v_item_price := COALESCE((v_item->>'price')::numeric, 0);
        v_item_qty := COALESCE((v_item->>'quantity')::integer, 1);
        v_item_total := v_item_price * v_item_qty;

        v_is_eligible := false;
        IF v_coupon.applicable_to = 'products' THEN
          IF v_prod_id IS NOT NULL AND v_prod_id = ANY(v_coupon.applicable_ids) THEN
            v_is_eligible := true;
          END IF;
        ELSIF v_coupon.applicable_to = 'categories' THEN
          IF v_cat_id IS NOT NULL AND v_cat_id = ANY(v_coupon.applicable_ids) THEN
            v_is_eligible := true;
          END IF;
        END IF;

        IF v_is_eligible THEN
          v_eligible_subtotal := v_eligible_subtotal + v_item_total;
        END IF;
      END LOOP;
    END IF;

    IF v_eligible_subtotal <= 0 THEN
      IF v_coupon.applicable_to = 'products' THEN
        RETURN jsonb_build_object('valid', false, 'error', 'This coupon is not applicable to any items in your cart');
      ELSE
        RETURN jsonb_build_object('valid', false, 'error', 'This coupon is only applicable to specific product categories');
      END IF;
    END IF;
  END IF;

  IF v_coupon.min_order_value IS NOT NULL AND v_coupon.min_order_value > 0 THEN
    IF COALESCE(p_subtotal, 0) < v_coupon.min_order_value THEN
      RETURN jsonb_build_object(
        'valid', false,
        'error', format('Minimum order value of ₹%s required for this coupon', v_coupon.min_order_value)
      );
    END IF;
  END IF;

  IF v_coupon.discount_type = 'percentage' THEN
    v_raw_discount := ROUND((v_eligible_subtotal * v_coupon.discount_value / 100.0), 2);
    IF v_coupon.max_discount IS NOT NULL AND v_coupon.max_discount > 0 THEN
      v_final_discount := LEAST(v_raw_discount, v_coupon.max_discount);
    ELSE
      v_final_discount := v_raw_discount;
    END IF;
  ELSIF v_coupon.discount_type = 'fixed' THEN
    v_final_discount := LEAST(v_coupon.discount_value, v_eligible_subtotal);
  ELSIF v_coupon.discount_type = 'free_shipping' THEN
    v_final_discount := 0;
  ELSE
    v_final_discount := 0;
  END IF;

  RETURN jsonb_build_object(
    'valid', true,
    'coupon_id', v_coupon.id,
    'code', v_coupon.code,
    'discount_type', v_coupon.discount_type,
    'discount_value', v_coupon.discount_value,
    'max_discount', v_coupon.max_discount,
    'discount_amount', v_final_discount,
    'eligible_subtotal', v_eligible_subtotal,
    'free_shipping', (v_coupon.discount_type = 'free_shipping'),
    'min_order_value', v_coupon.min_order_value,
    'applicable_to', v_coupon.applicable_to,
    'display_title', v_coupon.display_title,
    'display_message', v_coupon.display_message,
    'is_referral_reward', COALESCE(v_coupon.is_referral_reward, false)
  );
END;
$$;

-- 4. Atomic Bulk Pincode Import RPC with transactional rollback & audit log entry
CREATE OR REPLACE FUNCTION public.bulk_import_serviceable_pincodes(
  p_rows jsonb,
  p_mode text DEFAULT 'merge'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_mode text := lower(trim(COALESCE(p_mode, 'merge')));
  v_item jsonb;
  v_pin text;
  v_city text;
  v_state text;
  v_days int;
  v_cod boolean;
  v_inserted int := 0;
  v_updated int := 0;
  v_existed boolean;
  v_seen text[] := ARRAY[]::text[];
BEGIN
  IF NOT (
    public.has_role(auth.uid(), 'admin'::app_role) OR
    public.has_role(auth.uid(), 'inventory_manager'::app_role)
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to import serviceable pincodes.' USING ERRCODE = '42501';
  END IF;

  IF v_mode NOT IN ('merge', 'replace') THEN
    RAISE EXCEPTION 'Import mode must be merge or replace.' USING ERRCODE = '22023';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'Import requires at least one valid pincode row.' USING ERRCODE = '22023';
  END IF;

  IF v_mode = 'replace' THEN
    DELETE FROM public.serviceable_pincodes;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_pin := trim(COALESCE(v_item->>'pincode', ''));
    v_city := NULLIF(trim(COALESCE(v_item->>'city', '')), '');
    v_state := NULLIF(trim(COALESCE(v_item->>'state', '')), '');
    v_days := GREATEST(1, LEAST(30, COALESCE((v_item->>'estimated_days')::int, 5)));
    v_cod := COALESCE((v_item->>'cod_available')::boolean, true);

    IF v_pin !~ '^[1-9][0-9]{5}$' THEN
      RAISE EXCEPTION 'Invalid Indian PIN code "%": expected 6 digits starting with 1-9.', v_pin
        USING ERRCODE = '22023';
    END IF;

    IF v_pin = ANY(v_seen) THEN
      CONTINUE;
    END IF;
    v_seen := array_append(v_seen, v_pin);

    SELECT EXISTS (SELECT 1 FROM public.serviceable_pincodes WHERE pincode = v_pin) INTO v_existed;

    INSERT INTO public.serviceable_pincodes (pincode, city, state, estimated_days, cod_available)
    VALUES (v_pin, v_city, v_state, v_days, v_cod)
    ON CONFLICT (pincode) DO UPDATE SET
      city = COALESCE(EXCLUDED.city, public.serviceable_pincodes.city),
      state = COALESCE(EXCLUDED.state, public.serviceable_pincodes.state),
      estimated_days = EXCLUDED.estimated_days,
      cod_available = EXCLUDED.cod_available;

    IF v_existed THEN
      v_updated := v_updated + 1;
    ELSE
      v_inserted := v_inserted + 1;
    END IF;
  END LOOP;

  INSERT INTO public.admin_activity_log (admin_id, action, entity_type, entity_id, details)
  VALUES (
    auth.uid(),
    'import',
    'serviceable_pincodes',
    v_mode,
    jsonb_build_object(
      'mode', v_mode,
      'processed_count', array_length(v_seen, 1),
      'inserted_count', v_inserted,
      'updated_count', v_updated
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'mode', v_mode,
    'inserted', v_inserted,
    'updated', v_updated,
    'processed', COALESCE(array_length(v_seen, 1), 0)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.bulk_import_serviceable_pincodes(jsonb, text) TO authenticated;
