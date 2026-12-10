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

function buildNormalizedAddress(raw: any, fallbackEmail: string, fallbackName: string) {
  if (!raw || typeof raw !== "object") return null;
  const fullName = String(raw.full_name || raw.name || fallbackName || "").trim();
  const street = String(raw.address_line1 || raw.street || "").trim();
  const line2 = String(raw.address_line2 || "").trim();
  const city = String(raw.city || "").trim();
  const state = String(raw.state || "").trim();
  const pincode = String(raw.pincode || "").replace(/\D/g, "").slice(0, 6);
  const phone = String(raw.phone || "").trim();
  const email = String(raw.email || fallbackEmail || "").trim().toLowerCase();

  if (!fullName || !street || !city || !state || !/^\d{6}$/.test(pincode) || phone.replace(/\D/g, "").length < 10) {
    return null;
  }

  return {
    name: fullName,
    full_name: fullName,
    email,
    phone,
    street,
    address_line1: street,
    address_line2: line2 || null,
    city,
    state,
    pincode,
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
    const redeemPoints = Math.max(0, parseInt(body?.redeem_points ?? 0, 10) || 0);
    const couponCode = typeof body?.coupon_code === "string" ? body.coupon_code.trim().toUpperCase() : null;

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

    const addressSnapshot = buildNormalizedAddress(
      addressSource,
      user.email || "",
      String(user.user_metadata?.full_name || "")
    );

    if (!addressSnapshot) {
      return new Response(JSON.stringify({
        error: "Please enter a valid shipping address (name, 10-digit phone, street, city, state, and 6-digit PIN code) before checkout.",
      }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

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

      // Prorate bundle price cleanly onto component order_items so inventory triggers deduct component SKUs
      let remainingPaise = Math.round(bundleLineTotal * 100);
      bItems.forEach((bi: any, idx: number) => {
        const p = bi.products;
        if (!p.is_active) {
          throw new Error(`Product "${p.name}" inside bundle "${bundle.name}" is inactive.`);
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

    for (const entry of stockDemand.values()) {
      if (entry.stock < entry.demanded) {
        return new Response(JSON.stringify({
          error: entry.stock <= 0
            ? `"${entry.name}" is out of stock.`
            : `Only ${entry.stock} unit(s) of "${entry.name}" left in stock (requested ${entry.demanded}).`,
        }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // 4. Loyalty redemption & store shipping threshold
    const { data: settingsRows } = await supabase
      .from("site_settings")
      .select("key, value")
      .in("key", ["loyalty_redeem_rate", "loyalty_max_redeem_pct", "free_shipping_threshold"]);

    const settingsMap = new Map((settingsRows || []).map((r: any) => [r.key, r.value]));
    const freeShippingThreshold = Math.max(1, Number(settingsMap.get("free_shipping_threshold")) || 999);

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

    let shipping = subtotal >= freeShippingThreshold ? 0 : 79;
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

    // 6. Create pending order with authoritative snapshot
    const { data: order, error: orderError } = await supabase
      .from("orders")
      .insert({
        user_id: user.id,
        subtotal: Number(subtotal.toFixed(2)),
        shipping,
        total: Number(total.toFixed(2)),
        status: "pending",
        loyalty_points_redeemed: loyaltyPointsApplied,
        loyalty_discount: loyaltyDiscount,
        coupon_discount: couponDiscount,
        coupon_code: couponCode,
        coupon_id: validatedCouponId,
        discount: totalDiscount,
        address_snapshot: addressSnapshot,
      })
      .select()
      .single();

    if (orderError) throw orderError;

    if (loyaltyPointsApplied > 0) {
      await supabase.from("loyalty_points").insert({
        user_id: user.id,
        points: -loyaltyPointsApplied,
        type: "redeem",
        order_id: order.id,
        description: "Redeemed at checkout",
      });
    }

    const dbOrderItems = preparedOrderItems.map(({ category_id: _c, ...rest }) => ({
      order_id: order.id,
      ...rest,
    }));
    const { error: itemsErr } = await supabase.from("order_items").insert(dbOrderItems);
    if (itemsErr) throw itemsErr;

    // 7. Create Razorpay Order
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
        receipt: order.id,
        notes: {
          order_id: order.id,
          user_id: user.id,
        },
      }),
    });

    if (!rzpResponse.ok) {
      const errBody = await rzpResponse.text();
      return new Response(JSON.stringify({ error: `Razorpay API error: ${errBody}` }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const rzpOrder = await rzpResponse.json();

    const { error: bindErr } = await supabase
      .from("orders")
      .update({ stripe_session_id: rzpOrder.id })
      .eq("id", order.id);
    if (bindErr) throw bindErr;

    return new Response(JSON.stringify({
      order_id: order.id,
      razorpay_order_id: rzpOrder.id,
      razorpay_key_id: razorpayKeyId,
      amount: rzpOrder.amount,
      currency: rzpOrder.currency,
      user_email: addressSnapshot.email || user.email,
      user_name: addressSnapshot.name || user.user_metadata?.full_name || "",
      user_phone: addressSnapshot.phone || "",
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
