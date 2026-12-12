-- ==============================================================================
-- Migration: Auth Trigger Hardening, Multi-Announcement Support, Contact Inquiry
--            Dispatch & Reply Tracking, CMS Navigation Menu, Newsletter Lifecycle,
--            and Versioned Quiz CMS
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Harden award_signup_bonus() against invalid/empty loyalty_signup_bonus text
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.award_signup_bonus()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw text;
  v_bonus int := 0;
BEGIN
  SELECT NULLIF(trim(value), '') INTO v_raw
  FROM public.site_settings
  WHERE key = 'loyalty_signup_bonus';

  IF v_raw IS NOT NULL AND v_raw ~ '^[0-9]+$' THEN
    v_bonus := v_raw::int;
  ELSE
    v_bonus := 0;
  END IF;

  IF COALESCE(v_bonus, 0) > 0 THEN
    INSERT INTO public.loyalty_points (user_id, points, type, description)
    VALUES (NEW.user_id, v_bonus, 'earn', 'Welcome bonus 🎁');
  END IF;

  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 2. Extend public.announcements for multi-message ordering & coupon code parity
-- ------------------------------------------------------------------------------
ALTER TABLE public.announcements
  ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS link_url TEXT,
  ADD COLUMN IF NOT EXISTS link_label TEXT,
  ADD COLUMN IF NOT EXISTS selected_coupon_code TEXT;

CREATE INDEX IF NOT EXISTS idx_announcements_active_priority
  ON public.announcements (is_enabled, status, priority DESC, sort_order ASC, updated_at DESC);

-- ------------------------------------------------------------------------------
-- 3. Harden public.contact_inquiries with phone, email outbox status & reply audit
-- ------------------------------------------------------------------------------
ALTER TABLE public.contact_inquiries
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS email_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS email_error TEXT,
  ADD COLUMN IF NOT EXISTS admin_notified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_replied_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_reply_message TEXT,
  ADD COLUMN IF NOT EXISTS reply_count INTEGER NOT NULL DEFAULT 0;

