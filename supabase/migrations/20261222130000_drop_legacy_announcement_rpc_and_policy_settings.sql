-- ==============================================================================
-- Migration: Drop Legacy save_announcement_display_settings Overload & Policy Settings
--
-- Forward-only, idempotent migration.
-- 1. Removes the legacy 3-arg save_announcement_display_settings overload so
--    only the canonical 5-arg function exists in public schema.
-- 2. Seeds editable effective dates & damage reporting window for Shipping &
--    Terms policy pages (aligning Shipping damage window to 7 days / GMC).
-- ==============================================================================

DROP FUNCTION IF EXISTS public.save_announcement_display_settings(text, integer, text);

INSERT INTO public.site_settings (key, value, updated_at)
VALUES
  ('shipping_policy_effective_date', '2026-12-22', now()),
  ('shipping_policy_damage_window', '7 days', now()),
  ('terms_effective_date', '2026-12-22', now())
ON CONFLICT (key) DO NOTHING;
