import { supabase } from "@/integrations/supabase/client";
import type { FeatureKey } from "./featureFlags";

export type MarketingCapabilityKey =
  | "marketing_overview"
  | "marketing_utm_builder"
  | "marketing_creatives"
  | "marketing_seo"
  | "marketing_product_feed"
  | "marketing_social_organic"
  | "marketing_meta_ads"
  | "marketing_google_ads"
  | "master_product_deletion"
  | "master_test_order_cleanup";

export type MarketingPermissionAction =
  | "read"
  | "draft"
  | "edit"
  | "submit_for_review"
  | "publish"
  | "delete";

export interface MarketingDelegation {
  id: string;
  user_id: string;
  capability_key: MarketingCapabilityKey;
  can_read: boolean;
  can_draft: boolean;
  can_edit: boolean;
  can_submit_for_review: boolean;
  can_publish: boolean;
  can_delete: boolean;
  expires_at: string | null;
  reason?: string | null;
  is_active: boolean;
  granted_by?: string;
  granted_by_email?: string | null;
  created_at?: string;
}

export interface MyMarketingAccess {
  is_master: boolean;
  roles: string[];
  delegations: MarketingDelegation[];
  enabled_flags: Record<string, boolean>;
}

export interface MarketingApprovalRequest {
  id: string;
  request_type:
    | "campaign_publish"
    | "ad_spend_change"
    | "social_publish"
    | "product_delete"
    | "test_order_cleanup"
    | "delegation_change";
  entity_type: string;
  entity_id: string | null;
  entity_label: string | null;
  payload: Record<string, any>;
  request_reason?: string | null;
  decision_note?: string | null;
  status: "pending" | "approved" | "rejected" | "executed" | "cancelled";
  requested_by: string;
  requested_by_email: string | null;
  reviewed_by: string | null;
  reviewed_by_email: string | null;
  review_note: string | null;
  reviewed_at: string | null;
  executed_at: string | null;
  created_at: string;
}

export interface ProductReferenceReport {
  product_id: string;
  name: string;
  slug: string;
  is_active: boolean;
  is_archived?: boolean;
  stock_quantity: number;
  references: {
    order_items: number;
    order_items_total?: number;
    bundle_items: number;
    product_reviews: number;
    reviews?: number;
    subscriptions: number;
    marketing_campaigns: number;
    stock_movements?: number;
    inventory_movements: number;
  };
  can_permanent_delete: boolean;
  blocking_reason: string | null;
}

export interface CleanableTestOrder {
  id: string;
  short_id: string;
  status: string;
  total: number;
  created_at: string;
  is_test_order: boolean;
  test_order_note: string | null;
  customer_label: string;
  payment_ref: string | null;
  delivery_status: string | null;
  tracking_id: string | null;
  email_sent_count: number;
  eligible_for_cleanup: boolean;
  block_reason: string | null;
}

export const MARKETING_CAPABILITY_LABELS: Record<MarketingCapabilityKey, string> = {
  marketing_overview: "Marketing Dashboard & Reports",
  marketing_utm_builder: "Campaign & UTM Link Builder",
  marketing_creatives: "Creative Library",
  marketing_seo: "SEO & Metadata Controls",
  marketing_product_feed: "Product Feed Management",
  marketing_social_organic: "Organic Social Publishing",
  marketing_meta_ads: "Meta Paid Ads & CAPI",
  marketing_google_ads: "Google Ads & GA4",
  master_product_deletion: "Individual Product Deletion",
  master_test_order_cleanup: "Pending Test-Order Cleanup",
};

export const DISALLOWED_HEALTH_CLAIMS_REGEX =
  /\b(cure|cures|cured|prevents?\s+disease|treats?\s+(?:diabetes|cancer|arthritis|PCOS|hypertension)|miracle\s+cure|guaranteed\s+weight\s+loss|clinically\s+proven\s+to\s+cure)\b/i;

export function containsDisallowedHealthClaim(text: string): boolean {
  return DISALLOWED_HEALTH_CLAIMS_REGEX.test(text || "");
}

/**
 * Normalizes UTM token inputs to lowercase ASCII slug tokens (`a-z0-9_-`) to prevent
 * inconsistent campaign reporting or malformed query parameters.
 */
export function normalizeUtmToken(value: string): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_-]/g, "")
    .replace(/_+/g, "_")
    .replace(/^[_-]+|[_-]+$/g, "")
    .slice(0, 64);
}

const PROHIBITED_UTM_VALUES_REGEX = /(quiz|concern|symptom|diabetes|pcos|gut_care|joint_care|disease)/i;

