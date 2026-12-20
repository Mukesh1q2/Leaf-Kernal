-- ==============================================================================
-- Migration: Fix service_role detection in validate_order_status_transition()
--
-- Root cause (order #FC095FE4, 2026-12-20):
--   validate_order_status_transition() only inspected
--     current_setting('request.jwt.claim.role', true)
--   which is empty/NULL on newer Supabase secret API keys (sb_secret_...) or
--   when PostgREST populates `request.jwt.claims` JSON / `auth.role()` instead.
--   That caused verified Razorpay payments to fail confirmation AND triggered
--   an erroneous stock-conflict auto-refund whose own UPDATE to 'refunded'
--   also failed the same check.
--
-- Fix:
--   Check request.jwt.claim.role, request.jwt.claims->>'role', auth.role(),
--   current_setting('role', true), and current_user.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.validate_order_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_claims_json jsonb := '{}'::jsonb;
  v_jwt_role text := '';
  v_is_service_role boolean := false;
  v_has_tracking boolean := false;
  v_sync_delivery_override boolean := COALESCE(current_setting('app.internal_delivery_sync', true), '') = 'true';
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  BEGIN
    v_claims_json := COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
  EXCEPTION WHEN OTHERS THEN
    v_claims_json := '{}'::jsonb;
  END;

  v_jwt_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(v_claims_json->>'role', ''),
    NULLIF(auth.role(), ''),
    NULLIF(current_setting('role', true), ''),
    ''
  );

  v_is_service_role := (v_jwt_role = 'service_role') OR (current_user = 'service_role');

  IF OLD.status IN ('cancelled', 'refunded') THEN
    RAISE EXCEPTION 'Orders in terminal status "%" cannot transition to "%".', OLD.status, NEW.status
      USING ERRCODE = '22000';
  END IF;

  IF OLD.status = 'pending' THEN
    IF NEW.status NOT IN ('confirmed', 'cancelled', 'refunded') THEN
      RAISE EXCEPTION 'Invalid order status transition from pending to %. Pending orders cannot jump straight to fulfillment.', NEW.status
        USING ERRCODE = '22000';
    END IF;
    IF NEW.status = 'confirmed' AND NOT v_is_service_role THEN
      RAISE EXCEPTION 'Orders can only be marked confirmed after server-side payment verification.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'refunded' AND (NOT v_is_service_role OR COALESCE(NEW.stripe_session_id, '') NOT LIKE 'pay_%') THEN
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

  IF NEW.status = 'refunded' AND NOT v_is_service_role THEN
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
