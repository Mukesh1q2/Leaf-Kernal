import { useState, useEffect, useRef } from "react";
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
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import {
  validateAddressFields,
  verifyDeliveryPincode,
  normalizeIndianMobile,
  type PincodeVerificationResult,
} from "@/lib/pincodeService";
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
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [pincodeStatus, setPincodeStatus] = useState<PincodeVerificationResult | null>(null);
  const [pincodeChecking, setPincodeChecking] = useState(false);

  // Checkout safety & reconciliation state
  const checkoutInFlightRef = useRef(false);
  const checkoutAttemptRef = useRef<{ signature: string; key: string; pendingOrderId?: string } | null>(null);
  const [priceMismatchPrompt, setPriceMismatchPrompt] = useState<{
    displayedPaise: number;
    serverPaise: number;
    subtotal?: number;
    shipping?: number;
    discount?: number;
    resolve: (accepted: boolean) => void;
  } | null>(null);
  const [verificationRecovery, setVerificationRecovery] = useState<{
    orderId?: string;
    paymentId: string;
    message: string;
    autoRefunded?: boolean;
    refundId?: string | null;
  } | null>(null);

  const activeAddressPincode =
    !useNewAddress && selectedAddressId
      ? (addresses.find((a) => a.id === selectedAddressId)?.pincode || "").replace(/\D/g, "").slice(0, 6)
      : shippingForm.pincode.replace(/\D/g, "").slice(0, 6);

  useEffect(() => {
    let active = true;
    if (!activeAddressPincode) {
      setPincodeStatus(null);
      setPincodeChecking(false);
      return;
    }
    if (activeAddressPincode.length < 6) {
      setPincodeStatus(null);
      setPincodeChecking(false);
      return;
    }

    setPincodeChecking(true);
    verifyDeliveryPincode(activeAddressPincode)
      .then((res) => {
        if (!active) return;
        setPincodeStatus(res);
        if (res.available && (useNewAddress || addresses.length === 0)) {
          setShippingForm((prev) => ({
            ...prev,
            city: prev.city.trim() ? prev.city : res.city || prev.city,
            state: prev.state.trim() ? prev.state : res.state || prev.state,
          }));
          setFieldErrors((prev) => {
            if (!prev.pincode) return prev;
            const next = { ...prev };
            delete next.pincode;
            return next;
          });
        }
      })
      .finally(() => {
        if (active) setPincodeChecking(false);
      });

    return () => {
      active = false;
    };
  }, [activeAddressPincode, useNewAddress, addresses.length]);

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

  const standardShippingFee = settings.standard_shipping_fee ?? 79;
  const shipping = appliedCoupon?.freeShipping ? 0 : subtotal >= freeShippingThreshold ? 0 : standardShippingFee;
  const discount = appliedCoupon ? appliedCoupon.discountAmount : 0;
  const maxRedeemable = computeMaxRedeemable(loyaltyBalance, subtotal, loyaltySettings);

  useEffect(() => {
    setRedeemPoints((prev) => (prev > maxRedeemable ? maxRedeemable : prev));
  }, [maxRedeemable]);

  const loyaltyDiscount = pointsToRupees(redeemPoints, loyaltySettings.redeemRate);
  const total = Math.max(subtotal + shipping - discount - loyaltyDiscount, 0);

  const applyCoupon = async (overrideCode?: string) => {
    const code = (overrideCode || couponCode).trim().toUpperCase();
    if (!code) return;
    setCouponLoading(true);

    const expandedBundleCouponItems: CouponCartItem[] = bundleItems.flatMap((b) => {
      const comps = b.bundle?.items || [];
      const bundleLineTotal = (b.bundle?.bundle_price || 0) * b.quantity;
      if (comps.length === 0) {
        return [{ product_id: b.bundle_id, category_id: null, price: b.bundle?.bundle_price || 0, quantity: b.quantity }];
      }
      const rawUnitSum = comps.reduce((s, c) => s + (c.unit_price || 0) * c.quantity, 0);
      return comps.map((c) => {
        const share =
          rawUnitSum > 0
            ? ((c.unit_price || 0) * c.quantity) / rawUnitSum
            : 1 / comps.length;
        const unitQty = Math.max(1, c.quantity * b.quantity);
        return {
          product_id: c.product_id,
          category_id: c.category_id || null,
          price: Math.round(((bundleLineTotal * share) / unitQty) * 100) / 100,
          quantity: unitQty,
        };
      });
    });

    const cartItemsPayload: CouponCartItem[] = [
      ...items.map((i) => ({
        product_id: i.product_id,
        category_id: i.product?.category_id || null,
        price: i.product?.price || 0,
        quantity: i.quantity,
      })),
      ...expandedBundleCouponItems,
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
      description: `${result.code} applied successfully — saved ₹${(result.discount_amount || 0).toFixed(2)}${result.free_shipping ? " (Free Shipping)" : ""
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
    setFieldErrors({});

    if (!useNewAddress && selectedAddressId) {
      const selected = addresses.find((a) => a.id === selectedAddressId);
      if (selected) {
        const errs = validateAddressFields({
          full_name: selected.full_name,
          phone: selected.phone,
          address_line1: selected.address_line1,
          city: selected.city,
          state: selected.state,
          pincode: selected.pincode,
        });
        if (Object.keys(errs).length > 0) {
          setAddressError(`Saved address issue: ${Object.values(errs)[0]} Please edit or add a new address.`);
          return null;
        }
        const cleanPin = (selected.pincode || "").replace(/\D/g, "").slice(0, 6);
        const pinResult =
          pincodeStatus?.pincode === cleanPin ? pincodeStatus : await verifyDeliveryPincode(cleanPin);
        setPincodeStatus(pinResult);
        if (!pinResult.available) {
          setAddressError(pinResult.message || `PIN code ${cleanPin} is not serviceable.`);
          return null;
        }
        const normalizedPhone = normalizeIndianMobile(selected.phone) || selected.phone;
        return {
          addressId: selected.id,
          address: {
            full_name: selected.full_name,
            name: selected.full_name,
            phone: normalizedPhone,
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
    const rawPhone = shippingForm.phone.trim();
    const address_line1 = shippingForm.address_line1.trim();
    const address_line2 = shippingForm.address_line2.trim();
    const city = shippingForm.city.trim();
    const state = shippingForm.state.trim();
    const pincode = shippingForm.pincode.replace(/\D/g, "").slice(0, 6);

    const validationErrors = validateAddressFields({
      full_name,
      phone: rawPhone,
      address_line1,
      city,
      state,
      pincode,
    });

    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      setAddressError(Object.values(validationErrors)[0]);
      return null;
    }

    const pinResult =
      pincodeStatus?.pincode === pincode ? pincodeStatus : await verifyDeliveryPincode(pincode);
    setPincodeStatus(pinResult);
    if (!pinResult.available) {
      const msg = pinResult.message || `Delivery is not available for PIN ${pincode}.`;
      setFieldErrors({ pincode: msg });
      setAddressError(msg);
      return null;
    }

    const phone = normalizeIndianMobile(rawPhone) || rawPhone;

    let createdAddressId: string | undefined;
    if (user && shippingForm.saveToAccount) {
      const { data: savedRow, error: saveAddrErr } = await supabase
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

      if (saveAddrErr) {
        toast({
          title: "Address save warning",
          description: "Proceeding with checkout, though the address could not be saved to your profile.",
        });
      } else if (savedRow) {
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

  const releasePendingCheckout = async (orderIdToRelease?: string) => {
    const targetId = orderIdToRelease || checkoutAttemptRef.current?.pendingOrderId;
    if (!targetId) return;
    if (checkoutAttemptRef.current?.pendingOrderId === targetId) {
      checkoutAttemptRef.current.pendingOrderId = undefined;
    }
    try {
      await supabase.functions.invoke("create-razorpay-order", {
        body: { action: "release_pending", order_id: targetId },
      });
    } catch {
      // Non-fatal: 15-minute reservation TTL cleans up expired reservations automatically
    }
  };

  const requestPriceConfirmation = (
    displayedPaise: number,
    serverPaise: number,
    breakdown?: { subtotal?: number; shipping?: number; discount?: number }
  ): Promise<boolean> =>
    new Promise((resolve) => {
      setPriceMismatchPrompt({
        displayedPaise,
        serverPaise,
        subtotal: breakdown?.subtotal,
        shipping: breakdown?.shipping,
        discount: breakdown?.discount,
        resolve: (accepted: boolean) => {
          setPriceMismatchPrompt(null);
          resolve(accepted);
        },
      });
    });

  const handleCheckout = async () => {
    if (!user) {
      toast({
        title: "Sign in required",
        description: "Please sign in to enter your delivery address and complete checkout.",
      });
      navigate("/auth?next=/cart");
      return;
    }

    if (checkoutInFlightRef.current) return;
    checkoutInFlightRef.current = true;
    setCheckoutLoading(true);
    setVerificationRecovery(null);

    const unlockCheckout = () => {
      checkoutInFlightRef.current = false;
      setCheckoutLoading(false);
    };

    try {
      // Client-side stock sanity check
      for (const item of items) {
        const stock = item.product?.stock_quantity;
        if (stock !== null && stock !== undefined && item.quantity > stock) {
          toast({
            title: "Stock unavailable",
            description: `Only ${Math.max(0, stock)} unit(s) of ${item.product.name} left in stock.`,
            variant: "destructive",
          });
          unlockCheckout();
          return;
        }
      }

      const resolvedAddress = await resolveCheckoutAddress();
      if (!resolvedAddress) {
        toast({
          title: "Check delivery address",
          description: "Please fix the highlighted delivery details and ensure the PIN is serviceable.",
          variant: "destructive",
        });
        unlockCheckout();
        return;
      }

      emitCommerceEvent({
        eventName: "begin_checkout",
        itemCount: items.length + bundleItems.length,
        totalValue: total,
      });
      emitCommerceEvent({
        eventName: "add_shipping_info",
        itemCount: items.length + bundleItems.length,
        totalValue: total,
      });

      const loaded = await loadRazorpayScript();
      if (!loaded) throw new Error("Failed to load Razorpay payment gateway");

      const attemptSignature = JSON.stringify({
        items: items.map((i) => [i.product_id, i.quantity]),
        bundles: bundleItems.map((b) => [b.bundle_id, b.quantity]),
        coupon: appliedCoupon?.code || "",
        redeemPoints,
        pincode: resolvedAddress.address.pincode,
        line1: resolvedAddress.address.address_line1,
      });

      let previousPendingOrderId: string | undefined;
      if (!checkoutAttemptRef.current || checkoutAttemptRef.current.signature !== attemptSignature) {
        previousPendingOrderId = checkoutAttemptRef.current?.pendingOrderId;
        checkoutAttemptRef.current = {
          signature: attemptSignature,
          key: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `chk_${Date.now()}_${Math.random()}`,
        };
      }

      const displayedPaise = Math.round(total * 100);
      let orderId = "";
      let razorpayOrderId = "";
      let razorpayKeyId = import.meta.env.VITE_RAZORPAY_KEY_ID || "";
      let orderAmount = displayedPaise;
      let orderCurrency = "INR";
      let userEmail: string = user.email || "";
      let userName: string = resolvedAddress.address.full_name || (user.user_metadata?.full_name as string) || "";
      let serverBreakdown: { subtotal?: number; shipping?: number; discount?: number } | undefined;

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
            idempotency_key: checkoutAttemptRef.current.key,
            previous_pending_order_id: previousPendingOrderId,
          },
        });

        if (!error && data && !data.error && (data.razorpay_order_id || data.order_id)) {
          orderId = data.order_id;
          razorpayOrderId = data.razorpay_order_id || data.order_id;
          razorpayKeyId = data.razorpay_key_id || razorpayKeyId;
          orderAmount = Number(data.amount);
          orderCurrency = data.currency || "INR";
          userEmail = data.user_email || userEmail;
          userName = data.user_name || userName;
          serverBreakdown = {
            subtotal: typeof data.subtotal === "number" ? data.subtotal : undefined,
            shipping: typeof data.shipping === "number" ? data.shipping : undefined,
            discount: typeof data.discount === "number" ? data.discount : undefined,
          };
          if (checkoutAttemptRef.current) {
            checkoutAttemptRef.current.pendingOrderId = orderId;
          }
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
            amount: displayedPaise,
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
        orderAmount = Number(apiData.amount);
        orderCurrency = apiData.currency || "INR";
      }

      // Reconcile server-calculated payable amount vs displayed total before opening Razorpay
      if (Math.abs(orderAmount - displayedPaise) > 0) {
        const accepted = await requestPriceConfirmation(displayedPaise, orderAmount, serverBreakdown);
        if (!accepted) {
          await releasePendingCheckout(orderId);
          toast({
            title: "Checkout paused",
            description: "Order total changed on server. Please review your cart summary.",
          });
          unlockCheckout();
          return;
        }
      }

      const itemsSummary = [
        ...items.map((i) => ({
          name: i.product.name,
          quantity: i.quantity,
          price: i.product.price,
        })),
        ...bundleItems.map((b) => ({
          name: b.bundle.name,
          quantity: b.quantity,
          price: b.bundle.bundle_price,
        })),
      ];

      // 3. Open Razorpay modal with order_id
      emitCommerceEvent({
        eventName: "add_payment_info",
        orderId,
        itemCount: items.length + bundleItems.length,
        totalValue: Number(orderAmount) / 100,
      });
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
            let emailDispatched: boolean | null = null;
            let emailErrorMsg: string | null = null;
            let autoRefunded = false;
            let refundId: string | null = null;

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
                if (typeof verifyData.email_dispatched === "boolean") {
                  emailDispatched = verifyData.email_dispatched;
                }
                if (verifyData.email_results?.customer?.error) {
                  emailErrorMsg = verifyData.email_results.customer.error;
                }
              } else {
                autoRefunded = Boolean(verifyData?.refund_initiated);
                refundId = verifyData?.refund_id || null;
                verifyErrorMsg = verifyData?.error || verifyError?.message || "";
              }
            } catch (vErr: any) {
              verifyErrorMsg = vErr?.message || "";
            }

            if (!verified && !autoRefunded) {
              if (!import.meta.env.DEV) {
                setVerificationRecovery({
                  orderId,
                  paymentId: response.razorpay_payment_id,
                  message:
                    verifyErrorMsg ||
                    "Your payment was received by Razorpay, but live verification is temporarily delayed. Our payment webhook will finalize your order automatically within a few minutes.",
                });
                toast({
                  title: "Verification delayed",
                  description: `Payment ${response.razorpay_payment_id} captured. Please keep your payment reference shown on screen.`,
                  variant: "destructive",
                });
                return;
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

            if (autoRefunded) {
              setVerificationRecovery({
                orderId,
                paymentId: response.razorpay_payment_id,
                autoRefunded: true,
                refundId,
                message:
                  verifyErrorMsg ||
                  `An item sold out just before confirmation. Automatic refund${refundId ? ` (${refundId})` : ""} has been initiated to your payment method.`,
              });
              toast({
                title: "Automatic Refund Initiated",
                description: verifyErrorMsg || "Stock ran out during confirmation; a full refund has been initiated.",
                variant: "destructive",
              });
              return;
            }

            checkoutAttemptRef.current = null;

            emitCommerceEvent({
              eventName: "purchase",
              eventId: `lk_purchase_${orderId}`,
              orderId,
              totalValue: Number(orderAmount) / 100,
              itemCount: items.length + bundleItems.length,
            });

            await clearCart();
            toast({
              title: "Payment Successful!",
              description:
                emailDispatched === true
                  ? `Transaction ID: ${response.razorpay_payment_id}. Order confirmation email sent.`
                  : emailDispatched === false
                    ? `Transaction ID: ${response.razorpay_payment_id}. Order confirmed! Email delivery is pending; view full details on the confirmation page.`
                    : `Transaction ID: ${response.razorpay_payment_id}. Your order is confirmed!`,
            });
            navigate(`/checkout/success?orderId=${encodeURIComponent(orderId)}`, {
              state: {
                orderId,
                paymentId: response.razorpay_payment_id,
                total: Number(orderAmount) / 100,
                address: resolvedAddress.address,
                itemsSummary,
                emailDispatched,
                emailError: emailErrorMsg,
              },
            });
          } catch (e: any) {
            setVerificationRecovery({
              orderId,
              paymentId: response.razorpay_payment_id || "",
              message: e.message || "Payment verification failed. Contact support with your payment reference.",
            });
            toast({ title: "Payment verification failed", description: e.message, variant: "destructive" });
          } finally {
            unlockCheckout();
          }
        },
        modal: {
          ondismiss: () => {
            void releasePendingCheckout(orderId);
            unlockCheckout();
            toast({ title: "Payment cancelled", description: "Reserved items were released. You can try again anytime." });
          },
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.on("payment.failed", (response: any) => {
        void releasePendingCheckout(orderId);
        toast({
          title: "Payment failed",
          description: response.error?.description || "Payment could not be completed. Please try again.",
          variant: "destructive",
        });
        unlockCheckout();
      });
      rzp.open();
    } catch (e: any) {
      toast({ title: "Checkout failed", description: e.message, variant: "destructive" });
      unlockCheckout();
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

                {verificationRecovery && (
                  <div
                    role="alert"
                    className="flex items-start gap-3 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-sm"
                  >
                    <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-1.5 min-w-0">
                      <p className="font-semibold text-foreground">
                        {verificationRecovery.autoRefunded
                          ? "Automatic Refund Initiated"
                          : "Payment Reference Saved — Confirmation Pending"}
                      </p>
                      <p className="text-xs text-muted-foreground">{verificationRecovery.message}</p>
                      <div className="flex flex-wrap gap-3 text-xs font-mono text-foreground pt-1">
                        {verificationRecovery.paymentId && <span>Payment ID: {verificationRecovery.paymentId}</span>}
                        {verificationRecovery.orderId && <span>Order Ref: {verificationRecovery.orderId.slice(0, 8)}</span>}
                        {verificationRecovery.refundId && <span>Refund ID: {verificationRecovery.refundId}</span>}
                      </div>
                      {verificationRecovery.orderId && (
                        <div className="flex flex-wrap gap-3 pt-1">
                          <Link
                            to={`/track/${verificationRecovery.orderId}`}
                            className="text-xs font-semibold text-primary hover:underline"
                          >
                            Track Order Status
                          </Link>
                          <Link to="/account" className="text-xs font-semibold text-primary hover:underline">
                            View Orders in Account
                          </Link>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {addressError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-xs text-destructive"
                  >
                    <AlertCircle size={15} className="shrink-0 mt-0.5" />
                    <span>{addressError}</span>
                  </div>
                )}

                {!user ? (
                  <p className="text-sm text-muted-foreground">
                    <Link to="/auth?next=/cart" className="text-primary font-semibold hover:underline">
                      Sign in
                    </Link>{" "}
                    to enter a delivery address or choose a saved address before checkout. Your cart items will stay saved while you sign in.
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
                            setFieldErrors({});
                          }}
                          className={`text-left p-3.5 rounded-lg border transition-colors ${active ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border hover:border-primary/40"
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
                        autoComplete="name"
                        aria-invalid={Boolean(fieldErrors.full_name)}
                        value={shippingForm.full_name}
                        onChange={(e) => {
                          setShippingForm((p) => ({ ...p, full_name: e.target.value }));
                          setFieldErrors((f) => {
                            const next = { ...f };
                            delete next.full_name;
                            return next;
                          });
                        }}
                        placeholder="Recipient full name"
                        className={`w-full px-3 py-2 text-sm border rounded-lg bg-background ${fieldErrors.full_name ? "border-destructive focus:outline-destructive" : "border-border"
                          }`}
                      />
                      {fieldErrors.full_name && <p className="text-[11px] text-destructive mt-1">{fieldErrors.full_name}</p>}
                    </div>
                    <div>
                      <label htmlFor="ship-phone" className="block text-xs font-medium text-foreground mb-1">
                        Mobile Number *
                      </label>
                      <input
                        id="ship-phone"
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel"
                        aria-invalid={Boolean(fieldErrors.phone)}
                        value={shippingForm.phone}
                        onChange={(e) => {
                          setShippingForm((p) => ({ ...p, phone: e.target.value }));
                          setFieldErrors((f) => {
                            const next = { ...f };
                            delete next.phone;
                            return next;
                          });
                        }}
                        placeholder="10-digit mobile (6-9XXXXXXXXX)"
                        className={`w-full px-3 py-2 text-sm border rounded-lg bg-background ${fieldErrors.phone ? "border-destructive focus:outline-destructive" : "border-border"
                          }`}
                      />
                      {fieldErrors.phone && <p className="text-[11px] text-destructive mt-1">{fieldErrors.phone}</p>}
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="ship-line1" className="block text-xs font-medium text-foreground mb-1">
                        Street Address / House No. *
                      </label>
                      <input
                        id="ship-line1"
                        type="text"
                        autoComplete="street-address"
                        aria-invalid={Boolean(fieldErrors.address_line1)}
                        value={shippingForm.address_line1}
                        onChange={(e) => {
                          setShippingForm((p) => ({ ...p, address_line1: e.target.value }));
                          setFieldErrors((f) => {
                            const next = { ...f };
                            delete next.address_line1;
                            return next;
                          });
                        }}
                        placeholder="House/Flat No., Building, Street"
                        className={`w-full px-3 py-2 text-sm border rounded-lg bg-background ${fieldErrors.address_line1 ? "border-destructive focus:outline-destructive" : "border-border"
                          }`}
                      />
                      {fieldErrors.address_line1 && (
                        <p className="text-[11px] text-destructive mt-1">{fieldErrors.address_line1}</p>
                      )}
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
                        autoComplete="address-level2"
                        aria-invalid={Boolean(fieldErrors.city)}
                        value={shippingForm.city}
                        onChange={(e) => {
                          setShippingForm((p) => ({ ...p, city: e.target.value }));
                          setFieldErrors((f) => {
                            const next = { ...f };
                            delete next.city;
                            return next;
                          });
                        }}
                        placeholder="City"
                        className={`w-full px-3 py-2 text-sm border rounded-lg bg-background ${fieldErrors.city ? "border-destructive focus:outline-destructive" : "border-border"
                          }`}
                      />
                      {fieldErrors.city && <p className="text-[11px] text-destructive mt-1">{fieldErrors.city}</p>}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="ship-state" className="block text-xs font-medium text-foreground mb-1">
                          State *
                        </label>
                        <input
                          id="ship-state"
                          type="text"
                          autoComplete="address-level1"
                          aria-invalid={Boolean(fieldErrors.state)}
                          value={shippingForm.state}
                          onChange={(e) => {
                            setShippingForm((p) => ({ ...p, state: e.target.value }));
                            setFieldErrors((f) => {
                              const next = { ...f };
                              delete next.state;
                              return next;
                            });
                          }}
                          placeholder="State"
                          className={`w-full px-3 py-2 text-sm border rounded-lg bg-background ${fieldErrors.state ? "border-destructive focus:outline-destructive" : "border-border"
                            }`}
                        />
                        {fieldErrors.state && <p className="text-[11px] text-destructive mt-1">{fieldErrors.state}</p>}
                      </div>
                      <div>
                        <label htmlFor="ship-pincode" className="block text-xs font-medium text-foreground mb-1">
                          PIN Code *
                        </label>
                        <input
                          id="ship-pincode"
                          type="text"
                          inputMode="numeric"
                          autoComplete="postal-code"
                          maxLength={6}
                          aria-invalid={Boolean(fieldErrors.pincode)}
                          value={shippingForm.pincode}
                          onChange={(e) => {
                            setShippingForm((p) => ({
                              ...p,
                              pincode: e.target.value.replace(/\D/g, "").slice(0, 6),
                            }));
                            setFieldErrors((f) => {
                              const next = { ...f };
                              delete next.pincode;
                              return next;
                            });
                          }}
                          placeholder="6-digit PIN"
                          className={`w-full px-3 py-2 text-sm border rounded-lg bg-background ${fieldErrors.pincode ? "border-destructive focus:outline-destructive" : "border-border"
                            }`}
                        />
                        {fieldErrors.pincode && <p className="text-[11px] text-destructive mt-1">{fieldErrors.pincode}</p>}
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

                {user && (pincodeChecking || pincodeStatus) && (
                  <div
                    className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${pincodeChecking
                      ? "bg-muted border-border text-muted-foreground"
                      : pincodeStatus?.source === "invalid" || !pincodeStatus?.available
                        ? "bg-destructive/10 border-destructive/20 text-destructive"
                        : pincodeStatus?.isEstimate
                          ? "bg-amber-500/10 border-amber-500/20 text-amber-700 dark:text-amber-300"
                          : "bg-primary/10 border-primary/20 text-primary"
                      }`}
                  >
                    {pincodeChecking ? (
                      <>
                        <Loader2 size={14} className="animate-spin shrink-0 mt-0.5" />
                        <span>Checking delivery serviceability for PIN {activeAddressPincode}...</span>
                      </>
                    ) : pincodeStatus?.source === "invalid" || !pincodeStatus?.available ? (
                      <>
                        <AlertCircle size={14} className="shrink-0 mt-0.5" />
                        <span>{pincodeStatus?.message || `PIN ${activeAddressPincode} is not serviceable.`}</span>
                      </>
                    ) : pincodeStatus?.source === "disabled_manual_check" ? (
                      <>
                        <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                        <span>
                          <strong>Manual serviceability verification:</strong>{" "}
                          {pincodeStatus.message ||
                            "Automated PIN lookup is paused — your address will be saved and verified by dispatch before shipping."}
                        </span>
                      </>
                    ) : pincodeStatus?.isEstimate ? (
                      <>
                        <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                        <span>
                          <strong>Estimated zone delivery:</strong>{" "}
                          {pincodeStatus.message ||
                            `Zone ${pincodeStatus.state || "India"} (~${pincodeStatus.estimated_days || 5} business days)`}
                          . Final courier serviceability is confirmed at dispatch.
                        </span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 size={14} className="shrink-0 mt-0.5" />
                        <span>
                          Delivery available to {pincodeStatus?.city}, {pincodeStatus?.state} (Est.{" "}
                          {pincodeStatus?.estimated_days || 3}–{(pincodeStatus?.estimated_days || 3) + 2} days).
                        </span>
                      </>
                    )}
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
                disabled={
                  checkoutLoading ||
                  Boolean(
                    user &&
                    activeAddressPincode.length === 6 &&
                    pincodeStatus &&
                    !pincodeStatus.available
                  )
                }
                className="w-full mt-6 py-3.5 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-forest-light transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {checkoutLoading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Processing...
                  </>
                ) : !user ? (
                  "Sign in to Checkout"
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
      {priceMismatchPrompt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="price-reconcile-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="bg-background border border-border rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="text-amber-600 shrink-0 mt-0.5" size={20} />
              <div>
                <h3 id="price-reconcile-title" className="font-heading font-semibold text-base text-foreground">
                  Confirm Updated Order Total
                </h3>
                <p className="text-xs text-muted-foreground mt-1">
                  Server pricing or shipping rules updated your payable total before opening Razorpay.
                </p>
              </div>
            </div>
            <div className="bg-muted rounded-xl p-3.5 text-sm space-y-1.5">
              <div className="flex justify-between text-muted-foreground">
                <span>Previously shown</span>
                <span className="line-through">₹{(priceMismatchPrompt.displayedPaise / 100).toFixed(2)}</span>
              </div>
              {typeof priceMismatchPrompt.subtotal === "number" && (
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Verified Subtotal</span>
                  <span>₹{priceMismatchPrompt.subtotal.toFixed(2)}</span>
                </div>
              )}
              {typeof priceMismatchPrompt.shipping === "number" && (
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Verified Shipping</span>
                  <span>{priceMismatchPrompt.shipping === 0 ? "Free" : `₹${priceMismatchPrompt.shipping.toFixed(2)}`}</span>
                </div>
              )}
              {typeof priceMismatchPrompt.discount === "number" && priceMismatchPrompt.discount > 0 && (
                <div className="flex justify-between text-xs text-primary">
                  <span>Verified Discounts</span>
                  <span>-₹{priceMismatchPrompt.discount.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-foreground pt-2 border-t border-border">
                <span>New Payable Total</span>
                <span>₹{(priceMismatchPrompt.serverPaise / 100).toFixed(2)}</span>
              </div>
            </div>
            <div className="flex gap-2 justify-end pt-1">
              <button
                type="button"
                onClick={() => priceMismatchPrompt.resolve(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-border hover:bg-muted transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => priceMismatchPrompt.resolve(true)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-primary text-primary-foreground hover:bg-forest-light transition-colors"
              >
                Accept ₹{(priceMismatchPrompt.serverPaise / 100).toFixed(2)} &amp; Pay
              </button>
            </div>
          </div>
        </div>
      )}
      <Footer />
    </div>
  );
};

export default Cart;
