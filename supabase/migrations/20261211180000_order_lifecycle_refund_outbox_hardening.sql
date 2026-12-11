-- ==============================================================================
-- Migration: Order Lifecycle State Machine, Server-Side Refunds, Tracking
--            Enforcement, Durable Email Outbox, and Server-Side Search RPC
-- ==============================================================================

-- 1. Refund audit columns on public.orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS refund_id TEXT,
  ADD COLUMN IF NOT EXISTS refund_amount NUMERIC,
  ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refund_reason TEXT;

-- 2. Strict server-side state machine & tracking requirement trigger on orders
CREATE OR REPLACE FUNCTION public.validate_order_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_jwt_role text;
  v_has_tracking boolean := false;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  v_jwt_role := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    CASE WHEN auth.uid() IS NULL THEN 'service_role' ELSE 'authenticated' END
  );

  -- Terminal states cannot transition
  IF OLD.status IN ('cancelled', 'refunded') THEN
    RAISE EXCEPTION 'Invalid order status transition from terminal status % to %.', OLD.status, NEW.status
      USING ERRCODE = '22000';
  END IF;

  -- Enforce strict allowed state transitions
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
    IF NEW.status NOT IN ('shipped', 'cancelled', 'refunded') THEN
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

  -- Refunds must be processed via server-side payment-provider operation (service_role)
  IF NEW.status = 'refunded' AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Refunds must be executed via server-side payment gateway integration.'
      USING ERRCODE = '42501';
  END IF;

  -- Shipping requires non-empty tracking number & carrier on deliveries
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

DROP TRIGGER IF EXISTS trg_validate_order_status_transition ON public.orders;
CREATE TRIGGER trg_validate_order_status_transition
BEFORE UPDATE OF status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.validate_order_status_transition();

-- 3. Enforce delivery tracking before shipped & run order sync in AFTER trigger
CREATE OR REPLACE FUNCTION public.enforce_delivery_tracking_before_shipped()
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

  IF v_order_status IN ('cancelled', 'refunded') AND NEW.status IN ('shipped', 'out_for_delivery', 'delivered') THEN
    RAISE EXCEPTION 'Cannot set delivery status to % for a % order.', NEW.status, v_order_status
      USING ERRCODE = '22000';
  END IF;

  IF v_order_status = 'pending' AND NEW.status IN ('packed', 'shipped', 'out_for_delivery', 'delivered') THEN
    RAISE EXCEPTION 'Cannot advance fulfillment to % while payment is pending.', NEW.status
      USING ERRCODE = '22000';
  END IF;

  IF NEW.status IN ('shipped', 'out_for_delivery') THEN
    IF NULLIF(trim(NEW.tracking_id), '') IS NULL OR NULLIF(trim(NEW.carrier), '') IS NULL THEN
      RAISE EXCEPTION 'Tracking number and carrier are required when delivery status is %.', NEW.status
        USING ERRCODE = '22000';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_delivery_tracking_before_shipped ON public.deliveries;
CREATE TRIGGER trg_enforce_delivery_tracking_before_shipped
BEFORE INSERT OR UPDATE ON public.deliveries
FOR EACH ROW
EXECUTE FUNCTION public.enforce_delivery_tracking_before_shipped();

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

  IF NEW.status IN ('shipped', 'out_for_delivery') AND v_order_status = 'confirmed' THEN
    UPDATE public.orders
    SET status = 'shipped', updated_at = now()
    WHERE id = NEW.order_id;
  ELSIF NEW.status = 'delivered' AND v_order_status = 'shipped' THEN
    UPDATE public.orders
    SET status = 'delivered', updated_at = now()
    WHERE id = NEW.order_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_delivery_to_order_status ON public.deliveries;
CREATE TRIGGER trg_sync_delivery_to_order_status
AFTER INSERT OR UPDATE OF status ON public.deliveries
FOR EACH ROW
EXECUTE FUNCTION public.sync_delivery_to_order_status();

-- 4. Durable Outbox Enqueue on Order Lifecycle Status Changes
CREATE OR REPLACE FUNCTION public.enqueue_order_lifecycle_outbox()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_notif_type text;
  v_recipient text;
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  v_notif_type := CASE
    WHEN NEW.status = 'shipped' THEN 'customer_shipping_update'
    WHEN NEW.status = 'delivered' THEN 'customer_delivery_update'
    WHEN NEW.status = 'cancelled' AND OLD.status <> 'pending' THEN 'customer_cancellation'
    WHEN NEW.status = 'refunded' THEN 'customer_refund'
    ELSE NULL
  END;

  IF v_notif_type IS NULL THEN
    RETURN NEW;
  END IF;

  v_recipient := NULLIF(trim(COALESCE(NEW.address_snapshot->>'email', '')), '');
  IF v_recipient IS NULL AND NEW.user_id IS NOT NULL THEN
    SELECT NULLIF(trim(u.email), '') INTO v_recipient
    FROM auth.users u
    WHERE u.id = NEW.user_id;
  END IF;

  INSERT INTO public.order_email_dispatches (
    order_id,
    notification_type,
    recipient_email,
    status,
    provider,
    attempts,
    updated_at
  ) VALUES (
    NEW.id,
    v_notif_type,
    COALESCE(v_recipient, ''),
    'pending',
    'gmail_api',
    0,
    now()
  )
  ON CONFLICT (order_id, notification_type) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enqueue_order_lifecycle_outbox ON public.orders;
