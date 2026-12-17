-- Clear stale "✨ New Launch" badges across existing products (emoji-safe ILIKE match)
UPDATE public.products
SET badge = NULL, updated_at = now()
WHERE COALESCE(badge, '') ILIKE '%new launch%';
