-- ==============================================================================
-- Migration: Bigship Order Automation Columns, Settings, & Feature Flag Updates
-- ==============================================================================

-- 1. Extend public.deliveries with Bigship automation metadata & failure tracking
ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS bigship_order_id TEXT,
  ADD COLUMN IF NOT EXISTS bigship_courier_id INTEGER,
  ADD COLUMN IF NOT EXISTS bigship_rate NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS bigship_sync_status TEXT NOT NULL DEFAULT 'not_pushed',
  ADD COLUMN IF NOT EXISTS bigship_error TEXT,
  ADD COLUMN IF NOT EXISTS bigship_booked_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_deliveries_bigship_order_id
  ON public.deliveries (bigship_order_id)
  WHERE bigship_order_id IS NOT NULL;

-- 2. Default Bigship automation configuration in site_settings (admin-only keys)
INSERT INTO public.site_settings (key, value)
VALUES
  ('bigship_auto_dispatch', 'true'),
  ('bigship_courier_mode', 'ekart_cheapest'),
  ('bigship_package_weight_kg', '0.5'),
  ('bigship_package_length_cm', '15'),
  ('bigship_package_breadth_cm', '12'),
  ('bigship_package_height_cm', '8'),
  ('bigship_risk_type_id', '2')
ON CONFLICT (key) DO NOTHING;

-- 3. Align Feature Controls integration rows with real deployed capabilities
--    - razorpay_refunds: Webhook signature verification, refund.processed/payment.refunded
--      handler, and server-side Razorpay Refunds API + audit columns are live.
--    - delhivery_tracking: Repurposed cleanly for Bigship Automated Shipping & Ekart
--      since deliveries run through Bigship aggregator (https://api.bigship.direct).
UPDATE public.feature_flags
SET
  is_configured = true,
  is_enabled = true,
  missing_dependency = NULL,
  description = 'Automated Razorpay Refunds API execution, refund.processed / payment.refunded webhook ingestion with HMAC-SHA256 verification, and refund audit fields on orders.',
  updated_at = now(),
  updated_by_email = 'system'
WHERE key = 'razorpay_refunds';

UPDATE public.feature_flags
SET
  name = 'Bigship Automated Shipping & Ekart Tracking',
  description = 'Automatically push paid orders to Bigship, select cheapest Ekart rate, generate AWB & shipping label, and sync live courier tracking checkpoints.',
  missing_dependency = 'Requires BIGSHIP_USERNAME, BIGSHIP_PASSWORD, and BIGSHIP_ACCESS_KEY Edge Function secrets (plus active Bigship pickup warehouse & wallet balance).',
  updated_at = now(),
  updated_by_email = 'system'
WHERE key = 'delhivery_tracking';
