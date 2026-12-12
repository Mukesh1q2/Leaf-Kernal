import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  bookOrderOnBigship,
  downloadBigshipDocument,
  getBigshipCourierRates,
  getBigshipCredentialStatus,
  listBigshipWarehouses,
  loginBigship,
} from "../_shared/bigship-client.ts";

const ALLOWED_ORIGINS = [
  "https://leafandkernel.com",
  "https://www.leafandkernel.com",
  "http://localhost:8080",
  "http://localhost:3000",
  "http://localhost:5173",
];

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return json({ success: false, error: "Authentication required" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceKey);

    const token = authHeader.replace("Bearer ", "").trim();
    const { data: { user }, error: authErr } = await supabase.auth.getUser(token);
    if (authErr || !user) {
      return json({ success: false, error: "Invalid session token" }, 401);
    }

    const { data: roles } = await supabase
      .from("user_roles")
      .select("role, is_master")
      .eq("user_id", user.id)
      .in("role", ["admin", "inventory_manager", "customer_support"]);

    if (!roles || roles.length === 0) {
      return json({ success: false, error: "Insufficient permissions for Bigship fulfillment" }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "create_and_book").trim();

    if (action === "check_status") {
      const status = getBigshipCredentialStatus();
      return json({ success: true, ...status });
    }

    if (action === "list_warehouses") {
      const bToken = await loginBigship();
      const warehouses = await listBigshipWarehouses(bToken);
      return json({ success: true, warehouses });
    }

    if (action === "quote_rates") {
      const orderId = String(body.order_id || "").trim();
      if (!orderId) return json({ success: false, error: "order_id is required" }, 400);

      const { data: deliv } = await supabase
        .from("deliveries")
        .select("bigship_order_id")
        .eq("order_id", orderId)
        .maybeSingle();

      if (!deliv?.bigship_order_id) {
        return json({ success: false, error: "Order has not been drafted on Bigship yet." }, 400);
      }

      const bToken = await loginBigship();
      const rates = await getBigshipCourierRates(bToken, deliv.bigship_order_id);
      return json({ success: true, rates });
    }

    if (action === "download_document") {
      const orderId = String(body.order_id || "").trim();
      const docType = String(body.document_type || "label").trim() as "label" | "manifest" | "invoice" | "ewaybill";
      if (!orderId) return json({ success: false, error: "order_id is required" }, 400);
      if (!["label", "manifest", "invoice", "ewaybill"].includes(docType)) {
        return json({ success: false, error: "Invalid document_type" }, 400);
      }

      const { data: deliv } = await supabase
        .from("deliveries")
        .select("bigship_order_id")
        .eq("order_id", orderId)
        .maybeSingle();

      if (!deliv?.bigship_order_id) {
        return json({ success: false, error: "Order does not have a Bigship Order ID yet." }, 400);
      }

      const bToken = await loginBigship();
      const doc = await downloadBigshipDocument(bToken, deliv.bigship_order_id, docType);
      return json({ success: true, ...doc });
    }

    if (action === "create_and_book") {
      const orderId = String(body.order_id || "").trim();
      if (!orderId) return json({ success: false, error: "order_id is required" }, 400);

      const explicitCourierId = body.courier_id ? Number(body.courier_id) : null;
      const result = await bookOrderOnBigship({
        supabase,
        orderId,
        explicitCourierId,
        forceRetry: Boolean(body.force_retry),
        actorUserId: user.id,
      });

      return json(result, result.success ? 200 : 422);
    }

    return json({ success: false, error: `Unknown action: ${action}` }, 400);
  } catch (err: any) {
    console.error("[bigship-dispatch]", err);
    return json({ success: false, error: err?.message || "Bigship dispatch error" }, 500);
  }
});
