import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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

function normalizeIndianMobile(rawPhone: unknown): string | null {
  let digits = String(rawPhone ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

function buildNormalizedAddress(
  raw: any,
  fallbackEmail: string,
  fallbackName: string
): { snapshot: Record<string, any> | null; error?: string; field?: string } {
  if (!raw || typeof raw !== "object") {
    return { snapshot: null, error: "Please select or enter a delivery address.", field: "address" };
  }
  const fullName = String(raw.full_name || raw.name || fallbackName || "").trim();
  const street = String(raw.address_line1 || raw.street || "").trim();
  const line2 = String(raw.address_line2 || "").trim();
  const city = String(raw.city || "").trim();
  const state = String(raw.state || "").trim();
  const pincode = String(raw.pincode || "").replace(/\D/g, "").slice(0, 6);
  const mobile = normalizeIndianMobile(raw.phone);
  const email = String(raw.email || fallbackEmail || "").trim().toLowerCase();

  if (fullName.length < 2) {
    return { snapshot: null, error: "Please enter the recipient's full name.", field: "full_name" };
  }
  if (!mobile) {
    return { snapshot: null, error: "Please enter a valid 10-digit Indian mobile number starting with 6–9.", field: "phone" };
  }
  if (street.length < 5) {
    return { snapshot: null, error: "Please enter a complete street/house address.", field: "address_line1" };
  }
  if (!city) {
    return { snapshot: null, error: "Please enter the delivery city.", field: "city" };
  }
  if (!state) {
    return { snapshot: null, error: "Please enter the delivery state.", field: "state" };
  }
  if (!/^[1-9]\d{5}$/.test(pincode)) {
    return { snapshot: null, error: "Please enter a valid 6-digit Indian PIN code (cannot start with 0).", field: "pincode" };
  }

  return {
    snapshot: {
      name: fullName,
      full_name: fullName,
      email,
      phone: mobile,
      street,
      address_line1: street,
      address_line2: line2 || null,
      city,
      state,
      pincode,
    },
  };
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Not authenticated" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const razorpayKeyId = Deno.env.get("RAZORPAY_KEY_ID");
    const razorpayKeySecret = Deno.env.get("RAZORPAY_KEY_SECRET");

    if (!razorpayKeyId || !razorpayKeySecret) {
      return new Response(JSON.stringify({ error: "Razorpay is not configured yet. Please add your Razorpay API keys." }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(supabaseUrl, serviceKey);

    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: userError } = await supabase.auth.getUser(token);
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Invalid token or expired session" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};

    // Support releasing a dismissed pending checkout cleanly
    if (body?.action === "release_pending" && body?.order_id) {
      const { data: released } = await supabase.rpc("release_pending_checkout", {
        p_order_id: body.order_id,
        p_user_id: user.id,
      });
      return new Response(JSON.stringify({ success: true, released: Boolean(released) }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (body?.previous_pending_order_id) {
      await supabase.rpc("release_pending_checkout", {
        p_order_id: body.previous_pending_order_id,
        p_user_id: user.id,
      });
    }

    const redeemPoints = Math.max(0, parseInt(body?.redeem_points ?? 0, 10) || 0);
    const couponCode = typeof body?.coupon_code === "string" ? body.coupon_code.trim().toUpperCase() : null;
    const idempotencyKey = typeof body?.idempotency_key === "string"
      ? body.idempotency_key.trim().slice(0, 128)
      : null;

    // 1. Resolve & validate shipping address snapshot
    let addressSource = body?.address || null;
    if (!addressSource && body?.address_id) {
      const { data: selectedAddr } = await supabase
        .from("addresses")
        .select("*")
        .eq("id", body.address_id)
        .eq("user_id", user.id)
        .maybeSingle();
      addressSource = selectedAddr;
    }
    if (!addressSource) {
      const { data: defaultAddr } = await supabase
        .from("addresses")
        .select("*")
        .eq("user_id", user.id)
        .order("is_default", { ascending: false })
        .limit(1)
        .maybeSingle();
      addressSource = defaultAddr;
    }

    const addrResult = buildNormalizedAddress(
      addressSource,
      user.email || "",
      String(user.user_metadata?.full_name || "")
    );

    if (!addrResult.snapshot) {
      return new Response(JSON.stringify({
        error: addrResult.error || "Please enter a valid delivery address.",
        field: addrResult.field,
      }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const addressSnapshot = addrResult.snapshot;

    // 2. Fetch cart items and cart bundles with full category & stock metadata
    const [{ data: cartItems, error: cartError }, { data: cartBundles, error: bundleErr }] = await Promise.all([
      supabase
        .from("cart_items")
        .select("quantity, product_id, products:product_id(id, name, price, image_url, category_id, stock_quantity, is_active)")
        .eq("user_id", user.id),
      supabase
        .from("cart_bundles" as any)
        .select("quantity, bundle_id, product_bundles:bundle_id(id, name, bundle_price, is_active, bundle_items(quantity, product_id, products:product_id(id, name, price, image_url, category_id, stock_quantity, is_active)))")
        .eq("user_id", user.id),
    ]);

    if (cartError) throw cartError;
    if (bundleErr && !bundleErr.message?.includes("does not exist")) throw bundleErr;

    const validCartItems = (cartItems || []).filter((i: any) => i.products);
    const validCartBundles = (cartBundles || []).filter((b: any) => b.product_bundles);

    if (validCartItems.length === 0 && validCartBundles.length === 0) {
      return new Response(JSON.stringify({ error: "Cart is empty" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 3. Validate product active state, aggregate stock demand & compute subtotal
    const stockDemand = new Map<string, { name: string; stock: number; demanded: number }>();
    const recordDemand = (p: any, qty: number) => {
      const existing = stockDemand.get(p.id) || {
        name: p.name,
        stock: Number(p.stock_quantity ?? 0),
        demanded: 0,
      };
      existing.demanded += qty;
      stockDemand.set(p.id, existing);
    };

    let subtotal = 0;
    const preparedOrderItems: Array<{
      product_id: string;
      product_name: string;
      product_image: string | null;
      price: number;
      quantity: number;
      category_id: string | null;
      bundle_id?: string | null;
      bundle_name?: string | null;
    }> = [];

    for (const item of validCartItems as any[]) {
      const product = item.products;
      if (!product.is_active) {
        return new Response(JSON.stringify({ error: `"${product.name}" is currently unavailable.` }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      recordDemand(product, item.quantity);
      subtotal += Number(product.price) * item.quantity;
      preparedOrderItems.push({
        product_id: product.id,
        product_name: product.name,
        product_image: product.image_url,
        price: Number(product.price),
        quantity: item.quantity,
        category_id: product.category_id || null,
      });
    }

    for (const cb of validCartBundles as any[]) {
      const bundle = cb.product_bundles;
      if (!bundle.is_active) {
        return new Response(JSON.stringify({ error: `Bundle "${bundle.name}" is currently unavailable.` }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const bItems = (bundle.bundle_items || []).filter((bi: any) => bi.products);
      if (bItems.length === 0) {
        return new Response(JSON.stringify({ error: `Bundle "${bundle.name}" has no active items.` }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const bundleLineTotal = Number(bundle.bundle_price) * cb.quantity;
      const origBundleSum = bItems.reduce(
        (sum: number, bi: any) => sum + Number(bi.products.price || 0) * Number(bi.quantity || 1) * cb.quantity,
        0
      );

      subtotal += bundleLineTotal;

      let remainingPaise = Math.round(bundleLineTotal * 100);
      bItems.forEach((bi: any, idx: number) => {
        const p = bi.products;
        if (!p.is_active) {
          return new Response(
            JSON.stringify({ error: `Product "${p.name}" inside bundle "${bundle.name}" is inactive.` }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        const totalQty = Number(bi.quantity || 1) * cb.quantity;
        recordDemand(p, totalQty);

        let itemTotalPaise: number;
        if (idx === bItems.length - 1 || origBundleSum <= 0) {
          itemTotalPaise = Math.max(0, remainingPaise);
        } else {
          const share = (Number(p.price || 0) * totalQty) / origBundleSum;
          itemTotalPaise = Math.round(bundleLineTotal * 100 * share);
          remainingPaise -= itemTotalPaise;
        }
        const effectiveUnitPrice = Number(((itemTotalPaise / 100) / totalQty).toFixed(2));
        preparedOrderItems.push({
          product_id: p.id,
          product_name: `${p.name} (${bundle.name})`,
          product_image: p.image_url,
          price: effectiveUnitPrice,
          quantity: totalQty,
          category_id: p.category_id || null,
          bundle_id: bundle.id,
          bundle_name: bundle.name,
        });
      });
    }

    // 4. Loyalty redemption, pincode serviceability flag, & store shipping settings
    const { data: settingsRows } = await supabase
      .from("site_settings")
      .select("key, value")
      .in("key", [
        "loyalty_redeem_rate",
        "loyalty_max_redeem_pct",
        "free_shipping_threshold",
        "standard_shipping_fee",
        "pincode_check_enabled",
      ]);

    const settingsMap = new Map((settingsRows || []).map((r: any) => [r.key, r.value]));
    const manualServiceabilityReview = settingsMap.get("pincode_check_enabled") === "false";
    const freeShippingThreshold = Math.max(1, Number(settingsMap.get("free_shipping_threshold")) || 999);
    const rawShippingFee = settingsMap.get("standard_shipping_fee");
    const standardShippingFee =
      rawShippingFee !== undefined && rawShippingFee !== null && rawShippingFee !== "" && !Number.isNaN(Number(rawShippingFee))
        ? Math.max(0, Number(rawShippingFee))
        : 79;

    let loyaltyDiscount = 0;
    let loyaltyPointsApplied = 0;
    if (redeemPoints > 0) {
      const rate = Number(settingsMap.get("loyalty_redeem_rate")) || 10;
      const maxPct = Number(settingsMap.get("loyalty_max_redeem_pct")) || 50;
      const maxPoints = Math.floor((subtotal * maxPct / 100) * rate);

      const { data: bal } = await supabase
        .from("loyalty_balances")
        .select("total_points")
        .eq("user_id", user.id)
        .maybeSingle();
      const balance = (bal as any)?.total_points || 0;
      loyaltyPointsApplied = Math.min(redeemPoints, maxPoints, balance);
      loyaltyDiscount = Math.round((loyaltyPointsApplied / Math.max(rate, 1)) * 100) / 100;
    }

    // 5. Coupon validation (with category_id intact)
    let couponDiscount = 0;
    let validatedCouponId: string | null = null;
    let freeShippingCoupon = false;

    if (couponCode) {
      const cartItemsPayload = preparedOrderItems.map((item) => ({
        product_id: item.product_id,
        category_id: item.category_id,
        price: item.price,
        quantity: item.quantity,
      }));

      const { data: valResult, error: valErr } = await supabase.rpc("validate_coupon", {
        p_code: couponCode,
        p_subtotal: subtotal,
        p_cart_items: cartItemsPayload,
        p_user_id: user.id,
      });

      if (valErr || !valResult || !valResult.valid) {
        return new Response(JSON.stringify({ error: valResult?.error || "Invalid or ineligible coupon code" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      couponDiscount = Number(valResult.discount_amount) || 0;
      validatedCouponId = valResult.coupon_id;
      freeShippingCoupon = Boolean(valResult.free_shipping);
    }

    let shipping = subtotal >= freeShippingThreshold ? 0 : standardShippingFee;
    if (freeShippingCoupon) {
      shipping = 0;
    }

    const totalDiscount = Math.min(subtotal, loyaltyDiscount + couponDiscount);
    const total = Math.max(subtotal + shipping - totalDiscount, 0);
    const amountInPaise = Math.round(total * 100);

    if (amountInPaise < 100) {
      return new Response(JSON.stringify({ error: "Order amount must be at least 100 paise (₹1.00)" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // 6. Idempotent reuse: if an active pending order already exists for this idempotency_key with matching amount
    if (idempotencyKey) {
      const { data: existingOrder } = await supabase
        .from("orders")
        .select("id, status, stripe_session_id, total")
        .eq("user_id", user.id)
        .eq("checkout_idempotency_key", idempotencyKey)
        .maybeSingle();

      if (existingOrder) {
        if (["confirmed", "shipped", "delivered"].includes(existingOrder.status)) {
          return new Response(JSON.stringify({
            error: "This checkout session was already paid and confirmed.",
            already_confirmed: true,
            order_id: existingOrder.id,
          }), {
            status: 409,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const existingPaise = Math.round(Number(existingOrder.total) * 100);
        if (
          existingOrder.status === "pending" &&
          existingOrder.stripe_session_id?.startsWith("order_") &&
          existingPaise === amountInPaise
        ) {
          // Verify active reservation still exists (extend / check stock)
          const { data: activeRes } = await supabase
            .from("stock_reservations")
            .select("id")
            .eq("order_id", existingOrder.id)
            .eq("status", "active")
            .gt("expires_at", new Date().toISOString())
            .limit(1);

          if (activeRes && activeRes.length > 0) {
            return new Response(JSON.stringify({
              order_id: existingOrder.id,
              razorpay_order_id: existingOrder.stripe_session_id,
              razorpay_key_id: razorpayKeyId,
              amount: amountInPaise,
              currency: "INR",
              subtotal: Number(subtotal.toFixed(2)),
              shipping,
              discount: totalDiscount,
              total: Number(total.toFixed(2)),
              user_email: addressSnapshot.email || user.email,
              user_name: addressSnapshot.name || user.user_metadata?.full_name || "",
              user_phone: addressSnapshot.phone || "",
              reused: true,
            }), {
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }

          // Previous hold expired: release old pending order & create a fresh checkout attempt below
          await supabase.rpc("release_pending_checkout", {
            p_order_id: existingOrder.id,
            p_user_id: user.id,
          });
          await supabase
            .from("orders")
            .update({ checkout_idempotency_key: null })
            .eq("id", existingOrder.id);
        } else if (existingOrder.status === "pending") {
          await supabase.rpc("release_pending_checkout", {
            p_order_id: existingOrder.id,
            p_user_id: user.id,
          });
          await supabase
            .from("orders")
            .update({ checkout_idempotency_key: null })
            .eq("id", existingOrder.id);
        }
      }
    }

    // 7. Pre-check stock minus active reservations before calling Razorpay
    const productIds = Array.from(stockDemand.keys());
    const reservedMap = new Map<string, number>();
    if (productIds.length > 0) {
      const { data: reservedRows } = await supabase.rpc("get_reserved_stock_for_products", {
        p_product_ids: productIds,
      });
      (reservedRows || []).forEach((r: any) => {
        reservedMap.set(r.product_id, Number(r.reserved_qty || 0));
      });
    }

    for (const [productId, entry] of stockDemand.entries()) {
      const available = Math.max(0, entry.stock - (reservedMap.get(productId) || 0));
      if (available < entry.demanded) {
        return new Response(JSON.stringify({
          error: available <= 0
            ? `"${entry.name}" is out of stock (or temporarily reserved by another active checkout).`
            : `Only ${available} unit(s) of "${entry.name}" available (requested ${entry.demanded}).`,
        }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // 8. Create Razorpay Order FIRST so Razorpay failure leaves zero orphan DB rows or loyalty deductions
    const pendingOrderId = crypto.randomUUID();
    const razorpayAuth = btoa(`${razorpayKeyId}:${razorpayKeySecret}`);
    const rzpResponse = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Basic ${razorpayAuth}`,
      },
      body: JSON.stringify({
        amount: amountInPaise,
        currency: "INR",
        receipt: pendingOrderId,
        notes: {
          order_id: pendingOrderId,
          user_id: user.id,
        },
      }),
    });

    if (!rzpResponse.ok) {
      const errBody = await rzpResponse.text();
      return new Response(JSON.stringify({ error: `Razorpay API error: ${errBody}` }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const rzpOrder = await rzpResponse.json();

    // 9. Atomically insert order + order_items + loyalty redemption + 15-min stock reservation
    const dbOrderItems = preparedOrderItems.map(({ category_id: _c, ...rest }) => rest);
    const { error: atomicErr } = await supabase.rpc("create_checkout_order_atomic", {
      p_order_id: pendingOrderId,
      p_user_id: user.id,
      p_idempotency_key: idempotencyKey,
      p_razorpay_order_id: rzpOrder.id,
      p_subtotal: Number(subtotal.toFixed(2)),
      p_shipping: shipping,
      p_total: Number(total.toFixed(2)),
      p_loyalty_points: loyaltyPointsApplied,
      p_loyalty_discount: loyaltyDiscount,
      p_coupon_discount: couponDiscount,
      p_coupon_code: couponCode,
      p_coupon_id: validatedCouponId,
      p_discount: totalDiscount,
      p_address_snapshot: addressSnapshot,
      p_items: dbOrderItems,
      p_reservation_ttl_minutes: 15,
    });

    if (atomicErr) {
      const isConflict = atomicErr.code === "22003" || atomicErr.code === "22023" || atomicErr.code === "P0002";
      return new Response(JSON.stringify({ error: atomicErr.message || "Unable to reserve stock or create order." }), {
        status: isConflict ? 409 : 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (manualServiceabilityReview) {
      await supabase
        .from("orders")
        .update({ manual_serviceability_review: true })
        .eq("id", pendingOrderId);
    }

    return new Response(JSON.stringify({
      order_id: pendingOrderId,
      razorpay_order_id: rzpOrder.id,
      razorpay_key_id: razorpayKeyId,
      amount: rzpOrder.amount,
      currency: rzpOrder.currency,
      subtotal: Number(subtotal.toFixed(2)),
      shipping,
      discount: totalDiscount,
      total: Number(total.toFixed(2)),
      user_email: addressSnapshot.email || user.email,
      user_name: addressSnapshot.name || user.user_metadata?.full_name || "",
      user_phone: addressSnapshot.phone || "",
      reused: false,
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
