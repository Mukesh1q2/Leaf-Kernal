-- ==============================================================================
-- Migration: Checkout Idempotency, Atomic Order Setup & Stock Reservations
-- Fixes:
--   1. Prevents orphaned pending orders or deducted loyalty points on Razorpay API failure
--   2. Adds idempotency keys on orders for safe retry / duplicate-click handling
--   3. Adds 15-minute atomic stock_reservations during Razorpay payment window
--   4. Synchronizes reservations on order confirmation & cancellation/refund
-- ==============================================================================

-- 1. Add idempotency key to public.orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS checkout_idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_user_idempotency
  ON public.orders (user_id, checkout_idempotency_key)
  WHERE checkout_idempotency_key IS NOT NULL;

-- 2. Stock reservations table (holds stock during active payment window)
CREATE TABLE IF NOT EXISTS public.stock_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  quantity INT NOT NULL CHECK (quantity > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'consumed', 'released')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_reservations_active_prod
  ON public.stock_reservations (product_id, status, expires_at)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_stock_reservations_order
  ON public.stock_reservations (order_id);

ALTER TABLE public.stock_reservations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own stock reservations" ON public.stock_reservations;
CREATE POLICY "Users can view own stock reservations"
ON public.stock_reservations FOR SELECT
TO authenticated
USING (auth.uid() = user_id OR public.has_cms_access(auth.uid()));

-- 3. Update handle_order_inventory_sync() to consume/release stock_reservations cleanly
CREATE OR REPLACE FUNCTION public.handle_order_inventory_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item record;
  v_curr_stock int;
  v_prod_name text;
BEGIN
  -- A. Order Confirmation: deduct stock exactly once & consume active reservations
  IF NEW.status IN ('confirmed', 'shipped', 'delivered') AND (OLD.stock_deducted IS NULL OR NOT OLD.stock_deducted) THEN
    FOR v_item IN (
      SELECT product_id, quantity, product_name
      FROM public.order_items
      WHERE order_id = NEW.id
    ) LOOP
      IF v_item.product_id IS NOT NULL THEN
        SELECT stock_quantity, name INTO v_curr_stock, v_prod_name
        FROM public.products
        WHERE id = v_item.product_id
        FOR UPDATE;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Ordered product % not found in catalog.', v_item.product_id
            USING ERRCODE = 'P0002';
        END IF;

        IF v_curr_stock < v_item.quantity THEN
          RAISE EXCEPTION 'Insufficient stock for product "%" (Available: %, Requested: %)',
            COALESCE(v_prod_name, v_item.product_name), v_curr_stock, v_item.quantity
            USING ERRCODE = '22003';
        END IF;

        PERFORM set_config('leaf.stock_reason', 'order_placed', true);
        PERFORM set_config('leaf.stock_notes', 'Order confirmed: #' || NEW.id, true);

        UPDATE public.products
        SET stock_quantity = stock_quantity - v_item.quantity,
            updated_at = now()
        WHERE id = v_item.product_id;
      END IF;
    END LOOP;

    UPDATE public.stock_reservations
    SET status = 'consumed'
    WHERE order_id = NEW.id AND status = 'active';

    NEW.stock_deducted := true;

  -- B. Order Cancellation / Refund: restore stock only if previously deducted, and release active reservations
  ELSIF NEW.status IN ('cancelled', 'refunded') THEN
    UPDATE public.stock_reservations
    SET status = 'released'
    WHERE order_id = NEW.id AND status = 'active';

    IF OLD.stock_deducted IS TRUE THEN
      FOR v_item IN (
        SELECT product_id, quantity
        FROM public.order_items
        WHERE order_id = NEW.id
      ) LOOP
        IF v_item.product_id IS NOT NULL THEN
          SELECT stock_quantity INTO v_curr_stock
          FROM public.products
          WHERE id = v_item.product_id
          FOR UPDATE;

          IF FOUND THEN
            PERFORM set_config('leaf.stock_reason', 'order_cancelled', true);
            PERFORM set_config('leaf.stock_notes', 'Order cancelled/refunded: #' || NEW.id, true);

            UPDATE public.products
            SET stock_quantity = stock_quantity + v_item.quantity,
                updated_at = now()
            WHERE id = v_item.product_id;
          END IF;
        END IF;
      END LOOP;

      NEW.stock_deducted := false;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 4. Atomic pending order creation + loyalty redemption + stock reservation RPC (service_role only)
