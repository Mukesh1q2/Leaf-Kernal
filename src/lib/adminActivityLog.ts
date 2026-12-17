import { supabase } from "@/integrations/supabase/client";

const SENSITIVE_KEY_PATTERN = /(password|secret|token|api[_-]?key|email|phone|mobile|address|signature|pincode|pin_code|rzp|razorpay)/i;

function sanitizeValue(key: string, value: unknown, depth = 0): unknown {
  if (depth > 4 || value === undefined) return undefined;
  if (value === null || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (SENSITIVE_KEY_PATTERN.test(key)) {
    return "[redacted]";
  }
  if (typeof value === "string") {
    return value.length > 160 ? `${value.slice(0, 157)}...` : value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue(key, item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [childKey, childVal] of Object.entries(value as Record<string, unknown>).slice(0, 25)) {
      const cleaned = sanitizeValue(childKey, childVal, depth + 1);
      if (cleaned !== undefined) {
        out[childKey] = cleaned;
      }
    }
    return out;
  }
  return String(value);
}

/**
 * Strips secrets and personal customer fields from audit log details before storing in admin_activity_log.
 */
export function sanitizeActivityDetails(details?: Record<string, unknown> | null): Record<string, unknown> {
  if (!details || typeof details !== "object") return {};
  return (sanitizeValue("root", details, 0) as Record<string, unknown>) || {};
}

export async function logAdminActivity(params: {
  action: "create" | "update" | "delete" | "publish" | "unpublish" | "rollback" | "status_change" | "import" | "refund";
  entityType: string;
  entityId?: string | null;
  summary?: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  details?: Record<string, unknown> | null;
}): Promise<void> {
  try {
    const { data } = await supabase.auth.getUser();
    const adminId = data?.user?.id;
    if (!adminId) return;

    const payloadDetails = sanitizeActivityDetails({
      ...(params.summary ? { summary: params.summary } : {}),
      ...(params.before ? { before: params.before } : {}),
      ...(params.after ? { after: params.after } : {}),
      ...(params.details || {}),
    });

    await supabase.from("admin_activity_log").insert({
      admin_id: adminId,
      action: params.action,
      entity_type: params.entityType,
      entity_id: params.entityId || null,
      details: payloadDetails as any,
    });
  } catch {
    // Audit log persistence must never crash primary CMS workflows
  }
}
