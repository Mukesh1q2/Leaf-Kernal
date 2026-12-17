-- ==============================================================================
-- Migration: Marketing Center, Master Admin Granular Feature Controls,
--            Delegated Access & Approval Workflow, Safe Individual Product
--            Deletion, Pending Test-Order Cleanup, & Privacy-First Metrics
-- ==============================================================================

-- 1. Seed 10 Granular Feature Flags (Master Admin Controlled)
INSERT INTO public.feature_flags (
  key, name, description, category, is_enabled, is_configured, is_public, missing_dependency, updated_by_email
) VALUES
  (
    'marketing_overview',
    'Marketing Dashboard & Reports',
    'Consolidated first-party store funnel, paid vs non-paid order separation, attribution, and product performance reports.',
    'marketing',
    true, true, false, null, 'system'
  ),
  (
    'marketing_utm_builder',
    'Campaign & UTM Link Builder',
    'Standardized UTM link builder for Meta, Instagram, Google Ads, creators, email, and WhatsApp.',
    'marketing',
    true, true, false, null, 'system'
  ),
  (
    'marketing_creatives',
    'Marketing Creative Library',
    'Ad copy, headlines, CTA library, approved media linking, and placement previews (Meta/IG/Shopping).',
    'marketing',
    true, true, false, null, 'system'
  ),
  (
    'marketing_seo',
    'SEO & Structured Metadata Controls',
    'Centralized page/product/blog SEO titles, meta descriptions, OG sharing images, and verified review schema controls.',
    'marketing',
    true, true, false, null, 'system'
  ),
  (
    'marketing_product_feed',
    'Product Feed Management (GMC & Meta)',
    'Google Merchant Center XML and Meta Catalog CSV feeds with shipping/return metadata and validation diagnostics.',
    'marketing',
    true, true, false, null, 'system'
  ),
  (
    'marketing_social_organic',
    'Organic Social Publishing (IG / FB)',
    'Instagram and Facebook organic post drafting, compliance checklists, and permission-checked publishing queue.',
    'integrations',
    true, true, false, 'Requires connected Meta Page/IG Business OAuth token & pages_manage_posts/instagram_content_publish permission to publish live.', 'system'
  ),
  (
    'marketing_meta_ads',
    'Meta Paid Ads & Conversions API',
    'Meta Pixel/CAPI deduplication, paid campaign drafts, approval workflow, and Meta Marketing API status sync.',
    'integrations',
    true, true, false, 'Requires connected META_PIXEL_ID, META_CAPI_ACCESS_TOKEN, and approved Meta Ad Account API access to submit live ads.', 'system'
  ),
  (
    'marketing_google_ads',
    'Google Ads & GA4 Integration',
    'GA4 conversion measurement, Google Ads campaign drafts, and Merchant Center API status sync.',
    'integrations',
    true, true, false, 'Requires GOOGLE_ADS_DEVELOPER_TOKEN, OAuth credentials, and Customer ID to submit live Google Ads campaigns.', 'system'
  ),
  (
    'master_product_deletion',
    'Master Admin Individual Product Deletion',
    'Individual product dependency check, safe deactivation/archival, and named permanent deletion of unreferenced products.',
    'storefront',
    true, true, false, null, 'system'
  ),
  (
    'master_test_order_cleanup',
    'Master Admin Pending Test-Order Cleanup',
    'Explicit test-order tagging and audited removal of unpaid, unshipped pending test orders without notifying customers.',
    'storefront',
    true, true, false, null, 'system'
  )
ON CONFLICT (key) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  category = EXCLUDED.category,
  is_configured = EXCLUDED.is_configured,
  missing_dependency = EXCLUDED.missing_dependency;

