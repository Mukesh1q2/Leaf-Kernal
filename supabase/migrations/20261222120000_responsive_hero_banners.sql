-- ==============================================================================
-- Migration: Responsive Hero Banners (Device Images, Focal Points & Carousel Settings)
-- Branch: codex/responsive-hero-banners
--
-- Forward-only, idempotent migration. Does NOT overwrite existing banner rows
-- or weaken existing RLS policies on public.banners.
-- ==============================================================================

-- 1. Device-specific image URLs (existing image_url remains the Desktop / primary image)
ALTER TABLE public.banners
  ADD COLUMN IF NOT EXISTS tablet_image_url text,
  ADD COLUMN IF NOT EXISTS mobile_image_url text;

-- 2. Per-device focal point coordinates (0..100% for CSS object-position)
ALTER TABLE public.banners
  ADD COLUMN IF NOT EXISTS desktop_focal_x integer NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS desktop_focal_y integer NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS tablet_focal_x integer NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS tablet_focal_y integer NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS mobile_focal_x integer NOT NULL DEFAULT 50,
  ADD COLUMN IF NOT EXISTS mobile_focal_y integer NOT NULL DEFAULT 50;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'banners_desktop_focal_x_check') THEN
    ALTER TABLE public.banners ADD CONSTRAINT banners_desktop_focal_x_check CHECK (desktop_focal_x BETWEEN 0 AND 100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'banners_desktop_focal_y_check') THEN
    ALTER TABLE public.banners ADD CONSTRAINT banners_desktop_focal_y_check CHECK (desktop_focal_y BETWEEN 0 AND 100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'banners_tablet_focal_x_check') THEN
    ALTER TABLE public.banners ADD CONSTRAINT banners_tablet_focal_x_check CHECK (tablet_focal_x BETWEEN 0 AND 100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'banners_tablet_focal_y_check') THEN
    ALTER TABLE public.banners ADD CONSTRAINT banners_tablet_focal_y_check CHECK (tablet_focal_y BETWEEN 0 AND 100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'banners_mobile_focal_x_check') THEN
    ALTER TABLE public.banners ADD CONSTRAINT banners_mobile_focal_x_check CHECK (mobile_focal_x BETWEEN 0 AND 100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'banners_mobile_focal_y_check') THEN
    ALTER TABLE public.banners ADD CONSTRAINT banners_mobile_focal_y_check CHECK (mobile_focal_y BETWEEN 0 AND 100);
  END IF;
END $$;

-- 3. Hero carousel autoplay & rotation interval settings (no max banner count cap)
INSERT INTO public.site_settings (key, value, updated_at)
VALUES
  ('hero_carousel_autoplay_enabled', 'true', now()),
  ('hero_carousel_interval_seconds', '6', now())
ON CONFLICT (key) DO NOTHING;

-- 4. Role-checked RPC for saving hero carousel settings
CREATE OR REPLACE FUNCTION public.save_hero_carousel_settings(
  p_autoplay_enabled boolean,
  p_interval_seconds integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_interval integer;
BEGIN
  IF v_uid IS NULL OR NOT (
    public.is_master_admin(v_uid)
    OR public.has_role(v_uid, 'admin'::app_role)
    OR public.has_role(v_uid, 'editor'::app_role)
    OR public.has_role(v_uid, 'content_manager'::app_role)
  ) THEN
    RAISE EXCEPTION 'Unauthorized: banner management role required to update hero carousel settings.'
      USING ERRCODE = '42501';
  END IF;

  IF p_interval_seconds IS NULL OR p_interval_seconds < 3 OR p_interval_seconds > 30 THEN
    RAISE EXCEPTION 'Rotation interval must be between 3 and 30 seconds.'
      USING ERRCODE = '22023';
  END IF;

  v_interval := p_interval_seconds;

  INSERT INTO public.site_settings (key, value, updated_at)
  VALUES
    ('hero_carousel_autoplay_enabled', CASE WHEN COALESCE(p_autoplay_enabled, true) THEN 'true' ELSE 'false' END, now()),
    ('hero_carousel_interval_seconds', v_interval::text, now())
  ON CONFLICT (key) DO UPDATE SET
    value = EXCLUDED.value,
    updated_at = now();

  RETURN jsonb_build_object(
    'success', true,
    'autoplay_enabled', COALESCE(p_autoplay_enabled, true),
    'interval_seconds', v_interval
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.save_hero_carousel_settings(boolean, integer) TO authenticated;
