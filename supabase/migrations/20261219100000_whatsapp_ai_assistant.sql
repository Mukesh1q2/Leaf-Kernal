-- ==============================================================================
-- Migration: WhatsApp Cloud API AI Customer-Support Assistant
--            (Isolated Conversations, Webhook Idempotency, Human Handoff,
--             24h Service Window Tracking, & Master Admin Feature Flag)
-- ==============================================================================

-- 1. Feature flag in public.feature_flags (Master Admin controlled)
INSERT INTO public.feature_flags (
  key, name, description, category, is_enabled, is_configured, is_public, missing_dependency, updated_by_email
) VALUES (
  'whatsapp_ai_bot',
  'WhatsApp AI Support Assistant',
  'Automated Leaf & Kernel / UVEDIQ WhatsApp Cloud API customer-support assistant with live catalog grounding, safety guardrails, and human handoff.',
  'integrations',
  true,
  true,
  false,
  'Requires WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_APP_SECRET, and WHATSAPP_VERIFY_TOKEN Edge Function secrets.',
  'system'
)
ON CONFLICT (key) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  category = EXCLUDED.category,
  missing_dependency = EXCLUDED.missing_dependency;

-- 2. Isolated per-customer WhatsApp conversations
CREATE TABLE IF NOT EXISTS public.whatsapp_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wa_id text NOT NULL UNIQUE,
  profile_name text NULL,
  preferred_language text NULL CHECK (preferred_language IS NULL OR preferred_language IN ('en', 'hi')),
  human_handoff_active boolean NOT NULL DEFAULT false,
  handoff_reason text NULL,
  handoff_inquiry_id uuid NULL,
  handoff_triggered_at timestamptz NULL,
  opted_in_promotions boolean NOT NULL DEFAULT false,
  last_customer_message_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_conversations_handoff
  ON public.whatsapp_conversations (human_handoff_active, updated_at DESC);

ALTER TABLE public.whatsapp_conversations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff manage whatsapp conversations" ON public.whatsapp_conversations;
CREATE POLICY "Staff manage whatsapp conversations"
  ON public.whatsapp_conversations FOR ALL
  TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'customer_support'::app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'customer_support'::app_role)
  );

-- 3. WhatsApp messages (strictly isolated per conversation_id; unique wa_message_id prevents duplicate webhook replies)
CREATE TABLE IF NOT EXISTS public.whatsapp_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.whatsapp_conversations(id) ON DELETE CASCADE,
  wa_message_id text NULL UNIQUE,
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  sender text NOT NULL CHECK (sender IN ('customer', 'bot', 'human')),
  body text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_conv_created
  ON public.whatsapp_messages (conversation_id, created_at DESC);

ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff manage whatsapp messages" ON public.whatsapp_messages;
CREATE POLICY "Staff manage whatsapp messages"
  ON public.whatsapp_messages FOR ALL
  TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'customer_support'::app_role)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin'::app_role)
    OR public.has_role(auth.uid(), 'customer_support'::app_role)
  );
