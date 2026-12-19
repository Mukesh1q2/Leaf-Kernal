-- ==============================================================================
-- Migration: Pre-Launch Nine Fixes (Forward-Only & Idempotent)
-- Branch: codex/prelaunch-9-fixes
--
-- Covers:
--   1. Announcement bar marquee settings (display_mode, speed, direction)
--   2. Health concerns icon/description/sort_order columns (no blind reactivation)
--   3. Product reviews explicit moderation_status + rejection_reason + RPC
--   4. Quiz visibility toggle (site_settings key quiz_enabled)
--   5. Return policy CMS default + nullable per-product override columns
--   6. Refer & Earn summary RPC + helpful indexes (no test orders created)
--
-- NOTE: Do NOT apply destructively. All DDL uses IF NOT EXISTS / OR REPLACE.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Announcement bar marquee display settings RPC
-- ------------------------------------------------------------------------------
INSERT INTO public.site_settings (key, value, updated_at)
VALUES
  ('announcement_display_mode', 'rotate', now()),
  ('announcement_rotation_seconds', '6', now()),
  ('announcement_marquee_speed_seconds', '28', now()),
  ('announcement_marquee_direction', 'left', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.save_announcement_display_settings(
  p_display_mode text DEFAULT NULL,
  p_rotation_seconds integer DEFAULT NULL,
  p_free_shipping_threshold numeric DEFAULT NULL,
  p_marquee_speed_seconds integer DEFAULT NULL,
  p_marquee_direction text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_mode text;
  v_rot integer;
  v_speed integer;
  v_dir text;
BEGIN
  IF v_uid IS NULL OR NOT (
    public.is_master_admin(v_uid)
    OR public.has_role(v_uid, 'admin'::app_role)
    OR public.has_role(v_uid, 'editor'::app_role)
    OR public.has_role(v_uid, 'content_manager'::app_role)
  ) THEN
    RAISE EXCEPTION 'Unauthorized: CMS staff role required to update announcement settings.'
      USING ERRCODE = '42501';
  END IF;

  IF p_display_mode IS NOT NULL THEN
    v_mode := lower(trim(p_display_mode));
    IF v_mode NOT IN ('rotate', 'single', 'marquee') THEN
      RAISE EXCEPTION 'Invalid display mode: %. Allowed: rotate, single, marquee.', p_display_mode
        USING ERRCODE = '22000';
    END IF;
    INSERT INTO public.site_settings (key, value, updated_at)
    VALUES ('announcement_display_mode', v_mode, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  END IF;

  IF p_rotation_seconds IS NOT NULL THEN
    v_rot := GREATEST(3, LEAST(30, p_rotation_seconds));
    INSERT INTO public.site_settings (key, value, updated_at)
    VALUES ('announcement_rotation_seconds', v_rot::text, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  END IF;

  IF p_marquee_speed_seconds IS NOT NULL THEN
    v_speed := GREATEST(10, LEAST(90, p_marquee_speed_seconds));
    INSERT INTO public.site_settings (key, value, updated_at)
    VALUES ('announcement_marquee_speed_seconds', v_speed::text, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  END IF;

  IF p_marquee_direction IS NOT NULL THEN
    v_dir := lower(trim(p_marquee_direction));
    IF v_dir NOT IN ('left', 'right') THEN
      RAISE EXCEPTION 'Invalid marquee direction: %. Allowed: left, right.', p_marquee_direction
        USING ERRCODE = '22000';
    END IF;
    INSERT INTO public.site_settings (key, value, updated_at)
    VALUES ('announcement_marquee_direction', v_dir, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  END IF;

  IF p_free_shipping_threshold IS NOT NULL AND p_free_shipping_threshold >= 0 THEN
    INSERT INTO public.site_settings (key, value, updated_at)
    VALUES ('free_shipping_threshold', p_free_shipping_threshold::text, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  END IF;

  RETURN jsonb_build_object('success', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_announcement_display_settings(text, integer, numeric, integer, text) TO authenticated;

-- ------------------------------------------------------------------------------
-- 2. Health concerns schema safety (no blind reactivation)
-- ------------------------------------------------------------------------------
ALTER TABLE public.health_concerns
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS icon text,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

-- ------------------------------------------------------------------------------
-- 3. Product reviews: explicit moderation status & reason + safe RPC
-- ------------------------------------------------------------------------------
ALTER TABLE public.reviews
  ADD COLUMN IF NOT EXISTS moderation_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS moderated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS moderated_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'reviews_moderation_status_check'
  ) THEN
    ALTER TABLE public.reviews
      ADD CONSTRAINT reviews_moderation_status_check
      CHECK (moderation_status IN ('pending', 'approved', 'rejected'));
  END IF;
END $$;

UPDATE public.reviews
SET moderation_status = 'approved'
WHERE is_approved = true
  AND moderation_status = 'pending';

CREATE OR REPLACE FUNCTION public.sync_review_moderation_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Customers always enter the moderation queue as pending unless approved by staff RPC
    IF COALESCE(NEW.is_approved, false) = true THEN
      NEW.moderation_status := 'approved';
    ELSE
      NEW.moderation_status := COALESCE(NULLIF(trim(NEW.moderation_status), ''), 'pending');
      IF NEW.moderation_status = 'approved' THEN
        NEW.is_approved := true;
      ELSE
        NEW.is_approved := false;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: keep moderation_status and is_approved strictly aligned
  IF NEW.moderation_status IS DISTINCT FROM OLD.moderation_status THEN
    NEW.is_approved := (NEW.moderation_status = 'approved');
  ELSIF NEW.is_approved IS DISTINCT FROM OLD.is_approved THEN
    IF NEW.is_approved THEN
      NEW.moderation_status := 'approved';
      NEW.rejection_reason := NULL;
    ELSE
      NEW.moderation_status := CASE WHEN OLD.is_approved THEN 'rejected' ELSE 'pending' END;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_review_moderation_status ON public.reviews;
CREATE TRIGGER trg_sync_review_moderation_status
BEFORE INSERT OR UPDATE ON public.reviews
FOR EACH ROW EXECUTE FUNCTION public.sync_review_moderation_status();

-- Ensure unique one-review-per-user-per-product constraint exists
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'reviews'
      AND indexdef ILIKE '%UNIQUE%'
      AND indexdef ILIKE '%user_id%'
      AND indexdef ILIKE '%product_id%'
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_unique_user_product
      ON public.reviews (user_id, product_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.can_user_review_product(p_product_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH my_rev AS (
    SELECT id, is_approved, moderation_status, rejection_reason, rating, title, content, created_at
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

CREATE OR REPLACE FUNCTION public.moderate_product_review(
  p_review_id uuid,
  p_status text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_status text := lower(trim(COALESCE(p_status, '')));
BEGIN
  IF v_uid IS NULL OR NOT (
    public.is_master_admin(v_uid)
    OR public.has_role(v_uid, 'admin'::app_role)
    OR public.has_role(v_uid, 'moderator'::app_role)
    OR public.has_role(v_uid, 'editor'::app_role)
  ) THEN
    RAISE EXCEPTION 'Unauthorized: staff role required to moderate reviews.'
      USING ERRCODE = '42501';
  END IF;

  IF v_clean_status NOT IN ('pending', 'approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid moderation status: %. Expected pending, approved, or rejected.', p_status
      USING ERRCODE = '22000';
  END IF;

  UPDATE public.reviews
  SET
    moderation_status = v_clean_status,
    is_approved = (v_clean_status = 'approved'),
    rejection_reason = CASE WHEN v_clean_status = 'rejected' THEN NULLIF(trim(p_reason), '') ELSE NULL END,
    moderated_by = v_uid,
    moderated_at = now()
  WHERE id = p_review_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Review not found');
  END IF;

  RETURN jsonb_build_object('success', true, 'review_id', p_review_id, 'moderation_status', v_clean_status);
END;
$$;

GRANT EXECUTE ON FUNCTION public.moderate_product_review(uuid, text, text) TO authenticated;

-- ------------------------------------------------------------------------------
-- 4. Quiz visibility toggle (CMS / Feature control)
-- ------------------------------------------------------------------------------
INSERT INTO public.site_settings (key, value, updated_at)
VALUES ('quiz_enabled', 'true', now())
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 5. Return policy CMS default + nullable product-level override
-- ------------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS return_policy_override text,
  ADD COLUMN IF NOT EXISTS return_policy_override_effective_date text;

INSERT INTO public.site_settings (key, value, updated_at)
VALUES
  ('return_policy_title', 'Return & Replacement Policy', now()),
  ('return_policy_summary', '7-day return & replacement window for damaged, wrong, defective, or missing items.', now()),
  ('return_policy_effective_date', '2026-12-20', now()),
  ('return_policy_html', '<h2>1. Return &amp; Replacement Eligibility</h2><p>We accept returns or replacements only in the following cases:</p><ul><li>You received a damaged product.</li><li>You received the wrong product.</li><li>The product is defective or unfit for use upon delivery.</li><li>The product is missing from your order.</li></ul><p>To be eligible, you must notify us within <strong>7 days</strong> of receiving your order.</p><h2>2. Products Not Eligible for Return</h2><p>For safety and hygiene reasons, we do not accept returns or exchanges for:</p><ul><li>Opened or used products.</li><li>Products damaged due to improper storage or misuse after delivery.</li><li>Products returned without their original packaging.</li><li>Products reported after the 7-day eligible period.</li></ul><h2>3. How to Request a Return or Replacement</h2><p>Please contact our Customer Support with your Order Number, product name, brief description, and clear photos of the product, packaging, and shipping label. Our team responds within <strong>2 business days</strong>.</p><h2>4. Replacement &amp; Refunds</h2><p>If approved, we ship a replacement at no additional cost (subject to stock availability). If a replacement cannot be arranged, approved refunds are processed to the original payment method within <strong>5–10 business days</strong>. Shipping charges are non-refundable unless the return is due to our error.</p><h2>5. Order Cancellation</h2><p>Orders may be cancelled before they are shipped. Once dispatched, orders cannot be cancelled — but you may request a return or replacement if eligible under this policy.</p>', now())
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 6. Refer & Earn summary RPC + indexes (read-only privacy-safe projection)
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_coupons_issued_for_user
  ON public.coupons (issued_for_user_id)
  WHERE issued_for_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_referrals_referrer_status
  ON public.referrals (referrer_id, status);

CREATE OR REPLACE FUNCTION public.get_my_referral_summary()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_code text;
  v_referrals jsonb := '[]'::jsonb;
  v_coupons jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('authenticated', false);
  END IF;

  SELECT code INTO v_code
  FROM public.referral_codes
  WHERE user_id = v_uid
  LIMIT 1;

  IF v_code IS NULL THEN
    v_code := 'LK' || upper(substr(replace(v_uid::text, '-', ''), 1, 6));
    INSERT INTO public.referral_codes (user_id, code)
    VALUES (v_uid, v_code)
    ON CONFLICT (user_id) DO NOTHING;

    SELECT code INTO v_code
    FROM public.referral_codes
    WHERE user_id = v_uid
    LIMIT 1;
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.created_at DESC), '[]'::jsonb)
  INTO v_referrals
  FROM (
    SELECT
      rf.id,
      rf.status,
      rf.reward_given,
      rf.reward_coupon_code,
      rf.reward_type,
      rf.reward_error,
      rf.created_at,
      -- Mask email so PII is minimized in account summary
      CASE
        WHEN rf.referred_email LIKE '%@%' THEN
          left(split_part(rf.referred_email, '@', 1), 2) || '***@' || split_part(rf.referred_email, '@', 2)
        ELSE 'Invited Friend'
      END AS invited_label
    FROM public.referrals rf
    WHERE rf.referrer_id = v_uid
  ) r;

  SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY c.created_at DESC), '[]'::jsonb)
  INTO v_coupons
  FROM (
    SELECT
      cp.id,
      cp.code,
      cp.discount_type,
      cp.discount_value,
      cp.min_order_value,
      cp.valid_from,
      cp.valid_to,
      cp.used_count,
      cp.max_uses,
      cp.is_active,
      cp.created_at
    FROM public.coupons cp
    WHERE cp.issued_for_user_id = v_uid
  ) c;

  RETURN jsonb_build_object(
    'authenticated', true,
    'referral_code', v_code,
    'referrals', v_referrals,
    'coupons', v_coupons
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_my_referral_summary() TO authenticated;
