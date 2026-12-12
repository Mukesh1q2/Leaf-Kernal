-- ==============================================================================
-- Migration: Product Shipping Dimensions/Weights + Live Bigship Activation
-- ==============================================================================

-- 1. Add per-product shipping weight and dimensions for dynamic Bigship parcel sizing
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS weight_grams INTEGER NOT NULL DEFAULT 250,
  ADD COLUMN IF NOT EXISTS length_cm NUMERIC(6, 2) NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS width_cm NUMERIC(6, 2) NOT NULL DEFAULT 12,
  ADD COLUMN IF NOT EXISTS height_cm NUMERIC(6, 2) NOT NULL DEFAULT 8;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_shipping_dimensions_positive'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_shipping_dimensions_positive
      CHECK (weight_grams > 0 AND length_cm > 0 AND width_cm > 0 AND height_cm > 0);
  END IF;
END $$;

-- 2. Populate verified dimensions & weights for active UVEDIQ / Leaf & Kernel catalog
UPDATE public.products
SET
  length_cm = 20,
  width_cm = 10,
  height_cm = 25,
  weight_grams = 200
WHERE slug = 'uvediq-jumbo-phool-makhana-200g'
   OR id = '44444444-4444-4444-4444-444444444402';

UPDATE public.products
SET
  length_cm = 5,
  width_cm = 5,
  height_cm = 10,
  weight_grams = 100
WHERE slug = 'uvediq-ashwagandha-powder-capsules'
   OR id = '44444444-4444-4444-4444-444444444401';

UPDATE public.products
SET
  length_cm = 22,
  width_cm = 5,
  height_cm = 15,
  weight_grams = 200
WHERE slug = 'uvediq-moringa-powder-200g'
   OR id = '44444444-4444-4444-4444-444444444403';

UPDATE public.products
SET
  length_cm = 22,
  width_cm = 5,
  height_cm = 15,
  weight_grams = 200
WHERE slug = 'uvediq-wheatgrass-powder-200g'
   OR id = '44444444-4444-4444-4444-444444444404';

UPDATE public.products
SET
  length_cm = 22,
  width_cm = 15,
  height_cm = 15,
  weight_grams = 500
WHERE slug = 'powerhouse-trio-combo'
   OR id = '66e8b568-d853-4854-927c-3b1eb2e817d3';

-- 3. Set Sonakshi / Leaf And Kernel (Rohini Sec-15, ID 213035) as default Bigship pickup warehouse
INSERT INTO public.site_settings (key, value)
VALUES
  ('bigship_warehouse_id', '213035'),
  ('bigship_auto_dispatch', 'true'),
  ('bigship_courier_mode', 'ekart_cheapest')
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  updated_at = now();

-- 4. Enable Bigship Automated Shipping & Ekart Tracking in Feature Controls
UPDATE public.feature_flags
SET
  is_configured = true,
  is_enabled = true,
  missing_dependency = NULL,
  name = 'Bigship Automated Shipping & Ekart Tracking',
  description = 'Automatically push paid orders to Bigship (Warehouse #213035 Sonakshi, Rohini Delhi) with per-product parcel sizing, cheapest Ekart booking, label/manifest PDFs, and live tracking.',
  updated_at = now(),
  updated_by_email = 'system'
WHERE key = 'delhivery_tracking';