CREATE TRIGGER trg_enqueue_order_lifecycle_outbox
AFTER UPDATE OF status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.enqueue_order_lifecycle_outbox();

-- 5. Server-side search + deterministic pagination RPC for AdminOrders
CREATE OR REPLACE FUNCTION public.search_admin_orders(
  p_status text DEFAULT 'all',
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  user_id uuid,
  status text,
  subtotal numeric,
  discount numeric,
  loyalty_discount numeric,
  shipping numeric,
  total numeric,
  address_snapshot jsonb,
  stripe_session_id text,
  coupon_code text,
  created_at timestamptz,
  customer_email_status text,
  customer_email_sent_at timestamptz,
  customer_email_error text,
  admin_email_status text,
  admin_email_sent_at timestamptz,
  admin_email_error text,
  refund_id text,
  refund_amount numeric,
  refunded_at timestamptz,
  refund_reason text,
  delivery_carrier text,
  delivery_tracking_id text,
  delivery_status text,
  delivery_estimated_delivery text,
  email_dispatches jsonb,
  total_count bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_staff boolean;
  v_clean_search text;
  v_lim integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_off integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = auth.uid()
      AND ur.role IN ('admin', 'customer_support')
  ) INTO v_is_staff;

  IF NOT v_is_staff THEN
    RAISE EXCEPTION 'Insufficient permissions' USING ERRCODE = '42501';
  END IF;

  v_clean_search := NULLIF(trim(COALESCE(p_search, '')), '');

  RETURN QUERY
  SELECT
    o.id,
    o.user_id,
    o.status,
    o.subtotal,
    o.discount,
    o.loyalty_discount,
    o.shipping,
    o.total,
    o.address_snapshot,
    o.stripe_session_id,
    o.coupon_code,
    o.created_at,
    o.customer_email_status,
    o.customer_email_sent_at,
    o.customer_email_error,
    o.admin_email_status,
    o.admin_email_sent_at,
    o.admin_email_error,
    o.refund_id,
    o.refund_amount,
    o.refunded_at,
    o.refund_reason,
    d.carrier AS delivery_carrier,
    d.tracking_id AS delivery_tracking_id,
    d.status AS delivery_status,
    d.estimated_delivery::text AS delivery_estimated_delivery,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'notification_type', ed.notification_type,
          'status', ed.status,
          'error_message', ed.error_message,
          'sent_at', ed.sent_at,
          'attempts', ed.attempts,
          'recipient_email', ed.recipient_email
        )
        ORDER BY ed.updated_at DESC
      )
      FROM public.order_email_dispatches ed
      WHERE ed.order_id = o.id
    ), '[]'::jsonb) AS email_dispatches,
    COUNT(*) OVER() AS total_count
  FROM public.orders o
  LEFT JOIN public.deliveries d ON d.order_id = o.id
  WHERE (p_status IS NULL OR p_status = 'all' OR o.status = p_status)
    AND (
      v_clean_search IS NULL
      OR o.id::text ILIKE '%' || v_clean_search || '%'
      OR COALESCE(o.stripe_session_id, '') ILIKE '%' || v_clean_search || '%'
      OR COALESCE(o.refund_id, '') ILIKE '%' || v_clean_search || '%'
      OR COALESCE(o.address_snapshot->>'full_name', '') ILIKE '%' || v_clean_search || '%'
      OR COALESCE(o.address_snapshot->>'name', '') ILIKE '%' || v_clean_search || '%'
      OR COALESCE(o.address_snapshot->>'email', '') ILIKE '%' || v_clean_search || '%'
      OR COALESCE(o.address_snapshot->>'phone', '') ILIKE '%' || v_clean_search || '%'
      OR COALESCE(d.tracking_id, '') ILIKE '%' || v_clean_search || '%'
    )
  ORDER BY o.created_at DESC, o.id DESC
  LIMIT v_lim
  OFFSET v_off;
END;
$$;

REVOKE ALL ON FUNCTION public.search_admin_orders(text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_admin_orders(text, text, integer, integer) TO authenticated;