export function buildTrackedUtmUrl(input: {
  destinationPath: string;
  source: string;
  medium: string;
  campaign: string;
  content?: string;
  term?: string;
  baseUrl?: string;
}): { url: string; error?: string } {
  const baseUrl = input.baseUrl || "https://www.leafandkernel.com";
  const rawPath = (input.destinationPath || "/").trim();
  const safePath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;

  // Reject any quiz/health inference destination params
  if (rawPath.startsWith("/quiz") && rawPath.includes("?")) {
    return { url: "", error: "Do not embed quiz parameters or health answers in campaign tracking URLs." };
  }

  const source = normalizeUtmToken(input.source);
  const medium = normalizeUtmToken(input.medium);
  const campaign = normalizeUtmToken(input.campaign);
  const content = normalizeUtmToken(input.content || "");
  const term = normalizeUtmToken(input.term || "");

  if (!source || !medium || !campaign) {
    return {
      url: "",
      error: "Campaign source, medium, and campaign name are all required (letters, numbers, underscores, hyphens).",
    };
  }

  if (
    PROHIBITED_UTM_VALUES_REGEX.test(campaign) ||
    PROHIBITED_UTM_VALUES_REGEX.test(content) ||
    PROHIBITED_UTM_VALUES_REGEX.test(term)
  ) {
    return {
      url: "",
      error: "Keep health quiz goals, symptoms, or health condition terms out of external UTM parameters.",
    };
  }

  try {
    const parsed = new URL(safePath, baseUrl);
    if (parsed.origin !== baseUrl) {
      return { url: "", error: "Destination must remain on leafandkernel.com." };
    }
    parsed.searchParams.set("utm_source", source);
    parsed.searchParams.set("utm_medium", medium);
    parsed.searchParams.set("utm_campaign", campaign);
    if (content) parsed.searchParams.set("utm_content", content);
    if (term) parsed.searchParams.set("utm_term", term);
    return { url: parsed.toString() };
  } catch {
    return { url: "", error: "Invalid destination path." };
  }
}

export function canPerformMarketingAction(params: {
  access: MyMarketingAccess | null;
  capability: MarketingCapabilityKey;
  action?: MarketingPermissionAction;
  flags?: Record<string, { is_enabled?: boolean }>;
}): boolean {
  const { access, capability, action = "read", flags } = params;
  // Fail-closed: globally disabled features cannot be used via direct URL or state
  if (flags && flags[capability] && flags[capability].is_enabled === false) {
    return false;
  }
  if (access?.enabled_flags && access.enabled_flags[capability] === false) {
    return false;
  }
  if (!access) return false;
  if (access.is_master) return true;

  const del = (access.delegations || []).find(
    (d) =>
      d.capability_key === capability &&
      d.is_active &&
      (!d.expires_at || new Date(d.expires_at).getTime() > Date.now())
  );
  if (!del) return false;

  switch (action) {
    case "read":
      return Boolean(del.can_read);
    case "draft":
      return Boolean(del.can_draft);
    case "edit":
      return Boolean(del.can_edit);
    case "submit_for_review":
      return Boolean(del.can_submit_for_review);
    case "publish":
      return Boolean(del.can_publish);
    case "delete":
      return Boolean(del.can_delete);
    default:
      return false;
  }
}

export function hasAnyMarketingCenterAccess(
  access: MyMarketingAccess | null,
  flags?: Record<string, { is_enabled?: boolean }>
): boolean {
  if (!access) return false;
  if (access.is_master) return true;
  const centerCaps: MarketingCapabilityKey[] = [
    "marketing_overview",
    "marketing_utm_builder",
    "marketing_creatives",
    "marketing_seo",
    "marketing_product_feed",
    "marketing_social_organic",
    "marketing_meta_ads",
    "marketing_google_ads",
  ];
  return centerCaps.some((cap) =>
    canPerformMarketingAction({ access, capability: cap, action: "read", flags })
  );
}

export async function fetchMyMarketingAccess(): Promise<MyMarketingAccess> {
  const { data, error } = await (supabase.rpc as any)("get_my_marketing_access");
  if (error || !data) {
    return {
      is_master: false,
      roles: [],
      delegations: [],
      enabled_flags: {},
    };
  }
  return {
    is_master: Boolean(data.is_master),
    roles: Array.isArray(data.roles) ? data.roles : [],
    delegations: Array.isArray(data.delegations) ? data.delegations : [],
    enabled_flags: data.enabled_flags || {},
  };
}

export const MARKETING_FEATURE_KEYS: FeatureKey[] = [
  "marketing_overview",
  "marketing_utm_builder",
  "marketing_creatives",
  "marketing_seo",
  "marketing_product_feed",
  "marketing_social_organic",
  "marketing_meta_ads",
  "marketing_google_ads",
  "master_product_deletion",
  "master_test_order_cleanup",
];