CREATE OR REPLACE FUNCTION public.create_checkout_order_atomic(
  p_order_id uuid,
  p_user_id uuid,
  p_idempotency_key text,
  p_razorpay_order_id text,
  p_subtotal numeric,
  p_shipping numeric,
  p_total numeric,
  p_loyalty_points int,
  p_loyalty_discount numeric,
  p_coupon_discount numeric,
  p_coupon_code text,
  p_coupon_id uuid,
  p_discount numeric,
  p_address_snapshot jsonb,
  p_items jsonb,
  p_reservation_ttl_minutes int DEFAULT 15
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_item jsonb;
  v_prod record;
  v_prod_id uuid;
  v_req_qty int;
  v_reserved_other int;
  v_avail_stock int;
  v_user_balance int;
  v_expires_at timestamptz := now() + make_interval(mins => GREATEST(1, COALESCE(p_reservation_ttl_minutes, 15)));
  v_agg_item record;
BEGIN
  -- Expire stale reservations globally and release earlier pending reservations for this user
  UPDATE public.stock_reservations
  SET status = 'released'
  WHERE status = 'active'
    AND (expires_at <= now() OR (user_id = p_user_id AND order_id <> p_order_id));

  -- Aggregate quantities per distinct product_id and validate stock under FOR UPDATE lock
  FOR v_agg_item IN (
    SELECT
      (elem->>'product_id')::uuid AS product_id,
      MAX(elem->>'product_name') AS product_name,
      SUM((elem->>'quantity')::int)::int AS total_qty
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::uuid
    ORDER BY (elem->>'product_id')::uuid
  ) LOOP
    v_prod_id := v_agg_item.product_id;
    v_req_qty := v_agg_item.total_qty;

    SELECT id, name, stock_quantity, is_active
    INTO v_prod
    FROM public.products
    WHERE id = v_prod_id
    FOR UPDATE;

    IF NOT FOUND OR NOT COALESCE(v_prod.is_active, false) THEN
      RAISE EXCEPTION 'Product "%" is currently unavailable.', COALESCE(v_agg_item.product_name, v_prod_id::text)
        USING ERRCODE = 'P0002';
    END IF;

    SELECT COALESCE(SUM(quantity), 0)::int
    INTO v_reserved_other
    FROM public.stock_reservations
    WHERE product_id = v_prod_id
      AND status = 'active'
      AND expires_at > now()
      AND order_id <> p_order_id;

    v_avail_stock := GREATEST(0, COALESCE(v_prod.stock_quantity, 0) - v_reserved_other);
    IF v_avail_stock < v_req_qty THEN
      IF v_avail_stock <= 0 THEN
        RAISE EXCEPTION '"%" is out of stock (or temporarily reserved in another active checkout).', v_prod.name
          USING ERRCODE = '22003';
      ELSE
        RAISE EXCEPTION 'Only % unit(s) of "%" currently available (requested %).', v_avail_stock, v_prod.name, v_req_qty
          USING ERRCODE = '22003';
      END IF;
    END IF;
  END LOOP;

  -- Verify loyalty balance atomically before creating order
  IF COALESCE(p_loyalty_points, 0) > 0 THEN
    SELECT COALESCE(total_points, 0)::int
    INTO v_user_balance
    FROM public.loyalty_balances
    WHERE user_id = p_user_id;

    IF COALESCE(v_user_balance, 0) < p_loyalty_points THEN
      RAISE EXCEPTION 'Insufficient loyalty points balance for redemption.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO public.orders (
    id,
    user_id,
    subtotal,
    shipping,
    total,
    status,
    stripe_session_id,
    checkout_idempotency_key,
    loyalty_points_redeemed,
    loyalty_discount,
    coupon_discount,
    coupon_code,
    coupon_id,
    discount,
    address_snapshot
  ) VALUES (
    p_order_id,
    p_user_id,
    p_subtotal,
    p_shipping,
    p_total,
    'pending',
    p_razorpay_order_id,
    NULLIF(TRIM(COALESCE(p_idempotency_key, '')), ''),
    COALESCE(p_loyalty_points, 0),
    COALESCE(p_loyalty_discount, 0),
    COALESCE(p_coupon_discount, 0),
    p_coupon_code,
    p_coupon_id,
    COALESCE(p_discount, 0),
    p_address_snapshot
  );

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    INSERT INTO public.order_items (
      order_id,
      product_id,
      product_name,
      product_image,
      price,
      quantity,
      bundle_id,
      bundle_name
    ) VALUES (
      p_order_id,
      (v_item->>'product_id')::uuid,
      v_item->>'product_name',
      NULLIF(v_item->>'product_image', ''),
      (v_item->>'price')::numeric,
      (v_item->>'quantity')::int,
      NULLIF(v_item->>'bundle_id', '')::uuid,
      NULLIF(v_item->>'bundle_name', '')
    );
  END LOOP;

  IF COALESCE(p_loyalty_points, 0) > 0 THEN
    INSERT INTO public.loyalty_points (
      user_id,
      points,
      type,
      order_id,
      description
    ) VALUES (
      p_user_id,
      -p_loyalty_points,
      'redeem',
      p_order_id,
      'Redeemed at checkout'
    );
  END IF;

  FOR v_agg_item IN (
    SELECT
      (elem->>'product_id')::uuid AS product_id,
      SUM((elem->>'quantity')::int)::int AS total_qty
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::uuid
  ) LOOP
    INSERT INTO public.stock_reservations (
      order_id,
      product_id,
      user_id,
      quantity,
      status,
      expires_at
    ) VALUES (
      p_order_id,
      v_agg_item.product_id,
      p_user_id,
      v_agg_item.total_qty,
      'active',
      v_expires_at
    );
  END LOOP;

  RETURN p_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_checkout_order_atomic(uuid, uuid, text, text, numeric, numeric, numeric, int, numeric, numeric, text, uuid, numeric, jsonb, jsonb, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_checkout_order_atomic(uuid, uuid, text, text, numeric, numeric, numeric, int, numeric, numeric, text, uuid, numeric, jsonb, jsonb, int) TO service_role;

-- 5. Safe pending order release & loyalty point restoration RPC (for dismissed/cancelled pending checkouts)
CREATE OR REPLACE FUNCTION public.release_pending_checkout(
  p_order_id uuid,
  p_user_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_already_refunded boolean;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_order.status <> 'pending' THEN
    RETURN false;
  END IF;

  UPDATE public.stock_reservations
  SET status = 'released'
  WHERE order_id = p_order_id AND status = 'active';

  UPDATE public.orders
  SET status = 'cancelled'
  WHERE id = p_order_id AND status = 'pending';

  IF COALESCE(v_order.loyalty_points_redeemed, 0) > 0 THEN
    SELECT EXISTS (
      SELECT 1 FROM public.loyalty_points
      WHERE order_id = p_order_id AND type = 'adjust' AND points > 0
    ) INTO v_already_refunded;

    IF NOT v_already_refunded THEN
      INSERT INTO public.loyalty_points (
        user_id,
        points,
        type,
        order_id,
        description
      ) VALUES (
        p_user_id,
        v_order.loyalty_points_redeemed,
        'adjust',
        p_order_id,
        'Restored loyalty points for abandoned checkout'
      );
    END IF;
  END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.release_pending_checkout(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_pending_checkout(uuid, uuid) TO service_role;

-- 6. Server-callable helper to read available stock minus active reservations
CREATE OR REPLACE FUNCTION public.get_reserved_stock_for_products(
  p_product_ids uuid[],
  p_exclude_order_id uuid DEFAULT NULL
)
RETURNS TABLE (product_id uuid, reserved_qty int)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT sr.product_id, COALESCE(SUM(sr.quantity), 0)::int AS reserved_qty
  FROM public.stock_reservations sr
  WHERE sr.product_id = ANY(p_product_ids)
    AND sr.status = 'active'
    AND sr.expires_at > now()
    AND (p_exclude_order_id IS NULL OR sr.order_id <> p_exclude_order_id)
  GROUP BY sr.product_id;
$$;

REVOKE ALL ON FUNCTION public.get_reserved_stock_for_products(uuid[], uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_reserved_stock_for_products(uuid[], uuid) TO service_role;
