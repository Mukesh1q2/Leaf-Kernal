-- Migration: 20261114220000_order_email_notifications_and_idempotency.sql
-- Description: Adds reliable database-backed idempotency tracking for customer and admin order emails.

-- 1. Add notification status columns to public.orders
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'customer_email_status'
  ) THEN
    ALTER TABLE public.orders ADD COLUMN customer_email_status TEXT NOT NULL DEFAULT 'pending';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'customer_email_sent_at'
  ) THEN
    ALTER TABLE public.orders ADD COLUMN customer_email_sent_at TIMESTAMPTZ;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'customer_email_error'
  ) THEN
    ALTER TABLE public.orders ADD COLUMN customer_email_error TEXT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'admin_email_status'
  ) THEN
    ALTER TABLE public.orders ADD COLUMN admin_email_status TEXT NOT NULL DEFAULT 'pending';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'admin_email_sent_at'
  ) THEN
    ALTER TABLE public.orders ADD COLUMN admin_email_sent_at TIMESTAMPTZ;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'admin_email_error'
  ) THEN
    ALTER TABLE public.orders ADD COLUMN admin_email_error TEXT;
  END IF;
END $$;

-- 2. Create order_email_dispatches table for granular idempotency and audit logs
CREATE TABLE IF NOT EXISTS public.order_email_dispatches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  notification_type TEXT NOT NULL CHECK (notification_type IN ('customer_confirmation', 'admin_notification')),
  recipient_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  provider TEXT NOT NULL DEFAULT 'gmail_api',
  message_id TEXT,
  error_message TEXT,
  attempts INT NOT NULL DEFAULT 1,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_order_email_dispatch UNIQUE (order_id, notification_type)
);

CREATE INDEX IF NOT EXISTS idx_order_email_dispatches_order_id ON public.order_email_dispatches(order_id);
CREATE INDEX IF NOT EXISTS idx_order_email_dispatches_status ON public.order_email_dispatches(status);

-- 3. Row Level Security for email dispatches
ALTER TABLE public.order_email_dispatches ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies 
    WHERE schemaname = 'public' AND tablename = 'order_email_dispatches' AND policyname = 'Staff can view order email dispatches'
  ) THEN
    CREATE POLICY "Staff can view order email dispatches"
      ON public.order_email_dispatches FOR SELECT
      USING (
        public.has_role(auth.uid(), 'admin') OR 
        public.has_role(auth.uid(), 'editor') OR 
        public.has_role(auth.uid(), 'customer_support')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies 
    WHERE schemaname = 'public' AND tablename = 'order_email_dispatches' AND policyname = 'Admins can manage order email dispatches'
  ) THEN
    CREATE POLICY "Admins can manage order email dispatches"
      ON public.order_email_dispatches FOR ALL
      USING (public.has_role(auth.uid(), 'admin'));
  END IF;
END $$;

-- 4. Enable Supabase Realtime for order_email_dispatches so staff can view delivery statuses in real-time
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables 
    WHERE pubname = 'supabase_realtime' 
      AND schemaname = 'public' 
      AND tablename = 'order_email_dispatches'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.order_email_dispatches;
  END IF;
END $$;

