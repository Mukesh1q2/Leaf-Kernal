-- ==============================================================================
-- Migration: Banner Display Mode, Image Fit, & Overlay Controls
--
-- Forward-only, idempotent migration. Existing banners preserve exact current
-- rendering via safe defaults ('photo_overlay', 'cover', true, 'medium').
-- ==============================================================================

ALTER TABLE public.banners
  ADD COLUMN IF NOT EXISTS display_mode text NOT NULL DEFAULT 'photo_overlay',
  ADD COLUMN IF NOT EXISTS image_fit text NOT NULL DEFAULT 'cover',
  ADD COLUMN IF NOT EXISTS show_overlay_text boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS overlay_strength text NOT NULL DEFAULT 'medium';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'banners_display_mode_check') THEN
    ALTER TABLE public.banners
      ADD CONSTRAINT banners_display_mode_check
      CHECK (display_mode IN ('photo_overlay', 'artwork'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'banners_image_fit_check') THEN
    ALTER TABLE public.banners
      ADD CONSTRAINT banners_image_fit_check
      CHECK (image_fit IN ('cover', 'contain'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'banners_overlay_strength_check') THEN
    ALTER TABLE public.banners
      ADD CONSTRAINT banners_overlay_strength_check
      CHECK (overlay_strength IN ('none', 'light', 'medium', 'dark'));
  END IF;
END $$;