UPDATE public.contact_inquiries
SET status = 'new'
WHERE status NOT IN ('new', 'in_progress', 'resolved');

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contact_inquiries_status_check') THEN
    ALTER TABLE public.contact_inquiries
      ADD CONSTRAINT contact_inquiries_status_check
      CHECK (status IN ('new', 'in_progress', 'resolved'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contact_inquiries_email_status_check') THEN
    ALTER TABLE public.contact_inquiries
      ADD CONSTRAINT contact_inquiries_email_status_check
      CHECK (email_status IN ('pending', 'sent', 'partial', 'failed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_contact_inquiries_created_at
  ON public.contact_inquiries (created_at DESC, id DESC);

DROP POLICY IF EXISTS "Anyone can submit contact form" ON public.contact_inquiries;
CREATE POLICY "Anyone can submit contact form"
  ON public.contact_inquiries
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    status = 'new'
    AND email_status = 'pending'
    AND length(trim(name)) BETWEEN 1 AND 120
    AND length(trim(email)) BETWEEN 3 AND 254
    AND length(trim(subject)) BETWEEN 1 AND 200
    AND length(trim(message)) BETWEEN 1 AND 5000
  );

-- ------------------------------------------------------------------------------
-- 4. CMS-Controlled Navigation Menu (public.navigation_items)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.navigation_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  location TEXT NOT NULL CHECK (location IN ('header', 'mobile_drawer', 'footer_company', 'footer_support')),
  parent_id UUID REFERENCES public.navigation_items(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  url TEXT NOT NULL,
  is_external BOOLEAN NOT NULL DEFAULT false,
  open_in_new_tab BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT navigation_items_url_safe CHECK (
    url ~ '^/([^/\\]|$)' OR url ~* '^https?://'
  )
);

CREATE INDEX IF NOT EXISTS idx_navigation_items_location_order
  ON public.navigation_items (location, is_active, sort_order ASC, created_at ASC);

ALTER TABLE public.navigation_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can view active navigation items" ON public.navigation_items;
CREATE POLICY "Public can view active navigation items"
  ON public.navigation_items
  FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS "Staff can manage navigation items" ON public.navigation_items;
CREATE POLICY "Staff can manage navigation items"
  ON public.navigation_items
  FOR ALL
  TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR public.has_role(auth.uid(), 'editor')
    OR public.has_role(auth.uid(), 'content_manager')
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin')
    OR public.has_role(auth.uid(), 'editor')
    OR public.has_role(auth.uid(), 'content_manager')
  );

GRANT SELECT ON public.navigation_items TO anon;
GRANT ALL ON public.navigation_items TO authenticated, service_role;

DROP TRIGGER IF EXISTS update_navigation_items_updated_at ON public.navigation_items;
CREATE TRIGGER update_navigation_items_updated_at
  BEFORE UPDATE ON public.navigation_items
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at();

INSERT INTO public.navigation_items (location, label, url, sort_order, is_active)
SELECT v.location, v.label, v.url, v.sort_order, true
FROM (
  VALUES
    ('header', 'Home', '/', 10),
    ('header', 'Shop', '/shop', 20),
    ('header', 'Combos & Bundles', '/bundles', 30),
    ('header', 'About', '/about', 40),
    ('header', 'Quiz', '/quiz', 50),
    ('header', 'Blog', '/blog', 60),
    ('header', 'FAQ', '/faq', 70),
    ('header', 'Contact', '/contact', 80),
    ('mobile_drawer', 'My account', '/account', 10),
    ('mobile_drawer', 'Wishlist', '/wishlist', 20),
    ('mobile_drawer', 'Track an order', '/track', 30),
    ('mobile_drawer', 'Wellness quiz', '/quiz', 40),
    ('mobile_drawer', 'About us', '/about', 50),
    ('mobile_drawer', 'Journal', '/blog', 60),
    ('mobile_drawer', 'FAQs', '/faq', 70),
    ('mobile_drawer', 'Contact', '/contact', 80),
    ('footer_company', 'About Us', '/about', 10),
    ('footer_company', 'Blog', '/blog', 20),
    ('footer_company', 'Contact Us', '/contact', 30),
    ('footer_company', 'FAQs', '/faq', 40),
    ('footer_company', 'Wellness Quiz', '/quiz', 50),
    ('footer_support', 'FAQs', '/faq', 10),
    ('footer_support', 'Contact Customer Care', '/contact', 20),
    ('footer_support', 'My Account', '/account', 30),
    ('footer_support', 'Track Order', '/track', 40),
    ('footer_support', 'Shipping Policy', '/shipping-policy', 50),
    ('footer_support', 'Return & Refund', '/return-policy', 60),
    ('footer_support', 'Privacy Policy', '/privacy-policy', 70),
    ('footer_support', 'Terms & Conditions', '/terms-conditions', 80)
) AS v(location, label, url, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM public.navigation_items);

-- ------------------------------------------------------------------------------
-- 5. Complete Newsletter Subscription Lifecycle (tokens, unsubscribe, staff ops)
-- ------------------------------------------------------------------------------
ALTER TABLE public.newsletter_subscribers
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'subscribed',
  ADD COLUMN IF NOT EXISTS unsubscribe_token UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS unsubscribed_at TIMESTAMPTZ;

UPDATE public.newsletter_subscribers
SET
  status = CASE WHEN is_active THEN 'subscribed' ELSE 'unsubscribed' END,
  confirmed_at = COALESCE(confirmed_at, subscribed_at)
WHERE status IS NULL OR (NOT is_active AND status = 'subscribed');

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'newsletter_subscribers_status_check') THEN
    ALTER TABLE public.newsletter_subscribers
      ADD CONSTRAINT newsletter_subscribers_status_check
      CHECK (status IN ('pending', 'subscribed', 'unsubscribed'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_newsletter_unsubscribe_token
  ON public.newsletter_subscribers (unsubscribe_token);

DROP POLICY IF EXISTS "Allow public insert to newsletter_subscribers" ON public.newsletter_subscribers;
CREATE POLICY "Allow public insert to newsletter_subscribers"
  ON public.newsletter_subscribers
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    is_active = true
    AND status IN ('pending', 'subscribed')
    AND length(trim(email)) BETWEEN 3 AND 254
  );

DROP POLICY IF EXISTS "Allow staff to manage newsletter_subscribers" ON public.newsletter_subscribers;
CREATE POLICY "Allow staff to manage newsletter_subscribers"
  ON public.newsletter_subscribers
  FOR UPDATE
  TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.is_master_admin(auth.uid())
    OR public.has_role(auth.uid(), 'content_manager'::app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.is_master_admin(auth.uid())
    OR public.has_role(auth.uid(), 'content_manager'::app_role)
  );

-- ------------------------------------------------------------------------------
-- 6. Versioned Quiz CMS (public.quiz_versions with draft/publish/rollback)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quiz_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  config JSONB NOT NULL,
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_versions_number
  ON public.quiz_versions (version_number);

CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_versions_single_published
  ON public.quiz_versions (status)
  WHERE status = 'published';

ALTER TABLE public.quiz_versions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can view published quiz version" ON public.quiz_versions;
CREATE POLICY "Public can view published quiz version"
  ON public.quiz_versions
  FOR SELECT
  TO anon, authenticated
  USING (status = 'published');

DROP POLICY IF EXISTS "Staff can manage quiz versions" ON public.quiz_versions;
CREATE POLICY "Staff can manage quiz versions"
  ON public.quiz_versions
  FOR ALL
  TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    OR public.has_role(auth.uid(), 'editor')
    OR public.has_role(auth.uid(), 'content_manager')
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin')
    OR public.has_role(auth.uid(), 'editor')
    OR public.has_role(auth.uid(), 'content_manager')
  );

GRANT SELECT ON public.quiz_versions TO anon;
GRANT ALL ON public.quiz_versions TO authenticated, service_role;

DROP TRIGGER IF EXISTS update_quiz_versions_updated_at ON public.quiz_versions;
CREATE TRIGGER update_quiz_versions_updated_at
  BEFORE UPDATE ON public.quiz_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at();

INSERT INTO public.quiz_versions (version_number, status, title, subtitle, config, notes, published_at)
SELECT
  1,
  'published',
  'Find your superfoods in 60 seconds',
  'Answer quick questions and we''ll curate Ayurvedic picks tailored to your goals, routine, and preferred format.',
  '{
    "badgeLabel": "Your Personalised Wellness Plan",
    "heroTitle": "Find your superfoods in 60 seconds",
    "heroSubtitle": "Answer quick questions and we''ll curate Ayurvedic picks tailored to your goals, routine, and preferred format.",
    "resultLimit": 6,
    "steps": [
      {
        "id": "concerns",
        "key": "concerns",
        "type": "concerns",
        "title": "What are your top wellness goals?",
        "subtitle": "Pick all that apply from our current focus areas.",
        "required": true,
        "multiSelect": true,
        "options": []
      },
      {
        "id": "lifestyle",
        "key": "lifestyle",
        "type": "single_choice",
        "title": "How would you describe your routine?",
        "subtitle": "Choose the closest daily pattern.",
        "required": true,
        "multiSelect": false,
        "options": [
          {
            "id": "active",
            "label": "Active",
            "desc": "Workouts, sports, on the move",
            "weight": 1,
            "targetConcerns": ["nutrition-support", "immunity"],
            "keywords": ["protein", "vitamins", "fiber"],
            "reason": "Daily plant nutrition for active days"
          },
          {
            "id": "sedentary",
            "label": "Sedentary",
            "desc": "Mostly desk-bound days",
            "weight": 1,
            "targetConcerns": ["nutrition-support", "heart", "heart-care", "mind-focus"],
            "keywords": ["fiber", "vitamins", "antioxidant", "low glycemic"],
            "reason": "Plant fiber and antioxidant nutrition for desk-heavy days"
          },
          {
            "id": "stressed",
            "label": "High Pressure",
            "desc": "Busy schedule, prioritizing calm & rest",
            "weight": 1,
            "targetConcerns": ["sleep-care", "mind-focus"],
            "keywords": ["calm", "stress balance", "ashwagandha"],
            "reason": "Matches high-pressure or rest-focused routines"
          },
          {
            "id": "balanced",
            "label": "Balanced",
            "desc": "Steady everyday routines",
            "weight": 1,
            "targetConcerns": ["immunity", "nutrition-support"],
            "keywords": ["everyday", "vitamins", "antioxidant"],
            "reason": "Clean everyday superfood support for steady routines"
          }
        ]
      },
      {
        "id": "ageBand",
        "key": "ageBand",
        "type": "single_choice",
        "title": "Your life stage?",
        "subtitle": "Helps prioritize foundational nutrition or restorative support.",
        "required": true,
        "multiSelect": false,
        "options": [
          {
            "id": "18-30",
            "label": "18 – 30",
            "desc": "Energy, focus & daily greens",
            "weight": 1,
            "targetConcerns": ["mind-focus", "nutrition-support"],
            "keywords": ["vitamins", "protein", "antioxidant"],
            "reason": "Fits busy early-career energy & focus routines"
          },
          {
            "id": "31-45",
            "label": "31 – 45",
            "desc": "Stress balance, immunity & stamina",
            "weight": 1,
            "targetConcerns": ["immunity", "sleep-care", "mind-focus"],
            "keywords": ["stress balance", "immunity", "calm"],
            "reason": "Tailored for balancing work, family & recovery"
          },
          {
            "id": "46-60",
            "label": "46 – 60",
            "desc": "Heart wellness, fiber & clean minerals",
            "weight": 1,
            "targetConcerns": ["heart", "heart-care", "nutrition-support"],
            "keywords": ["heart", "fiber", "minerals", "low glycemic"],
            "reason": "Prioritizes cardiovascular & mineral support"
          },
          {
            "id": "60+",
            "label": "60+",
            "desc": "Gentle digestion, sleep & calcium support",
            "weight": 1,
            "targetConcerns": ["sleep-care", "heart-care", "nutrition-support"],
            "keywords": ["calcium", "fiber", "calm", "antioxidant"],
            "reason": "Gentle plant-based nourishment & restful evenings"
          }
        ]
      },
      {
        "id": "format",
        "key": "format",
        "type": "format",
        "title": "Preferred format?",
        "subtitle": "Only formats currently available in stock are shown below.",
        "required": true,
        "multiSelect": false,
        "options": []
      }
    ]
  }'::jsonb,
  'Initial published quiz configuration seeded from storefront baseline',
  now()
WHERE NOT EXISTS (SELECT 1 FROM public.quiz_versions);