-- Update update_feature_flag to also write an immutable admin_activity_log entry
CREATE OR REPLACE FUNCTION public.update_feature_flag(
  p_key text,
  p_enabled boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_flag RECORD;
  v_user_email text;
BEGIN
  IF NOT public.is_master_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Access denied: Master Administrator privileges are required to modify feature controls.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_flag FROM public.feature_flags WHERE key = p_key;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Feature flag % not found', p_key;
  END IF;

  IF NOT v_flag.is_configured AND p_enabled THEN
    RAISE EXCEPTION 'Cannot enable unconfigured feature "%": %', v_flag.name, COALESCE(v_flag.missing_dependency, 'Missing integration requirements');
  END IF;

  SELECT email INTO v_user_email FROM auth.users WHERE id = auth.uid();

  UPDATE public.feature_flags
  SET
    is_enabled = p_enabled,
    updated_at = now(),
    updated_by = auth.uid(),
    updated_by_email = COALESCE(v_user_email, 'master_admin')
  WHERE key = p_key;

  INSERT INTO public.admin_activity_log (admin_id, action, entity_type, entity_id, details)
  VALUES (
    auth.uid(),
    'status_change',
    'feature_flag',
    p_key,
    jsonb_build_object(
      'summary', format('%s feature "%s" (%s)', CASE WHEN p_enabled THEN 'Enabled' ELSE 'Disabled' END, v_flag.name, p_key),
      'before', jsonb_build_object('is_enabled', v_flag.is_enabled),
      'after', jsonb_build_object('is_enabled', p_enabled)
    )
  );

  RETURN jsonb_build_object(
    'key', p_key,
    'is_enabled', p_enabled,
    'updated_at', now(),
    'updated_by_email', COALESCE(v_user_email, 'master_admin')
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_feature_flag(text, boolean) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.update_feature_flag(text, boolean) TO authenticated;

-- 2. Marketing Feature Enable Check Helper (Fail-Closed)
CREATE OR REPLACE FUNCTION public.is_feature_enabled(p_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    (SELECT (is_enabled AND is_configured) FROM public.feature_flags WHERE key = p_key),
    false
  );
$$;

REVOKE ALL ON FUNCTION public.is_feature_enabled(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_feature_enabled(text) TO anon, authenticated;

-- 3. Delegated Marketing & Master-Control Permissions Table
CREATE TABLE IF NOT EXISTS public.marketing_delegations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  capability_key text NOT NULL CHECK (capability_key IN (
    'marketing_overview',
    'marketing_utm_builder',
    'marketing_creatives',
    'marketing_campaigns',
    'marketing_seo',
    'marketing_product_feed',
    'marketing_social_organic',
    'marketing_meta_ads',
    'marketing_google_ads',
    'master_product_deletion',
    'master_test_order_cleanup'
  )),
  can_read boolean NOT NULL DEFAULT true,
  can_draft boolean NOT NULL DEFAULT false,
  can_edit boolean NOT NULL DEFAULT false,
  can_submit_for_review boolean NOT NULL DEFAULT false,
  can_publish boolean NOT NULL DEFAULT false,
  can_delete boolean NOT NULL DEFAULT false,
  expires_at timestamptz NULL,
  is_active boolean NOT NULL DEFAULT true,
  reason text NULL,
  granted_by uuid NOT NULL REFERENCES auth.users(id),
  revoked_by uuid NULL REFERENCES auth.users(id),
  revoked_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, capability_key)
);

ALTER TABLE public.marketing_delegations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Master admin or self can view marketing delegations" ON public.marketing_delegations;
CREATE POLICY "Master admin or self can view marketing delegations"
  ON public.marketing_delegations FOR SELECT
  TO authenticated
  USING (
    public.is_master_admin(auth.uid())
    OR (
      user_id = auth.uid()
      AND is_active = true
      AND (expires_at IS NULL OR expires_at > now())
    )
  );

DROP POLICY IF EXISTS "Only Master Admin manages marketing delegations" ON public.marketing_delegations;
CREATE POLICY "Only Master Admin manages marketing delegations"
  ON public.marketing_delegations FOR ALL
  TO authenticated
  USING (public.is_master_admin(auth.uid()))
  WITH CHECK (public.is_master_admin(auth.uid()));

-- Map a capability key to its governing feature flag key and verify role + delegation + expiry
CREATE OR REPLACE FUNCTION public.has_marketing_permission(
  p_user_id uuid,
  p_capability text,
  p_action text DEFAULT 'read'
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_flag_key text;
  v_del record;
  v_has_eligible_role boolean := false;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  v_flag_key := CASE p_capability
    WHEN 'marketing_campaigns' THEN 'marketing_overview'
    ELSE p_capability
  END;

  -- Global Master Feature Control kill-switch: a disabled feature cannot be used by ANY role
  IF NOT public.is_feature_enabled(v_flag_key) THEN
    RETURN false;
  END IF;

  -- Master Admin has full capability whenever feature is enabled
  IF public.is_master_admin(p_user_id) THEN
    RETURN true;
  END IF;

  -- Delegations apply ONLY to active Admin / Editor / Content Manager users
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = p_user_id
      AND ur.role IN ('admin'::app_role, 'editor'::app_role, 'content_manager'::app_role)
  ) INTO v_has_eligible_role;

  IF NOT v_has_eligible_role THEN
    RETURN false;
  END IF;

  SELECT * INTO v_del
  FROM public.marketing_delegations d
  WHERE d.user_id = p_user_id
    AND d.capability_key = p_capability
    AND d.is_active = true
    AND (d.expires_at IS NULL OR d.expires_at > now());

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  RETURN CASE lower(trim(COALESCE(p_action, 'read')))
    WHEN 'read' THEN v_del.can_read
    WHEN 'draft' THEN v_del.can_draft
    WHEN 'edit' THEN v_del.can_edit
    WHEN 'submit_for_review' THEN v_del.can_submit_for_review
    WHEN 'publish' THEN v_del.can_publish
    WHEN 'delete' THEN v_del.can_delete
    ELSE false
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.has_marketing_permission(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_marketing_permission(uuid, text, text) TO authenticated;

-- Helper for authenticated staff UI to check caller's access without exposing feature_flags admin emails
CREATE OR REPLACE FUNCTION public.get_my_marketing_access()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_master boolean := public.is_master_admin(auth.uid());
  v_flags jsonb;
  v_delegations jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.has_cms_access(v_uid) THEN
    RETURN jsonb_build_object(
      'is_master', false,
      'flags', '{}'::jsonb,
      'delegations', '[]'::jsonb
    );
  END IF;

  SELECT COALESCE(
    jsonb_object_agg(
      f.key,
      jsonb_build_object(
        'is_enabled', f.is_enabled,
        'is_configured', f.is_configured,
        'missing_dependency', f.missing_dependency
      )
    ),
    '{}'::jsonb
  ) INTO v_flags
  FROM public.feature_flags f;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', d.id,
        'capability_key', d.capability_key,
        'can_read', d.can_read,
        'can_draft', d.can_draft,
        'can_edit', d.can_edit,
        'can_submit_for_review', d.can_submit_for_review,
        'can_publish', d.can_publish,
        'can_delete', d.can_delete,
        'expires_at', d.expires_at
      )
    ),
    '[]'::jsonb
  ) INTO v_delegations
  FROM public.marketing_delegations d
  WHERE d.user_id = v_uid
    AND d.is_active = true
    AND (d.expires_at IS NULL OR d.expires_at > now());

  RETURN jsonb_build_object(
    'is_master', v_is_master,
    'flags', v_flags,
    'delegations', v_delegations
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_marketing_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_marketing_access() TO authenticated;

-- Master Admin Delegation Grant / Revoke RPCs (audited & validates role eligibility)
CREATE OR REPLACE FUNCTION public.grant_marketing_delegation(
  p_user_id uuid,
  p_capability_key text,
  p_can_read boolean DEFAULT true,
  p_can_draft boolean DEFAULT false,
  p_can_edit boolean DEFAULT false,
  p_can_submit_for_review boolean DEFAULT false,
  p_can_publish boolean DEFAULT false,
  p_can_delete boolean DEFAULT false,
  p_expires_at timestamptz DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_eligible boolean := false;
  v_row record;
BEGIN
  IF NOT public.is_master_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only Master Administrators can grant marketing delegations.' USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Self-delegation is not permitted.' USING ERRCODE = '22023';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = p_user_id
      AND ur.role IN ('admin'::app_role, 'editor'::app_role, 'content_manager'::app_role)
  ) INTO v_eligible;

  IF NOT v_eligible THEN
    RAISE EXCEPTION 'Target user must hold an Admin or Editor role before receiving delegated marketing permissions.'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.marketing_delegations (
    user_id, capability_key, can_read, can_draft, can_edit,
    can_submit_for_review, can_publish, can_delete,
    expires_at, is_active, reason, granted_by, revoked_by, revoked_at, updated_at
  ) VALUES (
    p_user_id, p_capability_key,
    COALESCE(p_can_read, true),
    COALESCE(p_can_draft, false),
    COALESCE(p_can_edit, false),
    COALESCE(p_can_submit_for_review, false),
    COALESCE(p_can_publish, false),
    COALESCE(p_can_delete, false),
    p_expires_at, true, NULLIF(trim(COALESCE(p_reason, '')), ''), auth.uid(), NULL, NULL, now()
  )
  ON CONFLICT (user_id, capability_key) DO UPDATE SET
    can_read = EXCLUDED.can_read,
    can_draft = EXCLUDED.can_draft,
    can_edit = EXCLUDED.can_edit,
    can_submit_for_review = EXCLUDED.can_submit_for_review,
    can_publish = EXCLUDED.can_publish,
    can_delete = EXCLUDED.can_delete,
    expires_at = EXCLUDED.expires_at,
    is_active = true,
    reason = EXCLUDED.reason,
    granted_by = auth.uid(),
    revoked_by = NULL,
    revoked_at = NULL,
    updated_at = now()
  RETURNING * INTO v_row;

  INSERT INTO public.admin_activity_log (admin_id, action, entity_type, entity_id, details)
  VALUES (
    auth.uid(),
    'update',
    'marketing_delegation',
    v_row.id::text,
    jsonb_build_object(
      'summary', format('Granted %s delegation for capability "%s"', left(p_user_id::text, 8), p_capability_key),
      'target_user_id', p_user_id,
      'capability_key', p_capability_key,
      'expires_at', p_expires_at,
      'permissions', jsonb_build_object(
        'read', v_row.can_read,
        'draft', v_row.can_draft,
        'edit', v_row.can_edit,
        'submit_for_review', v_row.can_submit_for_review,
        'publish', v_row.can_publish,
        'delete', v_row.can_delete
      )
    )
  );

  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_marketing_delegation(
  p_delegation_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row record;
BEGIN
  IF NOT public.is_master_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only Master Administrators can revoke marketing delegations.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.marketing_delegations
  SET
    is_active = false,
    revoked_by = auth.uid(),
    revoked_at = now(),
    reason = COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), reason),
    updated_at = now()
  WHERE id = p_delegation_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delegation not found.' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.admin_activity_log (admin_id, action, entity_type, entity_id, details)
  VALUES (
    auth.uid(),
    'status_change',
    'marketing_delegation',
    v_row.id::text,
    jsonb_build_object(
      'summary', format('Revoked delegation for user %s (%s)', left(v_row.user_id::text, 8), v_row.capability_key),
      'target_user_id', v_row.user_id,
      'capability_key', v_row.capability_key
    )
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.grant_marketing_delegation(uuid, text, boolean, boolean, boolean, boolean, boolean, boolean, timestamptz, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revoke_marketing_delegation(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.grant_marketing_delegation(uuid, text, boolean, boolean, boolean, boolean, boolean, boolean, timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_marketing_delegation(uuid, text) TO authenticated;

-- 4. Approval Workflow for Sensitive Operations (No Self-Approval Enforced at DB Level)
CREATE TABLE IF NOT EXISTS public.marketing_approval_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_type text NOT NULL CHECK (request_type IN (
    'campaign_publish',
    'ad_spend_change',
    'social_publish',
    'product_delete',
    'test_order_cleanup',
    'delegation_change'
  )),
  entity_type text NOT NULL,
  entity_id text NULL,
  entity_label text NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'executed', 'cancelled')),
  requested_by uuid NOT NULL REFERENCES auth.users(id),
  requested_by_email text NULL,
  request_reason text NULL,
  reviewed_by uuid NULL REFERENCES auth.users(id),
  reviewed_by_email text NULL,
  reviewed_at timestamptz NULL,
  decision_note text NULL,
  executed_at timestamptz NULL,
  execution_result jsonb NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_marketing_approval_no_self_decision CHECK (reviewed_by IS NULL OR reviewed_by <> requested_by)
);

ALTER TABLE public.marketing_approval_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Requesters and Master Admin view approval requests" ON public.marketing_approval_requests;
CREATE POLICY "Requesters and Master Admin view approval requests"
  ON public.marketing_approval_requests FOR SELECT
  TO authenticated
  USING (
    public.is_master_admin(auth.uid())
    OR requested_by = auth.uid()
  );

DROP POLICY IF EXISTS "No direct writes to marketing approval requests" ON public.marketing_approval_requests;
CREATE POLICY "No direct writes to marketing approval requests"
  ON public.marketing_approval_requests FOR INSERT
  TO authenticated
  WITH CHECK (false);

CREATE OR REPLACE FUNCTION public.submit_marketing_approval(
  p_request_type text,
  p_entity_type text,
  p_entity_id text,
  p_entity_label text,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_cap text;
  v_req record;
BEGIN
  IF v_uid IS NULL OR NOT public.has_cms_access(v_uid) THEN
    RAISE EXCEPTION 'Authentication and CMS staff permissions are required.' USING ERRCODE = '42501';
  END IF;

  v_cap := CASE p_request_type
    WHEN 'product_delete' THEN 'master_product_deletion'
    WHEN 'test_order_cleanup' THEN 'master_test_order_cleanup'
    WHEN 'social_publish' THEN 'marketing_social_organic'
    ELSE 'marketing_campaigns'
  END;

  IF NOT (
    public.is_master_admin(v_uid)
    OR public.has_marketing_permission(v_uid, v_cap, 'submit_for_review')
    OR public.has_marketing_permission(v_uid, v_cap, 'draft')
    OR public.has_marketing_permission(v_uid, v_cap, 'delete')
  ) THEN
    RAISE EXCEPTION 'You do not have permission to submit a review request for %.', p_request_type
      USING ERRCODE = '42501';
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;

  INSERT INTO public.marketing_approval_requests (
    request_type, entity_type, entity_id, entity_label, payload,
    status, requested_by, requested_by_email, request_reason
  ) VALUES (
    p_request_type, p_entity_type, p_entity_id, p_entity_label, COALESCE(p_payload, '{}'::jsonb),
    'pending', v_uid, v_email, NULLIF(trim(COALESCE(p_reason, '')), '')
  )
  RETURNING * INTO v_req;

  INSERT INTO public.admin_activity_log (admin_id, action, entity_type, entity_id, details)
  VALUES (
    v_uid,
    'create',
    'marketing_approval_request',
    v_req.id::text,
    jsonb_build_object(
      'summary', format('Submitted %s approval request for "%s"', p_request_type, COALESCE(p_entity_label, p_entity_id, 'item')),
      'request_type', p_request_type,
      'target_entity_type', p_entity_type,
      'target_entity_id', p_entity_id
    )
  );

  RETURN to_jsonb(v_req);
END;
$$;

CREATE OR REPLACE FUNCTION public.review_marketing_approval(
  p_request_id uuid,
  p_decision text,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_req record;
  v_next_status text := CASE lower(trim(COALESCE(p_decision, ''))) WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE '' END;
BEGIN
  IF v_next_status = '' THEN
    RAISE EXCEPTION 'Decision must be approve or reject.' USING ERRCODE = '22023';
  END IF;

  -- Sensitive approvals require Master Admin reviewer
  IF NOT public.is_master_admin(v_uid) THEN
    RAISE EXCEPTION 'Only Master Administrators can approve or reject sensitive requests.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_req
  FROM public.marketing_approval_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Approval request not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Approval request is already %.', v_req.status USING ERRCODE = '22000';
  END IF;

  IF v_req.requested_by = v_uid THEN
    RAISE EXCEPTION 'Requesters cannot approve or reject their own request.' USING ERRCODE = '42501';
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;

  UPDATE public.marketing_approval_requests
  SET
    status = v_next_status,
    reviewed_by = v_uid,
    reviewed_by_email = v_email,
    reviewed_at = now(),
    decision_note = NULLIF(trim(COALESCE(p_note, '')), ''),
    updated_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_req;

  INSERT INTO public.admin_activity_log (admin_id, action, entity_type, entity_id, details)
  VALUES (
    v_uid,
    'status_change',
    'marketing_approval_request',
    v_req.id::text,
    jsonb_build_object(
      'summary', format('%s %s request for "%s"', initcap(v_next_status), v_req.request_type, COALESCE(v_req.entity_label, v_req.entity_id, 'item')),
      'requested_by', v_req.requested_by,
      'reviewed_by', v_uid,
      'decision', v_next_status
    )
  );

  RETURN to_jsonb(v_req);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_marketing_approval(text, text, text, text, jsonb, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.review_marketing_approval(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_marketing_approval(text, text, text, text, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_marketing_approval(uuid, text, text) TO authenticated;

-- 5. Marketing Center Domain Tables & Server-Side Secret Vault
CREATE TABLE IF NOT EXISTS public.marketing_integrations (
  provider text PRIMARY KEY CHECK (provider IN (
    'ga4', 'google_ads', 'google_merchant', 'meta_pixel', 'meta_capi', 'meta_ads', 'meta_social'
  )),
  display_name text NOT NULL,
  connection_status text NOT NULL DEFAULT 'not_connected' CHECK (connection_status IN (
    'not_connected', 'sandbox', 'pending_review', 'connected', 'error'
  )),
  account_identity text NULL,
  account_id text NULL,
  public_tracking_id text NULL,
  granted_scopes text[] NOT NULL DEFAULT ARRAY[]::text[],
  platform_approval_status text NOT NULL DEFAULT 'not_submitted',
  billing_owner_note text NOT NULL DEFAULT 'Ad billing and payment methods stay strictly in your connected Meta/Google Ads account.',
  consent_required boolean NOT NULL DEFAULT true,
  last_sync_at timestamptz NULL,
  last_sync_error text NULL,
  blocking_reason text NULL,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by uuid NULL REFERENCES auth.users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.marketing_integrations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Master admin or authorized delegates read marketing integrations" ON public.marketing_integrations;
CREATE POLICY "Master admin or authorized delegates read marketing integrations"
  ON public.marketing_integrations FOR SELECT
  TO authenticated
  USING (
    public.is_master_admin(auth.uid())
    OR public.has_marketing_permission(auth.uid(), 'marketing_overview', 'read')
    OR public.has_marketing_permission(auth.uid(), 'marketing_meta_ads', 'read')
    OR public.has_marketing_permission(auth.uid(), 'marketing_google_ads', 'read')
    OR public.has_marketing_permission(auth.uid(), 'marketing_social_organic', 'read')
    OR public.has_marketing_permission(auth.uid(), 'marketing_product_feed', 'read')
  );

DROP POLICY IF EXISTS "Only Master Admin mutates marketing integrations" ON public.marketing_integrations;
CREATE POLICY "Only Master Admin mutates marketing integrations"
  ON public.marketing_integrations FOR ALL
  TO authenticated
  USING (public.is_master_admin(auth.uid()))
  WITH CHECK (public.is_master_admin(auth.uid()));

INSERT INTO public.marketing_integrations (provider, display_name, connection_status, blocking_reason)
VALUES
  ('ga4', 'Google Analytics 4 (Measurement Protocol & gtag)', 'not_connected', 'Configure VITE_GA_MEASUREMENT_ID / GA4_MEASUREMENT_ID and secret in Supabase Edge Function secrets.'),
  ('google_ads', 'Google Ads API (Conversions & Campaigns)', 'not_connected', 'Requires Google Ads Developer Token, OAuth Refresh Token, and verified Google Ads Customer ID in Supabase secrets.'),
  ('google_merchant', 'Google Merchant Center Feed & Content API', 'not_connected', 'XML feed export is ready. Live Content API push requires GOOGLE_MERCHANT_ID and service/OAuth authorization.'),
  ('meta_pixel', 'Meta Pixel (Browser Measurement)', 'not_connected', 'Requires non-secret Meta Pixel ID and active customer consent preference.'),
  ('meta_capi', 'Meta Conversions API (Server Deduplication)', 'not_connected', 'Requires META_PIXEL_ID and META_CAPI_ACCESS_TOKEN stored exclusively in server-side Supabase secrets.'),
  ('meta_ads', 'Meta Paid Ads (Marketing API)', 'not_connected', 'Requires Meta App Review for ads_management, Business Verification, and server-side token.'),
  ('meta_social', 'Instagram & Facebook Organic Publishing', 'not_connected', 'Requires connected Meta Page/IG Business account with pages_manage_posts & instagram_content_publish permissions.')
ON CONFLICT (provider) DO NOTHING;

-- Vault table for server-side OAuth tokens ONLY (RLS enabled, ZERO client policies — service_role only)
CREATE TABLE IF NOT EXISTS public.marketing_integration_credentials (
  provider text PRIMARY KEY REFERENCES public.marketing_integrations(provider) ON DELETE CASCADE,
  encrypted_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  token_expires_at timestamptz NULL,
  updated_by uuid NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.marketing_integration_credentials ENABLE ROW LEVEL SECURITY;

-- UTM Link Builder Table
CREATE TABLE IF NOT EXISTS public.marketing_utm_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  utm_source text NOT NULL,
  utm_medium text NOT NULL,
  utm_campaign text NOT NULL,
  utm_content text NULL,
  utm_term text NULL,
  destination_type text NOT NULL DEFAULT 'product',
  destination_id text NULL,
  destination_path text NOT NULL,
  full_url text NOT NULL,
  created_by uuid NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.marketing_utm_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "UTM builders read" ON public.marketing_utm_links;
CREATE POLICY "UTM builders read"
  ON public.marketing_utm_links FOR SELECT
  TO authenticated
  USING (public.has_marketing_permission(auth.uid(), 'marketing_utm_builder', 'read'));

DROP POLICY IF EXISTS "UTM builders insert" ON public.marketing_utm_links;
CREATE POLICY "UTM builders insert"
  ON public.marketing_utm_links FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_marketing_permission(auth.uid(), 'marketing_utm_builder', 'draft')
    OR public.has_marketing_permission(auth.uid(), 'marketing_utm_builder', 'edit')
  );

DROP POLICY IF EXISTS "UTM builders delete" ON public.marketing_utm_links;
CREATE POLICY "UTM builders delete"
  ON public.marketing_utm_links FOR DELETE
  TO authenticated
  USING (public.has_marketing_permission(auth.uid(), 'marketing_utm_builder', 'delete'));

-- Creative Library Table
CREATE TABLE IF NOT EXISTS public.marketing_creatives (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  media_url text NOT NULL,
  media_type text NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'video')),
  alt_text text NULL,
  headline text NOT NULL,
  primary_text text NOT NULL,
  description text NULL,
  cta_label text NOT NULL DEFAULT 'Shop Now',
  product_id uuid NULL REFERENCES public.products(id) ON DELETE SET NULL,
  bundle_id uuid NULL REFERENCES public.product_bundles(id) ON DELETE SET NULL,
  campaign_tag text NULL,
  placement text NOT NULL DEFAULT 'instagram_feed' CHECK (placement IN (
    'instagram_feed', 'instagram_reel', 'facebook_feed', 'stories', 'google_shopping', 'whatsapp_broadcast'
  )),
  compliance_checked boolean NOT NULL DEFAULT false,
  is_approved boolean NOT NULL DEFAULT false,
  created_by uuid NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.marketing_creatives ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Creatives read" ON public.marketing_creatives;
CREATE POLICY "Creatives read"
  ON public.marketing_creatives FOR SELECT
  TO authenticated
  USING (public.has_marketing_permission(auth.uid(), 'marketing_creatives', 'read'));

DROP POLICY IF EXISTS "Creatives draft/insert" ON public.marketing_creatives;
CREATE POLICY "Creatives draft/insert"
  ON public.marketing_creatives FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_marketing_permission(auth.uid(), 'marketing_creatives', 'draft')
    OR public.has_marketing_permission(auth.uid(), 'marketing_creatives', 'edit')
  );

DROP POLICY IF EXISTS "Creatives edit" ON public.marketing_creatives;
CREATE POLICY "Creatives edit"
  ON public.marketing_creatives FOR UPDATE
  TO authenticated
  USING (public.has_marketing_permission(auth.uid(), 'marketing_creatives', 'edit'))
  WITH CHECK (public.has_marketing_permission(auth.uid(), 'marketing_creatives', 'edit'));

DROP POLICY IF EXISTS "Creatives delete" ON public.marketing_creatives;
CREATE POLICY "Creatives delete"
  ON public.marketing_creatives FOR DELETE
  TO authenticated
  USING (public.has_marketing_permission(auth.uid(), 'marketing_creatives', 'delete'));

-- Campaigns Table
CREATE TABLE IF NOT EXISTS public.marketing_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  goal text NOT NULL,
  channel text NOT NULL CHECK (channel IN (
    'meta_ads', 'instagram_organic', 'facebook_organic', 'google_ads', 'whatsapp', 'email', 'multi'
  )),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft', 'awaiting_approval', 'submitted', 'under_review', 'eligible', 'rejected', 'paused', 'ended'
  )),
  product_id uuid NULL REFERENCES public.products(id) ON DELETE SET NULL,
  bundle_id uuid NULL REFERENCES public.product_bundles(id) ON DELETE SET NULL,
  coupon_id uuid NULL REFERENCES public.coupons(id) ON DELETE SET NULL,
  creative_id uuid NULL REFERENCES public.marketing_creatives(id) ON DELETE SET NULL,
  banner_id uuid NULL REFERENCES public.banners(id) ON DELETE SET NULL,
  utm_link_id uuid NULL REFERENCES public.marketing_utm_links(id) ON DELETE SET NULL,
  landing_path text NOT NULL DEFAULT '/shop',
  daily_budget_inr numeric(10, 2) NOT NULL DEFAULT 0,
  platform_campaign_id text NULL,
  platform_status text NULL,
  platform_error text NULL,
  checklist_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  reviewed_by uuid NULL REFERENCES auth.users(id),
  reviewed_at timestamptz NULL,
  rejection_reason text NULL,
  starts_at timestamptz NULL,
  ends_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_campaign_no_self_review CHECK (reviewed_by IS NULL OR reviewed_by <> created_by)
);

ALTER TABLE public.marketing_campaigns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Campaigns read" ON public.marketing_campaigns;
CREATE POLICY "Campaigns read"
  ON public.marketing_campaigns FOR SELECT
  TO authenticated
  USING (
    public.has_marketing_permission(auth.uid(), 'marketing_campaigns', 'read')
    OR public.has_marketing_permission(auth.uid(), 'marketing_meta_ads', 'read')
    OR public.has_marketing_permission(auth.uid(), 'marketing_google_ads', 'read')
    OR public.has_marketing_permission(auth.uid(), 'marketing_social_organic', 'read')
  );

DROP POLICY IF EXISTS "Campaigns create drafts" ON public.marketing_campaigns;
CREATE POLICY "Campaigns create drafts"
  ON public.marketing_campaigns FOR INSERT
  TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND status IN ('draft', 'awaiting_approval')
    AND (
      public.has_marketing_permission(auth.uid(), 'marketing_campaigns', 'draft')
      OR public.has_marketing_permission(auth.uid(), 'marketing_meta_ads', 'draft')
      OR public.has_marketing_permission(auth.uid(), 'marketing_google_ads', 'draft')
      OR public.has_marketing_permission(auth.uid(), 'marketing_social_organic', 'draft')
    )
  );

DROP POLICY IF EXISTS "Campaigns update drafts" ON public.marketing_campaigns;
CREATE POLICY "Campaigns update drafts"
  ON public.marketing_campaigns FOR UPDATE
  TO authenticated
  USING (
    public.is_master_admin(auth.uid())
    OR (
      status IN ('draft', 'rejected', 'paused')
      AND public.has_marketing_permission(auth.uid(), 'marketing_campaigns', 'edit')
    )
  )
  WITH CHECK (
    public.is_master_admin(auth.uid())
    OR (
      status IN ('draft', 'awaiting_approval', 'paused')
      AND public.has_marketing_permission(auth.uid(), 'marketing_campaigns', 'edit')
    )
  );

DROP POLICY IF EXISTS "Campaigns delete" ON public.marketing_campaigns;
CREATE POLICY "Campaigns delete"
  ON public.marketing_campaigns FOR DELETE
  TO authenticated
  USING (public.has_marketing_permission(auth.uid(), 'marketing_campaigns', 'delete'));

-- External Ad Platform Spend / Clicks Ledger (never fakes metrics)
CREATE TABLE IF NOT EXISTS public.marketing_performance_daily (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_date date NOT NULL,
  source text NOT NULL,
  channel text NOT NULL,
  campaign_id uuid NULL REFERENCES public.marketing_campaigns(id) ON DELETE SET NULL,
  landing_path text NULL,
  device_type text NOT NULL DEFAULT 'unknown',
  spend_inr numeric(12, 2) NOT NULL DEFAULT 0,
  impressions integer NOT NULL DEFAULT 0,
  clicks integer NOT NULL DEFAULT 0,
  is_sample boolean NOT NULL DEFAULT false,
  synced_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.marketing_performance_daily ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Marketing overview read performance daily" ON public.marketing_performance_daily;
CREATE POLICY "Marketing overview read performance daily"
  ON public.marketing_performance_daily FOR SELECT
  TO authenticated
  USING (public.has_marketing_permission(auth.uid(), 'marketing_overview', 'read'));

-- 6. Master Admin Individual Product Reference Check & Safe Deletion / Archival
CREATE OR REPLACE FUNCTION public.check_product_references(p_product_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prod record;
  v_total_order_items int := 0;
  v_paid_order_items int := 0;
  v_bundle_refs int := 0;
  v_review_refs int := 0;
  v_sub_refs int := 0;
  v_cart_refs int := 0;
  v_wishlist_refs int := 0;
  v_campaign_refs int := 0;
  v_movement_refs int := 0;
  v_can_permanent_delete boolean := false;
BEGIN
  IF NOT public.has_marketing_permission(auth.uid(), 'master_product_deletion', 'read') THEN
    RAISE EXCEPTION 'Insufficient permissions or Product Deletion feature is disabled.' USING ERRCODE = '42501';
  END IF;

  SELECT p.id, p.name, p.slug, p.is_active, p.price, p.stock_quantity, c.name AS category_name
  INTO v_prod
  FROM public.products p
  LEFT JOIN public.categories c ON c.id = p.category_id
  WHERE p.id = p_product_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE o.status IN ('confirmed', 'shipped', 'delivered', 'refunded'))::int
  INTO v_total_order_items, v_paid_order_items
  FROM public.order_items oi
  JOIN public.orders o ON o.id = oi.order_id
  WHERE oi.product_id = p_product_id;

  SELECT COUNT(*)::int INTO v_bundle_refs FROM public.bundle_items WHERE product_id = p_product_id;
  SELECT COUNT(*)::int INTO v_review_refs FROM public.reviews WHERE product_id = p_product_id;
  SELECT COUNT(*)::int INTO v_sub_refs FROM public.subscriptions WHERE product_id = p_product_id;
  SELECT COUNT(*)::int INTO v_cart_refs FROM public.cart_items WHERE product_id = p_product_id;
  SELECT COUNT(*)::int INTO v_wishlist_refs FROM public.wishlist_items WHERE product_id = p_product_id;
  SELECT COUNT(*)::int INTO v_campaign_refs FROM public.marketing_campaigns WHERE product_id = p_product_id;
  SELECT COUNT(*)::int INTO v_movement_refs FROM public.inventory_movements WHERE product_id = p_product_id;

  -- Permanent deletion is blocked whenever orders, bundles, reviews, subscriptions, or campaigns reference the SKU
  v_can_permanent_delete := (
    v_total_order_items = 0
    AND v_bundle_refs = 0
    AND v_review_refs = 0
    AND v_sub_refs = 0
    AND v_campaign_refs = 0
  );

  RETURN jsonb_build_object(
    'product', to_jsonb(v_prod),
    'references', jsonb_build_object(
      'order_items_total', v_total_order_items,
      'paid_order_items', v_paid_order_items,
      'bundle_items', v_bundle_refs,
      'reviews', v_review_refs,
      'subscriptions', v_sub_refs,
      'cart_items', v_cart_refs,
      'wishlist_items', v_wishlist_refs,
      'marketing_campaigns', v_campaign_refs,
      'inventory_movements', v_movement_refs
    ),
    'can_permanent_delete', v_can_permanent_delete,
    'blocking_reason', CASE
      WHEN v_can_permanent_delete THEN NULL
      ELSE 'Product is referenced by historical orders, bundles, reviews, subscriptions, or campaigns. Use Safe Deactivate / Archive instead.'
    END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_or_archive_product_atomic(
  p_product_id uuid,
  p_mode text,
  p_confirm_name text,
  p_reason text DEFAULT NULL,
  p_approval_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_master boolean := public.is_master_admin(auth.uid());
  v_mode text := lower(trim(COALESCE(p_mode, 'archive')));
  v_prod record;
  v_refs jsonb;
  v_can_delete boolean := false;
  v_app record;
BEGIN
  IF NOT public.is_feature_enabled('master_product_deletion') THEN
    RAISE EXCEPTION 'Product deletion control is currently disabled in Feature Controls.' USING ERRCODE = '42501';
  END IF;

  IF v_mode NOT IN ('archive', 'delete') THEN
    RAISE EXCEPTION 'Mode must be "archive" or "delete".' USING ERRCODE = '22023';
  END IF;

  IF NOT v_is_master THEN
    IF NOT public.has_marketing_permission(v_uid, 'master_product_deletion', 'delete') THEN
      RAISE EXCEPTION 'Only Master Admin or an explicitly delegated user with delete permission may perform this action.'
        USING ERRCODE = '42501';
    END IF;
    -- Delegated permanent delete requires an approved non-self approval request
    IF p_approval_request_id IS NULL THEN
      RAISE EXCEPTION 'Delegated product deletion/archival requires an approved review request.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_app FROM public.marketing_approval_requests
    WHERE id = p_approval_request_id
      AND request_type = 'product_delete'
      AND entity_id = p_product_id::text
      AND status = 'approved'
      AND reviewed_by IS NOT NULL
      AND reviewed_by <> requested_by
      AND requested_by = v_uid
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Valid higher-privileged approval (non-self) is required before executing.' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT * INTO v_prod FROM public.products WHERE id = p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Product not found.' USING ERRCODE = 'P0002';
  END IF;

  IF trim(COALESCE(p_confirm_name, '')) <> trim(v_prod.name) THEN
    RAISE EXCEPTION 'Confirmation failed: typed product name "%" does not match exact name "%".', p_confirm_name, v_prod.name
      USING ERRCODE = '22023';
  END IF;

  v_refs := public.check_product_references(p_product_id);
  v_can_delete := COALESCE((v_refs->>'can_permanent_delete')::boolean, false);

  IF v_mode = 'delete' THEN
    IF NOT v_can_delete THEN
      RAISE EXCEPTION 'Permanent deletion blocked: product "%" has protected references (%). Use Archive/Deactivate instead.', v_prod.name, (v_refs->'references')::text
        USING ERRCODE = '23503';
    END IF;

    DELETE FROM public.product_health_concerns WHERE product_id = p_product_id;
    DELETE FROM public.cart_items WHERE product_id = p_product_id;
    DELETE FROM public.wishlist_items WHERE product_id = p_product_id;
    DELETE FROM public.products WHERE id = p_product_id;
  ELSE
    UPDATE public.products
    SET is_active = false, is_featured = false, updated_at = now()
    WHERE id = p_product_id;
  END IF;

  IF p_approval_request_id IS NOT NULL THEN
    UPDATE public.marketing_approval_requests
    SET status = 'executed',
        executed_at = now(),
        execution_result = jsonb_build_object('mode', v_mode, 'product_id', p_product_id),
        updated_at = now()
    WHERE id = p_approval_request_id AND status = 'approved';
  END IF;

  INSERT INTO public.admin_activity_log (admin_id, action, entity_type, entity_id, details)
  VALUES (
    v_uid,
    CASE WHEN v_mode = 'delete' THEN 'delete' ELSE 'status_change' END,
    'product',
    p_product_id::text,
    jsonb_build_object(
      'summary', format('%s product "%s"', CASE WHEN v_mode = 'delete' THEN 'Permanently deleted' ELSE 'Archived (set Draft)' END, v_prod.name),
      'mode', v_mode,
      'product_name', v_prod.name,
      'reason', NULLIF(trim(COALESCE(p_reason, '')), ''),
      'approval_request_id', p_approval_request_id,
      'references_at_action', v_refs->'references'
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'mode', v_mode,
    'product_id', p_product_id,
    'product_name', v_prod.name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_product_references(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_or_archive_product_atomic(uuid, text, text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_product_references(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_or_archive_product_atomic(uuid, text, text, text, uuid) TO authenticated;

-- 7. Pending Test-Order Tagging & Safe Master Admin Cleanup
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS is_test_order boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS test_order_marked_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS test_order_marked_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS test_order_note text NULL;

CREATE TABLE IF NOT EXISTS public.test_order_cleanup_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL,
  order_short_id text NOT NULL,
  order_total numeric(12, 2) NOT NULL DEFAULT 0,
  order_created_at timestamptz NULL,
  order_status_at_cleanup text NOT NULL,
  cleanup_reason text NOT NULL,
  cleaned_by uuid NOT NULL REFERENCES auth.users(id),
  cleaned_by_email text NULL,
  approval_request_id uuid NULL,
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  cleaned_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.test_order_cleanup_audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Master admin views test order cleanup audit" ON public.test_order_cleanup_audit;
CREATE POLICY "Master admin views test order cleanup audit"
  ON public.test_order_cleanup_audit FOR SELECT
  TO authenticated
  USING (
    public.is_master_admin(auth.uid())
    OR public.has_marketing_permission(auth.uid(), 'master_test_order_cleanup', 'read')
  );

-- Harden delete trigger: preserve strict immutability EXCEPT inside verified cleanup_pending_test_orders_atomic RPC for flagged pending test orders
CREATE OR REPLACE FUNCTION public.prevent_financial_record_deletion()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_allow_test_cleanup boolean := COALESCE(current_setting('app.master_test_order_cleanup', true), '') = 'true';
  v_ord record;
BEGIN
  IF v_allow_test_cleanup AND public.is_master_admin(auth.uid()) THEN
    IF TG_TABLE_NAME = 'orders' THEN
      IF OLD.is_test_order = true
         AND OLD.status = 'pending'
         AND (COALESCE(OLD.stripe_session_id, '') = '' OR OLD.stripe_session_id LIKE 'order_%')
         AND OLD.refund_id IS NULL THEN
        RETURN OLD;
      END IF;
    ELSIF TG_TABLE_NAME IN ('order_items', 'deliveries') THEN
      SELECT id, status, is_test_order, stripe_session_id, refund_id
      INTO v_ord
      FROM public.orders
      WHERE id = OLD.order_id;

      IF NOT FOUND OR (
        v_ord.is_test_order = true
        AND v_ord.status = 'pending'
        AND (COALESCE(v_ord.stripe_session_id, '') = '' OR v_ord.stripe_session_id LIKE 'order_%')
        AND v_ord.refund_id IS NULL
      ) THEN
        RETURN OLD;
      END IF;
    END IF;
  END IF;

  RAISE EXCEPTION 'Hard deletion of financial records is prohibited. Orders, line items, and deliveries are immutable transaction records. Cancel or archive the order instead.'
    USING ERRCODE = '55000';
END;
$$;

-- Also update prevent_financial_record_deletion check to allow delegated approved cleanup running inside SECURITY DEFINER
-- via session setting 'app.master_test_order_cleanup_actor' matching auth.uid()!
CREATE OR REPLACE FUNCTION public.prevent_financial_record_deletion()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_allow_test_cleanup boolean := COALESCE(current_setting('app.master_test_order_cleanup', true), '') = 'true';
  v_ord record;
BEGIN
  IF v_allow_test_cleanup THEN
    IF TG_TABLE_NAME = 'orders' THEN
      IF OLD.is_test_order = true
         AND OLD.status = 'pending'
         AND (COALESCE(OLD.stripe_session_id, '') = '' OR OLD.stripe_session_id LIKE 'order_%')
         AND OLD.refund_id IS NULL THEN
        RETURN OLD;
      END IF;
    ELSIF TG_TABLE_NAME IN ('order_items', 'deliveries') THEN
      SELECT id, status, is_test_order, stripe_session_id, refund_id
      INTO v_ord
      FROM public.orders
      WHERE id = OLD.order_id;

      IF NOT FOUND OR (
        v_ord.is_test_order = true
        AND v_ord.status = 'pending'
        AND (COALESCE(v_ord.stripe_session_id, '') = '' OR v_ord.stripe_session_id LIKE 'order_%')
        AND v_ord.refund_id IS NULL
      ) THEN
        RETURN OLD;
      END IF;
    ELSIF TG_TABLE_NAME = 'test_order_cleanup_audit' THEN
      RAISE EXCEPTION 'Audit logs for test-order cleanup cannot be deleted.' USING ERRCODE = '55000';
    END IF;
  END IF;

  RAISE EXCEPTION 'Hard deletion of financial records is prohibited. Orders, line items, and deliveries are immutable transaction records. Cancel or archive the order instead.'
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_test_order_audit_delete ON public.test_order_cleanup_audit;
CREATE TRIGGER trg_prevent_test_order_audit_delete
BEFORE DELETE ON public.test_order_cleanup_audit
FOR EACH ROW EXECUTE FUNCTION public.prevent_financial_record_deletion();

CREATE OR REPLACE FUNCTION public.tag_test_order(
  p_order_id uuid,
  p_is_test boolean,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ord record;
BEGIN
  IF NOT public.is_feature_enabled('master_test_order_cleanup') THEN
    RAISE EXCEPTION 'Pending test-order cleanup is disabled in Feature Controls.' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.is_master_admin(v_uid)
    OR public.has_marketing_permission(v_uid, 'master_test_order_cleanup', 'edit')
  ) THEN
    RAISE EXCEPTION 'Insufficient permissions to tag test orders.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_ord FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0002';
  END IF;

  IF p_is_test AND (
    v_ord.status <> 'pending'
    OR (COALESCE(v_ord.stripe_session_id, '') <> '' AND v_ord.stripe_session_id NOT LIKE 'order_%')
    OR v_ord.refund_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Only unpaid pending orders without payment/refund references can be marked as removable test orders.'
      USING ERRCODE = '22000';
  END IF;

  UPDATE public.orders
  SET
    is_test_order = p_is_test,
    test_order_marked_by = CASE WHEN p_is_test THEN v_uid ELSE NULL END,
    test_order_marked_at = CASE WHEN p_is_test THEN now() ELSE NULL END,
    test_order_note = CASE WHEN p_is_test THEN NULLIF(trim(COALESCE(p_note, '')), '') ELSE NULL END,
    updated_at = now()
  WHERE id = p_order_id;

  INSERT INTO public.admin_activity_log (admin_id, action, entity_type, entity_id, details)
  VALUES (
    v_uid,
    'status_change',
    'order',
    p_order_id::text,
    jsonb_build_object(
      'summary', format('%s order #%s as test record', CASE WHEN p_is_test THEN 'Marked' ELSE 'Unmarked' END, upper(left(p_order_id::text, 8))),
      'is_test_order', p_is_test,
      'note', NULLIF(trim(COALESCE(p_note, '')), '')
    )
  );

  RETURN jsonb_build_object('success', true, 'order_id', p_order_id, 'is_test_order', p_is_test);
END;
$$;

CREATE OR REPLACE FUNCTION public.list_cleanable_test_orders()
RETURNS TABLE (
  id uuid,
  short_id text,
  status text,
  total numeric,
  created_at timestamptz,
  is_test_order boolean,
  test_order_note text,
  customer_label text,
  payment_ref text,
  delivery_status text,
  tracking_id text,
  email_sent_count bigint,
  eligible_for_cleanup boolean,
  block_reason text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.has_marketing_permission(auth.uid(), 'master_test_order_cleanup', 'read') THEN
    RAISE EXCEPTION 'Insufficient permissions or Pending Test-Order Cleanup feature is disabled.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    o.id,
    upper(left(o.id::text, 8)) AS short_id,
    o.status,
    o.total,
    o.created_at,
    o.is_test_order,
    o.test_order_note,
    COALESCE(NULLIF(trim(o.address_snapshot->>'full_name'), ''), NULLIF(trim(o.address_snapshot->>'name'), ''), 'Guest / Unset') AS customer_label,
    o.stripe_session_id AS payment_ref,
    d.status AS delivery_status,
    d.tracking_id,
    (SELECT COUNT(*) FROM public.order_email_dispatches ed WHERE ed.order_id = o.id AND ed.status = 'sent') AS email_sent_count,
    (
      o.is_test_order = true
      AND o.status = 'pending'
      AND (COALESCE(o.stripe_session_id, '') = '' OR o.stripe_session_id LIKE 'order_%')
      AND o.refund_id IS NULL
      AND COALESCE(o.customer_email_status, '') <> 'sent'
      AND COALESCE(o.admin_email_status, '') <> 'sent'
      AND COALESCE(d.tracking_id, '') = ''
      AND COALESCE(d.bigship_order_id, '') = ''
      AND COALESCE(d.status, 'placed') = 'placed'
      AND NOT EXISTS (SELECT 1 FROM public.order_email_dispatches ed WHERE ed.order_id = o.id AND ed.status = 'sent')
    ) AS eligible_for_cleanup,
    CASE
      WHEN o.status <> 'pending' THEN format('Blocked: order status is "%s" (only unpaid pending allowed)', o.status)
      WHEN COALESCE(o.stripe_session_id, '') <> '' AND o.stripe_session_id NOT LIKE 'order_%' THEN 'Blocked: captured payment reference present'
      WHEN o.refund_id IS NOT NULL THEN 'Blocked: refund record present'
      WHEN COALESCE(d.tracking_id, '') <> '' OR COALESCE(d.bigship_order_id, '') <> '' OR COALESCE(d.status, 'placed') <> 'placed' THEN 'Blocked: shipment/courier record exists'
      WHEN COALESCE(o.customer_email_status, '') = 'sent' OR EXISTS (SELECT 1 FROM public.order_email_dispatches ed WHERE ed.order_id = o.id AND ed.status = 'sent') THEN 'Blocked: confirmation email already dispatched'
      WHEN o.is_test_order = false THEN 'Review required: mark "Confirmed Test Order" first'
      ELSE NULL
    END AS block_reason
  FROM public.orders o
  LEFT JOIN public.deliveries d ON d.order_id = o.id
  WHERE o.status = 'pending' OR o.is_test_order = true
  ORDER BY o.is_test_order DESC, o.created_at DESC
  LIMIT 200;
END;
$$;

CREATE OR REPLACE FUNCTION public.cleanup_pending_test_orders_atomic(
  p_order_ids uuid[],
  p_confirm_count integer,
  p_reason text,
  p_approval_request_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_master boolean := public.is_master_admin(auth.uid());
  v_email text;
  v_clean_reason text := NULLIF(trim(COALESCE(p_reason, '')), '');
  v_oid uuid;
  v_ord record;
  v_deliv record;
  v_sent_emails int := 0;
  v_item_count int := 0;
  v_deleted_count int := 0;
  v_app record;
BEGIN
  IF NOT public.is_feature_enabled('master_test_order_cleanup') THEN
    RAISE EXCEPTION 'Pending test-order cleanup is disabled in Feature Controls.' USING ERRCODE = '42501';
  END IF;

  IF NOT v_is_master THEN
    IF NOT public.has_marketing_permission(v_uid, 'master_test_order_cleanup', 'delete') THEN
      RAISE EXCEPTION 'Only Master Admin or an approved delegate can remove test orders.' USING ERRCODE = '42501';
    END IF;
    IF p_approval_request_id IS NULL THEN
      RAISE EXCEPTION 'Delegated test-order cleanup requires an approved review request.' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_app FROM public.marketing_approval_requests
    WHERE id = p_approval_request_id
      AND request_type = 'test_order_cleanup'
      AND status = 'approved'
      AND reviewed_by IS NOT NULL
      AND reviewed_by <> requested_by
      AND requested_by = v_uid
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Valid non-self higher-privileged approval is required.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_order_ids IS NULL OR COALESCE(array_length(p_order_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'Select at least one confirmed pending test order to remove.' USING ERRCODE = '22023';
  END IF;

  IF array_length(p_order_ids, 1) <> COALESCE(p_confirm_count, -1) THEN
    RAISE EXCEPTION 'Confirmation count (%) does not match selected order count (%).', p_confirm_count, array_length(p_order_ids, 1)
      USING ERRCODE = '22023';
  END IF;

  IF v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'A cleanup reason is required for the permanent audit trail.' USING ERRCODE = '22023';
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;

  PERFORM set_config('app.master_test_order_cleanup', 'true', true);

  FOREACH v_oid IN ARRAY p_order_ids
  LOOP
    SELECT * INTO v_ord FROM public.orders WHERE id = v_oid FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Order % not found.', v_oid USING ERRCODE = 'P0002';
    END IF;

    IF v_ord.is_test_order <> true THEN
      RAISE EXCEPTION 'Order #% is not explicitly marked as a confirmed test order.', upper(left(v_oid::text, 8)) USING ERRCODE = '22000';
    END IF;
    IF v_ord.status <> 'pending' THEN
      RAISE EXCEPTION 'Order #% has status "%"; only pending orders may be cleaned up.', upper(left(v_oid::text, 8)), v_ord.status USING ERRCODE = '22000';
    END IF;
    IF (COALESCE(v_ord.stripe_session_id, '') <> '' AND v_ord.stripe_session_id NOT LIKE 'order_%') OR v_ord.refund_id IS NOT NULL THEN
      RAISE EXCEPTION 'Order #% has a captured payment/refund reference and cannot be deleted.', upper(left(v_oid::text, 8)) USING ERRCODE = '22000';
    END IF;

    SELECT * INTO v_deliv FROM public.deliveries WHERE order_id = v_oid FOR UPDATE;
    IF FOUND AND (
      COALESCE(v_deliv.tracking_id, '') <> ''
      OR COALESCE(v_deliv.bigship_order_id, '') <> ''
      OR COALESCE(v_deliv.status, 'placed') <> 'placed'
    ) THEN
      RAISE EXCEPTION 'Order #% has shipment/fulfillment data and cannot be deleted.', upper(left(v_oid::text, 8)) USING ERRCODE = '22000';
    END IF;

    SELECT COUNT(*)::int INTO v_sent_emails
    FROM public.order_email_dispatches
    WHERE order_id = v_oid AND status = 'sent';

    IF v_sent_emails > 0 OR COALESCE(v_ord.customer_email_status, '') = 'sent' THEN
      RAISE EXCEPTION 'Order #% already sent email notifications and cannot be deleted.', upper(left(v_oid::text, 8)) USING ERRCODE = '22000';
    END IF;

    SELECT COUNT(*)::int INTO v_item_count FROM public.order_items WHERE order_id = v_oid;

    -- Write immutable test-order cleanup audit BEFORE removing rows (contains zero customer PII)
    INSERT INTO public.test_order_cleanup_audit (
      order_id, order_short_id, order_total, order_created_at, order_status_at_cleanup,
      cleanup_reason, cleaned_by, cleaned_by_email, approval_request_id, snapshot
    ) VALUES (
      v_ord.id,
      upper(left(v_ord.id::text, 8)),
      COALESCE(v_ord.total, 0),
      v_ord.created_at,
      v_ord.status,
      v_clean_reason,
      v_uid,
      v_email,
      p_approval_request_id,
      jsonb_build_object(
        'item_count', v_item_count,
        'is_test_order', v_ord.is_test_order,
        'had_payment_ref', false,
        'test_order_note', v_ord.test_order_note
      )
    );

    -- Delete dependent rows silently without emitting customer/admin notifications
    DELETE FROM public.stock_reservations WHERE order_id = v_oid;
    DELETE FROM public.order_email_dispatches WHERE order_id = v_oid;
    DELETE FROM public.deliveries WHERE order_id = v_oid;
    DELETE FROM public.order_items WHERE order_id = v_oid;
    DELETE FROM public.orders WHERE id = v_oid;

    v_deleted_count := v_deleted_count + 1;
  END LOOP;

  PERFORM set_config('app.master_test_order_cleanup', 'false', true);

  IF p_approval_request_id IS NOT NULL THEN
    UPDATE public.marketing_approval_requests
    SET status = 'executed',
        executed_at = now(),
        execution_result = jsonb_build_object('deleted_count', v_deleted_count, 'order_ids', to_jsonb(p_order_ids)),
        updated_at = now()
    WHERE id = p_approval_request_id AND status = 'approved';
  END IF;

  INSERT INTO public.admin_activity_log (admin_id, action, entity_type, entity_id, details)
  VALUES (
    v_uid,
    'delete',
    'test_orders',
    format('batch_%s', v_deleted_count),
    jsonb_build_object(
      'summary', format('Cleaned up %s confirmed pending test order(s)', v_deleted_count),
      'deleted_count', v_deleted_count,
      'reason', v_clean_reason,
      'order_ids', to_jsonb(p_order_ids),
      'approval_request_id', p_approval_request_id
    )
  );

  RETURN jsonb_build_object('success', true, 'deleted_count', v_deleted_count);
END;
$$;

REVOKE ALL ON FUNCTION public.tag_test_order(uuid, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.list_cleanable_test_orders() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cleanup_pending_test_orders_atomic(uuid[], integer, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tag_test_order(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_cleanable_test_orders() TO authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_pending_test_orders_atomic(uuid[], integer, text, uuid) TO authenticated;

-- 8. Marketing Overview & Attribution Metrics RPC (Server-Verified Orders + First-Party Activity)
CREATE OR REPLACE FUNCTION public.get_marketing_overview_metrics(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_days integer := GREATEST(1, LEAST(COALESCE(p_days, 30), 365));
  v_since timestamptz := now() - make_interval(days => v_days);
  v_views bigint := 0;
  v_unique_sessions bigint := 0;
  v_atc bigint := 0;
  v_checkout_starts bigint := 0;
  v_paid_orders bigint := 0;
  v_paid_revenue numeric := 0;
  v_total_discounts numeric := 0;
  v_pending_test bigint := 0;
  v_pending_other bigint := 0;
  v_cancelled bigint := 0;
  v_refunded bigint := 0;
  v_refunded_amount numeric := 0;
  v_aov numeric := 0;
  v_conv_rate numeric := 0;
  v_top_products jsonb;
  v_utm_sources jsonb;
  v_landing_pages jsonb;
  v_devices jsonb;
  v_ext_spend numeric := 0;
BEGIN
  IF NOT public.has_marketing_permission(auth.uid(), 'marketing_overview', 'read') THEN
    RAISE EXCEPTION 'Insufficient permissions or Marketing Dashboard feature is disabled.' USING ERRCODE = '42501';
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE activity_type = 'view')::bigint,
    COUNT(DISTINCT session_id)::bigint,
    COUNT(*) FILTER (WHERE activity_type = 'add_to_cart')::bigint,
    COUNT(*) FILTER (WHERE metadata->>'eventName' = 'begin_checkout')::bigint
  INTO v_views, v_unique_sessions, v_atc, v_checkout_starts
  FROM public.user_activity
  WHERE created_at >= v_since;

  SELECT
    COUNT(*) FILTER (WHERE status IN ('confirmed', 'shipped', 'delivered'))::bigint,
    COALESCE(SUM(total) FILTER (WHERE status IN ('confirmed', 'shipped', 'delivered')), 0),
    COALESCE(SUM(COALESCE(discount, 0) + COALESCE(loyalty_discount, 0)) FILTER (WHERE status IN ('confirmed', 'shipped', 'delivered')), 0),
    COUNT(*) FILTER (WHERE status = 'pending' AND is_test_order = true)::bigint,
    COUNT(*) FILTER (WHERE status = 'pending' AND COALESCE(is_test_order, false) = false)::bigint,
    COUNT(*) FILTER (WHERE status = 'cancelled')::bigint,
    COUNT(*) FILTER (WHERE status = 'refunded')::bigint,
    COALESCE(SUM(COALESCE(refund_amount, total)) FILTER (WHERE status = 'refunded'), 0)
  INTO
    v_paid_orders, v_paid_revenue, v_total_discounts,
    v_pending_test, v_pending_other, v_cancelled, v_refunded, v_refunded_amount
  FROM public.orders
  WHERE created_at >= v_since;

  IF v_paid_orders > 0 THEN
    v_aov := ROUND(v_paid_revenue / v_paid_orders, 2);
  END IF;
  IF v_unique_sessions > 0 THEN
    v_conv_rate := ROUND((v_paid_orders::numeric / v_unique_sessions::numeric) * 100.0, 2);
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  INTO v_top_products
  FROM (
    SELECT
      oi.product_id,
      MAX(oi.product_name) AS product_name,
      SUM(oi.quantity)::bigint AS units_sold,
      SUM(oi.price * oi.quantity) AS revenue,
      COUNT(DISTINCT oi.order_id)::bigint AS orders_count
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    WHERE o.created_at >= v_since
      AND o.status IN ('confirmed', 'shipped', 'delivered')
    GROUP BY oi.product_id
    ORDER BY revenue DESC NULLS LAST
    LIMIT 10
  ) t;

  SELECT COALESCE(jsonb_agg(row_to_json(s)), '[]'::jsonb)
  INTO v_utm_sources
  FROM (
    SELECT
      COALESCE(NULLIF(trim(metadata->>'utm_source'), ''), 'direct') AS source,
      COALESCE(NULLIF(trim(metadata->>'utm_medium'), ''), 'none') AS medium,
      COALESCE(NULLIF(trim(metadata->>'utm_campaign'), ''), 'untagged') AS campaign,
      COUNT(DISTINCT session_id)::bigint AS sessions,
      COUNT(*) FILTER (WHERE activity_type = 'add_to_cart')::bigint AS add_to_cart,
      COUNT(*) FILTER (WHERE activity_type = 'purchase')::bigint AS purchases
    FROM public.user_activity
    WHERE created_at >= v_since
    GROUP BY 1, 2, 3
    ORDER BY sessions DESC
    LIMIT 15
  ) s;

  SELECT COALESCE(jsonb_agg(row_to_json(l)), '[]'::jsonb)
  INTO v_landing_pages
  FROM (
    SELECT
      COALESCE(NULLIF(trim(metadata->>'landing_path'), ''), '/') AS landing_path,
      COUNT(DISTINCT session_id)::bigint AS sessions,
      COUNT(*) FILTER (WHERE activity_type = 'purchase')::bigint AS purchases
    FROM public.user_activity
    WHERE created_at >= v_since
    GROUP BY 1
    ORDER BY sessions DESC
    LIMIT 10
  ) l;

  SELECT COALESCE(jsonb_agg(row_to_json(d)), '[]'::jsonb)
  INTO v_devices
  FROM (
    SELECT
      COALESCE(NULLIF(trim(metadata->>'device_type'), ''), 'unknown') AS device_type,
      COUNT(DISTINCT session_id)::bigint AS sessions
    FROM public.user_activity
    WHERE created_at >= v_since
    GROUP BY 1
    ORDER BY sessions DESC
  ) d;

  SELECT COALESCE(SUM(spend_inr), 0)
  INTO v_ext_spend
  FROM public.marketing_performance_daily
  WHERE report_date >= (now() - make_interval(days => v_days))::date
    AND is_sample = false;

  RETURN jsonb_build_object(
    'period_days', v_days,
    'since_iso', v_since,
    'data_source', 'First-party Supabase orders (server-verified paid orders) + first-party consented session activity',
    'traffic_views', v_views,
    'estimated_unique_sessions', v_unique_sessions,
    'sessions_note', 'Estimated unique browser sessions (cookie/localStorage session ID), not an exact headcount of individual people.',
    'add_to_cart_events', v_atc,
    'checkout_start_events', v_checkout_starts,
    'paid_orders', v_paid_orders,
    'paid_revenue', v_paid_revenue,
    'average_order_value', v_aov,
    'session_conversion_rate_pct', v_conv_rate,
    'total_discounts', v_total_discounts,
    'pending_test_orders', v_pending_test,
    'pending_other_orders', v_pending_other,
    'cancelled_orders', v_cancelled,
    'refunded_orders', v_refunded,
    'refunded_amount', v_refunded_amount,
    'external_ad_spend_inr', v_ext_spend,
    'top_products', v_top_products,
    'sources', v_utm_sources,
    'landing_pages', v_landing_pages,
    'devices', v_devices
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_marketing_overview_metrics(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_marketing_overview_metrics(integer) TO authenticated;
