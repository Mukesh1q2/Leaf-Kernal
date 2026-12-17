-- ==============================================================================
-- Migration: Audit Follow-Up Cleanup (Pincode Check Pause, Footer Duplicate FAQ
--            Removal, Combo Copy Alignment, & Test Placeholder Cleanup)
-- ==============================================================================

-- 1. Pause automated pincode verification check per owner request without deleting
--    any of the 494 saved serviceable_pincodes overrides
INSERT INTO public.site_settings (key, value, updated_at)
VALUES ('pincode_check_enabled', 'false', now())
ON CONFLICT (key) DO UPDATE SET
  value = EXCLUDED.value,
  updated_at = now();

-- 2. Deactivate duplicate FAQs link in footer_company (FAQs stays under footer_support)
UPDATE public.navigation_items
SET is_active = false, updated_at = now()
WHERE location = 'footer_company'
  AND url = '/faq';

-- 3. Align THE POWERHOUSE bundle title and copy with its actual 4-item contents (₹1,063 standard -> ₹999 combo)
--    without altering SKU contents, bundle_price, or slug
UPDATE public.product_bundles
SET
  name = 'THE POWERHOUSE 4-PACK COMBO',
  description = E'Why settle for one when you get four daily essentials together!\n\nThis 4-item superfood combo pairs Moringa Powder, Ashwagandha Root Capsules, Wheatgrass Powder, and Jumbo Phool Makhana to support daily nourishment, energy, and mindful snacking.\n\n• Moringa Powder 200g — Daily vitamins, iron, calcium, and antioxidants.\n• Ashwagandha Powder Capsules — Stress resilience, calm, and evening recovery.\n• Wheatgrass Powder 200g — Chlorophyll and green plant nutrition.\n• Jumbo Phool Makhana 200g — Clean, light-roasted superfood snacking.',
  updated_at = now()
WHERE slug = 'the-powerhouse-trio'
  AND upper(trim(name)) = 'THE POWERHOUSE TRIO';

-- 4. Clear stale "New Launch" badge across existing products so badges remain meaningful
UPDATE public.products
SET badge = NULL, updated_at = now()
WHERE lower(trim(COALESCE(badge, ''))) = 'new launch';

-- 5. Clean up inactive test placeholder bundle 'abcde' only if unreferenced in carts or order history
DELETE FROM public.bundle_items
WHERE bundle_id IN (
  SELECT b.id
  FROM public.product_bundles b
  WHERE b.slug = 'abcde'
    AND lower(trim(b.name)) = 'abcde'
    AND b.is_active = false
    AND NOT EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.bundle_id = b.id)
    AND NOT EXISTS (SELECT 1 FROM public.cart_bundles cb WHERE cb.bundle_id = b.id)
);

DELETE FROM public.product_bundles b
WHERE b.slug = 'abcde'
  AND lower(trim(b.name)) = 'abcde'
  AND b.is_active = false
  AND NOT EXISTS (SELECT 1 FROM public.order_items oi WHERE oi.bundle_id = b.id)
  AND NOT EXISTS (SELECT 1 FROM public.cart_bundles cb WHERE cb.bundle_id = b.id);

-- 6. Deactivate expired test placeholder banners so Admin -> Banners lists them cleanly as Inactive
UPDATE public.banners
SET is_active = false, updated_at = now()
WHERE upper(trim(title)) IN ('NEW NEW', 'ABCD')
  AND is_active = true
  AND ends_at IS NOT NULL
  AND ends_at < now();
