import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useCart } from "@/contexts/CartContext";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import {
  Minus,
  Plus,
  Trash2,
  ShoppingBag,
  ArrowRight,
  Loader2,
  Tag,
  Gift,
  MapPin,
  Package,
  Star,
  AlertCircle,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import PincodeChecker from "@/components/PincodeChecker";
import CartBundleUpsell from "@/components/CartBundleUpsell";
import { useLoyaltyBalance, useLoyaltySettings, computeMaxRedeemable, pointsToRupees } from "@/lib/loyalty";
import ProductImage from "@/components/ProductImage";
import { emitCommerceEvent } from "@/lib/commerceEvents";
import {
  validateCouponWithBackend,
  fetchStorefrontPromotions,
  formatDiscountLabel,
  formatCouponTerms,
  isOfferEligibleForProduct,
  type StorefrontCoupon,
  type CouponCartItem,
} from "@/lib/couponPromotions";
import { fetchFreeShippingThreshold } from "@/lib/announcements";
import { useStoreSettings } from "@/hooks/useStoreSettings";

declare global {
  interface Window {
    Razorpay: any;
  }
}

interface AppliedCouponInfo {
  code: string;
  discountAmount: number;
  discountType: "percentage" | "fixed" | "free_shipping";
  discountValue: number;
  maxDiscount?: number | null;
  freeShipping?: boolean;
  displayTitle?: string | null;
  displayMessage?: string | null;
}

interface SavedAddress {
  id: string;
  label?: string | null;
  full_name: string;
  phone: string;
  address_line1: string;
  address_line2?: string | null;
  city: string;
  state: string;
  pincode: string;
  is_default?: boolean | null;
}

const emptyShippingForm = {
  full_name: "",
  phone: "",
  address_line1: "",
  address_line2: "",
  city: "",
  state: "",
  pincode: "",
  label: "Home",
  saveToAccount: true,
};

const Cart = () => {
  const {
    items,
    bundleItems,
    subtotal,
    updateQuantity,
    removeFromCart,
    updateBundleQuantity,
    removeBundleFromCart,
    clearCart,
  } = useCart();
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { settings } = useStoreSettings();

  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [couponCode, setCouponCode] = useState("");
  const [couponLoading, setCouponLoading] = useState(false);
  const [appliedCoupon, setAppliedCoupon] = useState<AppliedCouponInfo | null>(null);
  const [availableOffers, setAvailableOffers] = useState<StorefrontCoupon[]>([]);
  const [freeShippingThreshold, setFreeShippingThreshold] = useState<number>(settings.free_shipping_threshold || 999);
  const { balance: loyaltyBalance, tier } = useLoyaltyBalance();
  const loyaltySettings = useLoyaltySettings();
  const [redeemPoints, setRedeemPoints] = useState(0);

  // Delivery address state
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [selectedAddressId, setSelectedAddressId] = useState<string>("");
  const [useNewAddress, setUseNewAddress] = useState(false);
  const [shippingForm, setShippingForm] = useState(emptyShippingForm);
  const [addressError, setAddressError] = useState<string | null>(null);

  useEffect(() => {
    setFreeShippingThreshold(settings.free_shipping_threshold || 999);
    fetchFreeShippingThreshold().then((thresh) => {
      if (thresh && thresh > 0) setFreeShippingThreshold(thresh);
    });
  }, [settings.free_shipping_threshold]);

  // Load saved addresses & profile defaults for authenticated shoppers
  useEffect(() => {
    if (!user) {
      setAddresses([]);
      setSelectedAddressId("");
      setUseNewAddress(true);
      return;
    }

    let mounted = true;
    setAddressesLoading(true);
    Promise.all([
      supabase
        .from("addresses")
        .select("id, label, full_name, phone, address_line1, address_line2, city, state, pincode, is_default")
        .eq("user_id", user.id)
        .order("is_default", { ascending: false })
        .order("created_at", { ascending: false }),
      supabase
        .from("profiles")
        .select("full_name, phone")
        .eq("user_id", user.id)
        .maybeSingle(),
    ]).then(([addrRes, profRes]) => {
      if (!mounted) return;
      const list = (addrRes.data || []) as SavedAddress[];
      setAddresses(list);
      if (list.length > 0) {
        const defaultAddr = list.find((a) => a.is_default) || list[0];
        setSelectedAddressId(defaultAddr.id);
        setUseNewAddress(false);
      } else {
        setSelectedAddressId("");
        setUseNewAddress(true);
      }
      const fallbackName = profRes.data?.full_name || (user.user_metadata?.full_name as string) || "";
      const fallbackPhone = profRes.data?.phone || "";
      setShippingForm((prev) => ({
        ...prev,
        full_name: prev.full_name || fallbackName,
        phone: prev.phone || fallbackPhone,
      }));
      setAddressesLoading(false);
    });

    return () => {
      mounted = false;
    };
  }, [user]);

  // Fetch active storefront promotions
  useEffect(() => {
    let mounted = true;
    fetchStorefrontPromotions().then((offers) => {
      if (mounted) {
        const applicable = offers.filter((offer) => {
          if (!offer.applicable_to || offer.applicable_to === "all") return true;
          return items.some((item) =>
            isOfferEligibleForProduct(offer, item.product_id, item.product?.category_id || null)
          );
        });
        setAvailableOffers(applicable);
      }
    });
    return () => {
      mounted = false;
    };
  }, [items]);

  const shipping = appliedCoupon?.freeShipping ? 0 : subtotal >= freeShippingThreshold ? 0 : 79;
  const discount = appliedCoupon ? appliedCoupon.discountAmount : 0;
  const maxRedeemable = computeMaxRedeemable(loyaltyBalance, subtotal, loyaltySettings);
  const loyaltyDiscount = pointsToRupees(redeemPoints, loyaltySettings.redeemRate);
  const total = Math.max(subtotal + shipping - discount - loyaltyDiscount, 0);

  const applyCoupon = async (overrideCode?: string) => {
    const code = (overrideCode || couponCode).trim().toUpperCase();
    if (!code) return;
    setCouponLoading(true);

    const cartItemsPayload: CouponCartItem[] = [
      ...items.map((i) => ({
        product_id: i.product_id,
        category_id: i.product?.category_id || null,
        price: i.product?.price || 0,
        quantity: i.quantity,
      })),
      ...bundleItems.map((b) => ({
        product_id: b.bundle_id,
        category_id: null,
        price: b.bundle?.bundle_price || 0,
        quantity: b.quantity,
      })),
    ];

    const result = await validateCouponWithBackend(code, subtotal, cartItemsPayload, user?.id);

    if (!result.valid) {
      toast({
        title: "Coupon cannot be applied",
        description: result.error || "This coupon code is not valid.",
        variant: "destructive",
      });
      setCouponLoading(false);
      return;
    }

    setAppliedCoupon({
      code: result.code || code,
      discountAmount: Number(result.discount_amount) || 0,
      discountType: result.discount_type || "percentage",
      discountValue: Number(result.discount_value) || 0,
      maxDiscount: result.max_discount,
      freeShipping: Boolean(result.free_shipping),
      displayTitle: result.display_title,
      displayMessage: result.display_message,
    });
    setCouponCode(result.code || code);

    toast({
      title: "Coupon applied!",
      description: `${result.code} applied successfully — saved ₹${(result.discount_amount || 0).toFixed(2)}${
        result.free_shipping ? " (Free Shipping)" : ""
      }`,
    });
    setCouponLoading(false);
  };

  const removeCoupon = () => {
    setAppliedCoupon(null);
    setCouponCode("");
  };

  const loadRazorpayScript = (): Promise<boolean> => {
    return new Promise((resolve) => {
      if (window.Razorpay) {
        resolve(true);
        return;
      }
      const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
      if (existing) {
        existing.addEventListener("load", () => resolve(true));
        existing.addEventListener("error", () => resolve(false));
        return;
      }
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  };

  const resolveCheckoutAddress = async (): Promise<{
    addressId?: string;
    address: Record<string, any>;
  } | null> => {
    setAddressError(null);

    if (!useNewAddress && selectedAddressId) {
      const selected = addresses.find((a) => a.id === selectedAddressId);
      if (selected) {
        const cleanPin = (selected.pincode || "").replace(/\D/g, "");
        const cleanPhone = (selected.phone || "").replace(/\D/g, "");
        if (!selected.full_name || !selected.address_line1 || !selected.city || !selected.state || cleanPin.length !== 6 || cleanPhone.length < 10) {
          setAddressError("Selected saved address is incomplete. Please update it or enter a complete delivery address.");
          return null;
        }
        return {
          addressId: selected.id,
          address: {
            full_name: selected.full_name,
            name: selected.full_name,
            phone: selected.phone,
            email: user?.email || "",
            address_line1: selected.address_line1,
            street: selected.address_line1,
            address_line2: selected.address_line2 || "",
            city: selected.city,
            state: selected.state,
            pincode: cleanPin,
          },
        };
      }
    }

    const full_name = shippingForm.full_name.trim();
    const phone = shippingForm.phone.trim();
    const address_line1 = shippingForm.address_line1.trim();
    const address_line2 = shippingForm.address_line2.trim();
    const city = shippingForm.city.trim();
    const state = shippingForm.state.trim();
    const pincode = shippingForm.pincode.replace(/\D/g, "").slice(0, 6);

    if (!full_name || !address_line1 || !city || !state) {
      setAddressError("Please fill in your full name, street address, city, and state.");
      return null;
    }
    if (phone.replace(/\D/g, "").length < 10) {
      setAddressError("Please enter a valid 10-digit mobile number for delivery updates.");
      return null;
    }
    if (!/^\d{6}$/.test(pincode)) {
      setAddressError("Please enter a valid 6-digit Indian PIN code.");
      return null;
    }

    let createdAddressId: string | undefined;
    if (user && shippingForm.saveToAccount) {
      const { data: savedRow } = await supabase
        .from("addresses")
        .insert({
          user_id: user.id,
          label: shippingForm.label || "Home",
          full_name,
          phone,
          address_line1,
          address_line2: address_line2 || null,
          city,
          state,
          pincode,
          is_default: addresses.length === 0,
        })
        .select("*")
        .maybeSingle();

      if (savedRow) {
        createdAddressId = savedRow.id;
        setAddresses((prev) => [savedRow as SavedAddress, ...prev]);
        setSelectedAddressId(savedRow.id);
        setUseNewAddress(false);
      }
    }

    return {
      addressId: createdAddressId,
      address: {
        full_name,
        name: full_name,
        phone,
        email: user?.email || "",
        address_line1,
        street: address_line1,
        address_line2,
        city,
        state,
        pincode,
      },
    };
  };

  const handleCheckout = async () => {
    if (!user) {
      toast({ title: "Please sign in", description: "You need to be logged in to checkout.", variant: "destructive" });
      navigate("/auth");
      return;
    }

    // Client-side stock sanity check
    for (const item of items) {
      const stock = item.product?.stock_quantity;
      if (stock !== null && stock !== undefined && item.quantity > stock) {
        toast({
          title: "Stock unavailable",
          description: `Only ${Math.max(0, stock)} unit(s) of ${item.product.name} left in stock.`,
          variant: "destructive",
        });
        return;
      }
    }

    const resolvedAddress = await resolveCheckoutAddress();
    if (!resolvedAddress) {
      toast({
        title: "Delivery address required",
        description: "Please select or enter a complete delivery address before paying.",
        variant: "destructive",
      });
      return;
    }

    setCheckoutLoading(true);
    try {
      emitCommerceEvent({
        eventName: "begin_checkout",
        itemCount: items.length + bundleItems.length,
        totalValue: total,
      });

      const loaded = await loadRazorpayScript();
      if (!loaded) throw new Error("Failed to load Razorpay payment gateway");

      let orderId = "";
      let razorpayOrderId = "";
      let razorpayKeyId = import.meta.env.VITE_RAZORPAY_KEY_ID || "";
      let orderAmount = Math.round(total * 100);
      let orderCurrency = "INR";
      let userEmail: string = user.email || "";
      let userName: string = resolvedAddress.address.full_name || (user.user_metadata?.full_name as string) || "";

      let createdSuccessfully = false;
      let edgeErrorMessage = "";

      // 1. Primary backend order creation via Supabase Edge Function
      try {
        const { data, error } = await supabase.functions.invoke("create-razorpay-order", {
          body: {
            redeem_points: redeemPoints,
            coupon_code: appliedCoupon?.code || undefined,
            address_id: resolvedAddress.addressId,
            address: resolvedAddress.address,
          },
        });

        if (!error && data && !data.error && (data.razorpay_order_id || data.order_id)) {
          orderId = data.order_id;
          razorpayOrderId = data.razorpay_order_id || data.order_id;
          razorpayKeyId = data.razorpay_key_id || razorpayKeyId;
          orderAmount = data.amount;
          orderCurrency = data.currency || "INR";
          userEmail = data.user_email || userEmail;
          userName = data.user_name || userName;
          createdSuccessfully = true;
        } else if (data?.error) {
          throw new Error(data.error);
        } else if (error) {
          edgeErrorMessage = error.message || "Payment service temporarily unavailable";
          throw new Error(edgeErrorMessage);
        }
      } catch (err: any) {
        edgeErrorMessage = err.message || edgeErrorMessage;
        if (!import.meta.env.DEV || (err.message && !err.message.includes("FunctionsFetchError"))) {
          throw err;
        }
      }

      // 2. Local development server fallback ONLY
      if (!createdSuccessfully) {
        if (!import.meta.env.DEV) {
          throw new Error(edgeErrorMessage || "Unable to create Razorpay order. Please try again.");
        }
        const res = await fetch("/api/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: Math.round(total * 100),
            currency: "INR",
            receipt: `rcpt_${Date.now()}`,
          }),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || "Failed to create payment order");
        }

        const apiData = await res.json();
        orderId = apiData.order_id;
        razorpayOrderId = apiData.order_id;
        razorpayKeyId = apiData.razorpay_key_id || razorpayKeyId;
        orderAmount = apiData.amount;
        orderCurrency = apiData.currency || "INR";
      }

      // 3. Open Razorpay modal with order_id
      const options = {
        key: razorpayKeyId,
        amount: orderAmount,
        currency: orderCurrency,
        name: "Leaf & Kernel",
        description: "Superfood Order",
        order_id: razorpayOrderId,
        prefill: {
          email: userEmail,
          name: userName,
          contact: resolvedAddress.address.phone || "",
        },
        theme: { color: "#1A4D2E" },
        handler: async (response: any) => {
          try {
            let verified = false;
            let verifyErrorMsg = "";
            try {
              const { data: verifyData, error: verifyError } = await supabase.functions.invoke("verify-razorpay-payment", {
                body: {
                  razorpay_order_id: response.razorpay_order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature,
                  order_id: orderId,
                },
              });
              if (!verifyError && verifyData?.success) {
                verified = true;
              } else {
                verifyErrorMsg = verifyData?.error || verifyError?.message || "";
              }
            } catch (vErr: any) {
              verifyErrorMsg = vErr?.message || "";
            }

            if (!verified) {
              if (!import.meta.env.DEV) {
                throw new Error(verifyErrorMsg || "Payment verification failed. Please contact support with your payment ID.");
              }
              const vRes = await fetch("/api/verify-payment", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  razorpay_order_id: response.razorpay_order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature,
                  order_id: orderId,
                }),
              });

              if (!vRes.ok) {
                const vJson = await vRes.json().catch(() => ({}));
                throw new Error(vJson.error || "Payment signature verification failed");
              }
            }

            emitCommerceEvent({
              eventName: "purchase",
              orderId,
              totalValue: Number(orderAmount) / 100,
              itemCount: items.length + bundleItems.length,
            });

            await clearCart();
            toast({
              title: "Payment Successful!",
              description: `Transaction ID: ${response.razorpay_payment_id}. Your order confirmation has been sent.`,
            });
            navigate("/checkout/success");
          } catch (e: any) {
            toast({ title: "Payment verification failed", description: e.message, variant: "destructive" });
          } finally {
            setCheckoutLoading(false);
          }
        },
        modal: {
          ondismiss: () => {
            setCheckoutLoading(false);
            toast({ title: "Payment cancelled", description: "You can try again anytime." });
          },
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.on("payment.failed", (response: any) => {
        toast({
          title: "Payment failed",
          description: response.error?.description || "Payment could not be completed. Please try again.",
          variant: "destructive",
        });
        setCheckoutLoading(false);
      });
      rzp.open();
    } catch (e: any) {
      toast({ title: "Checkout failed", description: e.message, variant: "destructive" });
      setCheckoutLoading(false);
    }
  };

  const isEmpty = items.length === 0 && bundleItems.length === 0;

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container py-8 md:py-16">
        <h1 className="text-3xl font-heading font-bold text-foreground mb-8">Your Cart</h1>

        {isEmpty ? (
          <div className="text-center py-16">
            <ShoppingBag size={48} className="text-muted-foreground mx-auto mb-4" />
            <h2 className="text-xl font-heading font-semibold text-foreground mb-2">Your cart is empty</h2>
            <p className="text-muted-foreground mb-6">Discover our plant-powered superfoods</p>
            <Link
              to="/shop"
              className="inline-flex items-center gap-2 px-6 py-3 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-forest-light transition-colors"
            >
              Shop Now <ArrowRight size={16} />
            </Link>
          </div>
        ) : (
          <div className="grid lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2 space-y-4">
              {items.map((item) => {
                const maxStock = item.product.stock_quantity;
                const atStockLimit = maxStock !== null && maxStock !== undefined && item.quantity >= maxStock;
                return (
                  <div key={item.id} className="flex gap-4 p-4 bg-background border border-border rounded-xl">
                    <Link to={`/product/${item.product.slug}`} className="w-20 h-20 rounded-lg bg-cream-dark overflow-hidden shrink-0">
                      <ProductImage
                        src={item.product.image_url}
                        slug={item.product.slug}
                        name={item.product.name}
                        className="w-full h-full object-cover"
                      />
                    </Link>
                    <div className="flex-1 min-w-0">
                      <Link to={`/product/${item.product.slug}`} className="font-heading font-semibold text-foreground text-sm hover:text-secondary">
                        {item.product.name}
                      </Link>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="font-bold text-foreground">₹{item.product.price}</span>
                        {item.product.original_price && (
                          <span className="text-xs text-muted-foreground line-through">₹{item.product.original_price}</span>
                        )}
                      </div>
                      {maxStock !== null && maxStock !== undefined && maxStock <= 5 && maxStock > 0 && (
                        <p className="text-xs text-amber-700 mt-1">Only {maxStock} left in stock</p>
                      )}
                      <div className="flex items-center justify-between mt-3">
                        <div className="flex items-center border border-border rounded-lg">
                          <button
                            type="button"
                            onClick={() => updateQuantity(item.product_id, item.quantity - 1)}
                            aria-label={`Decrease quantity of ${item.product.name}`}
                            className="p-2 hover:bg-muted min-w-[36px] min-h-[36px] flex items-center justify-center"
                          >
                            <Minus size={14} />
                          </button>
                          <span className="px-3 text-sm">{item.quantity}</span>
                          <button
                            type="button"
                            disabled={atStockLimit}
                            onClick={() => updateQuantity(item.product_id, item.quantity + 1)}
                            aria-label={`Increase quantity of ${item.product.name}`}
                            className="p-2 hover:bg-muted min-w-[36px] min-h-[36px] flex items-center justify-center disabled:opacity-40"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeFromCart(item.product_id)}
                          aria-label={`Remove ${item.product.name} from cart`}
                          className="text-muted-foreground hover:text-destructive transition-colors p-2"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {bundleItems.map((bundleItem) => {
                const savings = Math.max(0, bundleItem.bundle.original_total - bundleItem.bundle.bundle_price);
                return (
                  <div key={bundleItem.id} className="flex gap-4 p-4 bg-secondary/5 border border-secondary/30 rounded-xl">
                    <Link to="/bundles" className="w-20 h-20 rounded-lg bg-cream-dark overflow-hidden shrink-0 flex items-center justify-center">
                      {bundleItem.bundle.image_url ? (
                        <img
                          src={bundleItem.bundle.image_url}
                          alt={bundleItem.bundle.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Package size={24} className="text-secondary" />
                      )}
                    </Link>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Link to="/bundles" className="font-heading font-semibold text-foreground text-sm hover:text-secondary">
                          {bundleItem.bundle.name}
                        </Link>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-secondary/15 text-secondary">
                          Combo Deal
                        </span>
                      </div>
                      {bundleItem.bundle.items.length > 0 && (
                        <p className="text-xs text-muted-foreground mt-1">
                          Includes:{" "}
                          {bundleItem.bundle.items
                            .map((comp) => `${comp.quantity}× ${comp.product_name || "Item"}`)
                            .join(", ")}
                        </p>
                      )}
                      <div className="flex items-center gap-2 mt-1">
                        <span className="font-bold text-foreground">₹{bundleItem.bundle.bundle_price.toFixed(0)}</span>
                        {bundleItem.bundle.original_total > bundleItem.bundle.bundle_price && (
                          <span className="text-xs text-muted-foreground line-through">
                            ₹{bundleItem.bundle.original_total.toFixed(0)}
                          </span>
                        )}
                        {savings > 0 && (
                          <span className="text-xs font-medium text-primary">Save ₹{savings.toFixed(0)}</span>
                        )}
                      </div>
                      <div className="flex items-center justify-between mt-3">
                        <div className="flex items-center border border-border rounded-lg bg-background">
                          <button
                            type="button"
                            onClick={() => updateBundleQuantity(bundleItem.bundle_id, bundleItem.quantity - 1)}
                            aria-label={`Decrease quantity of ${bundleItem.bundle.name}`}
                            className="p-2 hover:bg-muted min-w-[36px] min-h-[36px] flex items-center justify-center"
                          >
                            <Minus size={14} />
                          </button>
                          <span className="px-3 text-sm">{bundleItem.quantity}</span>
                          <button
                            type="button"
                            onClick={() => updateBundleQuantity(bundleItem.bundle_id, bundleItem.quantity + 1)}
                            aria-label={`Increase quantity of ${bundleItem.bundle.name}`}
                            className="p-2 hover:bg-muted min-w-[36px] min-h-[36px] flex items-center justify-center"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeBundleFromCart(bundleItem.bundle_id)}
                          aria-label={`Remove ${bundleItem.bundle.name} from cart`}
                          className="text-muted-foreground hover:text-destructive transition-colors p-2"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Delivery Address Block */}
              <div className="p-5 bg-background border border-border rounded-xl space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <MapPin size={18} className="text-primary" />
                    <h2 className="font-heading font-semibold text-base text-foreground">Delivery Address</h2>
                  </div>
                  {user && addresses.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setUseNewAddress(!useNewAddress);
                        setAddressError(null);
                      }}
                      className="text-xs font-semibold text-primary hover:underline"
                    >
                      {useNewAddress ? "Use a saved address" : "+ Add new address"}
                    </button>
                  )}
                </div>

                {addressError && (
                  <div className="flex items-start gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-xs text-destructive">
                    <AlertCircle size={15} className="shrink-0 mt-0.5" />
                    <span>{addressError}</span>
                  </div>
                )}

                {!user ? (
                  <p className="text-sm text-muted-foreground">
                    <Link to="/auth" className="text-primary font-semibold hover:underline">
                      Sign in
                    </Link>{" "}
                    to select a saved delivery address or enter your shipping details at checkout.
                  </p>
                ) : addressesLoading ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
                    <Loader2 size={14} className="animate-spin" /> Loading saved addresses...
                  </div>
                ) : !useNewAddress && addresses.length > 0 ? (
                  <div className="grid sm:grid-cols-2 gap-3">
                    {addresses.map((addr) => {
                      const active = selectedAddressId === addr.id;
                      return (
                        <button
                          key={addr.id}
                          type="button"
                          onClick={() => {
                            setSelectedAddressId(addr.id);
                            setAddressError(null);
                          }}
                          className={`text-left p-3.5 rounded-lg border transition-colors ${
                            active ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border hover:border-primary/40"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="font-semibold text-sm text-foreground">{addr.full_name}</span>
                            {addr.label && (
                              <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-muted text-muted-foreground">
                                {addr.label}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {addr.address_line1}
                            {addr.address_line2 ? `, ${addr.address_line2}` : ""}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {addr.city}, {addr.state} - {addr.pincode}
                          </p>
                          <p className="text-xs text-muted-foreground mt-1">Phone: {addr.phone}</p>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="ship-name" className="block text-xs font-medium text-foreground mb-1">
                        Full Name *
                      </label>
                      <input
                        id="ship-name"
                        type="text"
                        value={shippingForm.full_name}
                        onChange={(e) => setShippingForm((p) => ({ ...p, full_name: e.target.value }))}
                        placeholder="Recipient full name"
                        className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-background"
                      />
                    </div>
                    <div>
                      <label htmlFor="ship-phone" className="block text-xs font-medium text-foreground mb-1">
                        Mobile Number *
                      </label>
                      <input
                        id="ship-phone"
                        type="tel"
                        value={shippingForm.phone}
                        onChange={(e) => setShippingForm((p) => ({ ...p, phone: e.target.value }))}
                        placeholder="10-digit mobile number"
                        className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-background"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="ship-line1" className="block text-xs font-medium text-foreground mb-1">
                        Street Address / House No. *
                      </label>
                      <input
                        id="ship-line1"
                        type="text"
                        value={shippingForm.address_line1}
                        onChange={(e) => setShippingForm((p) => ({ ...p, address_line1: e.target.value }))}
                        placeholder="House/Flat No., Building, Street"
                        className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-background"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="ship-line2" className="block text-xs font-medium text-foreground mb-1">
                        Landmark / Area (Optional)
                      </label>
                      <input
                        id="ship-line2"
                        type="text"
                        value={shippingForm.address_line2}
                        onChange={(e) => setShippingForm((p) => ({ ...p, address_line2: e.target.value }))}
                        placeholder="Apartment, Suite, Landmark"
                        className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-background"
                      />
                    </div>
                    <div>
                      <label htmlFor="ship-city" className="block text-xs font-medium text-foreground mb-1">
                        City *
                      </label>
                      <input
                        id="ship-city"
                        type="text"
                        value={shippingForm.city}
                        onChange={(e) => setShippingForm((p) => ({ ...p, city: e.target.value }))}
                        placeholder="City"
                        className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-background"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="ship-state" className="block text-xs font-medium text-foreground mb-1">
                          State *
                        </label>
                        <input
                          id="ship-state"
                          type="text"
                          value={shippingForm.state}
                          onChange={(e) => setShippingForm((p) => ({ ...p, state: e.target.value }))}
                          placeholder="State"
                          className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-background"
                        />
                      </div>
                      <div>
                        <label htmlFor="ship-pincode" className="block text-xs font-medium text-foreground mb-1">
                          PIN Code *
                        </label>
                        <input
                          id="ship-pincode"
                          type="text"
                          maxLength={6}
                          value={shippingForm.pincode}
                          onChange={(e) => setShippingForm((p) => ({ ...p, pincode: e.target.value.replace(/\D/g, "") }))}
                          placeholder="6-digit PIN"
                          className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-background"
                        />
                      </div>
                    </div>
                    <div className="sm:col-span-2 flex items-center gap-2 pt-1">
                      <input
                        id="save-addr-chk"
                        type="checkbox"
                        checked={shippingForm.saveToAccount}
                        onChange={(e) => setShippingForm((p) => ({ ...p, saveToAccount: e.target.checked }))}
                        className="rounded border-border accent-primary"
                      />
                      <label htmlFor="save-addr-chk" className="text-xs text-muted-foreground">
                        Save this address to my account for faster checkout
                      </label>
                    </div>
                  </div>
                )}
              </div>

              <CartBundleUpsell />
            </div>

            <div className="bg-muted rounded-xl p-6 h-fit sticky top-24">
              <h3 className="font-heading font-semibold text-lg text-foreground mb-4">Order Summary</h3>

              {/* Coupon Section */}
              <div className="mb-4 pb-4 border-b border-border">
                {appliedCoupon ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between bg-primary/10 rounded-lg px-3 py-2.5 border border-primary/20">
                      <div className="flex items-center gap-2 min-w-0">
                        <Tag size={15} className="text-primary shrink-0" />
                        <div className="truncate">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-bold text-sm text-primary">{appliedCoupon.code}</span>
                            <span className="text-[11px] font-semibold bg-primary text-primary-foreground px-1.5 py-0.2 rounded">
                              {appliedCoupon.freeShipping
                                ? "Free Shipping"
                                : appliedCoupon.discountType === "percentage"
                                ? `${appliedCoupon.discountValue}% OFF`
                                : `₹${appliedCoupon.discountValue} OFF`}
                            </span>
                          </div>
                          {appliedCoupon.displayTitle && (
                            <p className="text-xs text-muted-foreground truncate">{appliedCoupon.displayTitle}</p>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={removeCoupon}
                        className="text-xs text-destructive hover:underline font-medium shrink-0 ml-2"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        aria-label="Coupon code"
                        placeholder="Coupon code"
                        value={couponCode}
                        onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                        className="flex-1 px-3 py-2 text-sm border border-border rounded-lg bg-background focus:outline-none focus:ring-1 focus:ring-primary font-mono uppercase"
                      />
                      <button
                        type="button"
                        onClick={() => applyCoupon(couponCode)}
                        disabled={couponLoading || !couponCode.trim()}
                        className="px-4 py-2 text-sm font-medium bg-secondary text-secondary-foreground rounded-lg hover:opacity-90 transition-colors disabled:opacity-50"
                      >
                        {couponLoading ? <Loader2 size={14} className="animate-spin" /> : "Apply"}
                      </button>
                    </div>

                    {availableOffers.length > 0 && (
                      <div className="pt-2">
                        <div className="flex items-center gap-1.5 mb-2">
                          <Gift size={13} className="text-primary" />
                          <span className="text-xs font-semibold text-foreground uppercase tracking-wider">
                            Available Offers ({availableOffers.length})
                          </span>
                        </div>
                        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                          {availableOffers.map((offer) => {
                            const discountBadge = formatDiscountLabel(offer);
                            const terms = formatCouponTerms(offer);
                            return (
                              <div
                                key={offer.id}
                                className="flex items-center justify-between p-2 rounded-lg bg-background border border-border hover:border-primary/40 transition-colors text-xs"
                              >
                                <div className="min-w-0 pr-2">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-bold text-primary">{discountBadge}</span>
                                    <span className="font-mono text-muted-foreground font-semibold">({offer.code})</span>
                                  </div>
                                  {offer.display_title && (
                                    <p className="text-[11px] text-foreground font-medium truncate">
                                      {offer.display_title}
                                    </p>
                                  )}
                                  {terms && <p className="text-[10px] text-muted-foreground truncate">{terms}</p>}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => applyCoupon(offer.code)}
                                  disabled={couponLoading}
                                  className="px-2.5 py-1 text-xs font-semibold rounded bg-primary/10 text-primary hover:bg-primary/20 transition-colors shrink-0"
                                >
                                  Apply
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-3 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span className="font-medium text-foreground">₹{subtotal.toFixed(2)}</span>
                </div>
                {discount > 0 && (
                  <div className="flex justify-between text-primary">
                    <span>Discount</span>
                    <span className="font-medium">-₹{discount.toFixed(2)}</span>
                  </div>
                )}
                {loyaltyDiscount > 0 && (
                  <div className="flex justify-between text-primary">
                    <span>Loyalty ({redeemPoints} pts)</span>
                    <span className="font-medium">-₹{loyaltyDiscount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Shipping</span>
                  <span className="font-medium text-foreground">{shipping === 0 ? "FREE" : `₹${shipping}`}</span>
                </div>
                {shipping > 0 && freeShippingThreshold > subtotal && (
                  <p className="text-xs text-secondary">
                    Add ₹{(freeShippingThreshold - subtotal).toFixed(0)} more for free shipping
                  </p>
                )}
                <div className="border-t border-border pt-3 flex justify-between text-base">
                  <span className="font-semibold text-foreground">Total</span>
                  <span className="font-bold text-foreground">₹{total.toFixed(2)}</span>
                </div>
              </div>

              {user && loyaltyBalance > 0 && (
                <div className="mt-4 p-3 rounded-lg bg-primary/5 border border-primary/20">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2 text-sm">
                      <Star size={14} className="text-secondary fill-secondary" />
                      <span className="font-medium">Use Loyalty Points</span>
                      <span className="text-xs px-2 py-0.5 rounded-full bg-secondary/20 text-secondary">{tier.name}</span>
                    </div>
                    <span className="text-xs text-muted-foreground">{loyaltyBalance} avail.</span>
                  </div>
                  {maxRedeemable > 0 ? (
                    <>
                      <input
                        type="range"
                        aria-label="Loyalty points to redeem"
                        min={0}
                        max={maxRedeemable}
                        step={10}
                        value={redeemPoints}
                        onChange={(e) => setRedeemPoints(Number(e.target.value))}
                        className="w-full accent-primary"
                      />
                      <div className="flex justify-between text-xs mt-1">
                        <span className="text-muted-foreground">
                          {redeemPoints} pts → ₹{loyaltyDiscount.toFixed(2)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setRedeemPoints(maxRedeemable)}
                          className="text-primary font-medium hover:underline"
                        >
                          Max ({maxRedeemable})
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">Add more items to unlock redemption.</p>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={handleCheckout}
                disabled={checkoutLoading}
                className="w-full mt-6 py-3.5 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-forest-light transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {checkoutLoading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Processing...
                  </>
                ) : (
                  "Pay with Razorpay"
                )}
              </button>
              <p className="text-xs text-center text-muted-foreground mt-2">
                {settings.cod_enabled ? "UPI, Cards, Net Banking & COD" : "UPI, Cards, Net Banking & Wallets"}
              </p>
              <div className="mt-4 pt-4 border-t border-border">
                <p className="text-xs font-medium text-muted-foreground mb-2">Check Delivery Availability</p>
                <PincodeChecker />
              </div>
              <Link to="/shop" className="block text-center text-sm text-secondary hover:underline mt-3">
                Continue Shopping
              </Link>
            </div>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
};

export default Cart;
