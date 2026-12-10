import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { CheckCircle, Mail, AlertCircle, Clock, MapPin, Package, Truck, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import Header from "@/components/Header";
import Footer from "@/components/Footer";

interface CheckoutSuccessState {
  orderId?: string;
  paymentId?: string;
  total?: number;
  address?: Record<string, any>;
  itemsSummary?: Array<{ name: string; quantity: number; price: number }>;
  emailDispatched?: boolean | null;
  emailError?: string | null;
}

interface OrderRecordView {
  id: string;
  total: number;
  status: string;
  created_at?: string;
  address_snapshot?: Record<string, any> | null;
  customer_email_status?: string | null;
  customer_email_error?: string | null;
  items?: Array<{ name: string; quantity: number; price: number }>;
}

const CheckoutSuccess = () => {
  const { user } = useAuth();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navState = (location.state as CheckoutSuccessState | null) || null;
  const orderId = navState?.orderId || searchParams.get("orderId") || "";

  const [orderRecord, setOrderRecord] = useState<OrderRecordView | null>(() =>
    navState?.orderId
      ? {
          id: navState.orderId,
          total: Number(navState.total || 0),
          status: "confirmed",
          address_snapshot: navState.address || null,
          customer_email_status:
            navState.emailDispatched === true
              ? "sent"
              : navState.emailDispatched === false
              ? "failed"
              : "pending",
          customer_email_error: navState.emailError || null,
          items: navState.itemsSummary || [],
        }
      : null
  );
  const [loadingOrder, setLoadingOrder] = useState(Boolean(orderId && !navState?.orderId));

  useEffect(() => {
    if (!orderId || !user) {
      setLoadingOrder(false);
      return;
    }

    let mounted = true;
    const loadOrder = async () => {
      try {
        const [{ data: ord }, { data: ordItems }] = await Promise.all([
          (supabase as any)
            .from("orders")
            .select("id, total, status, created_at, address_snapshot, customer_email_status, customer_email_error")
            .eq("id", orderId)
            .maybeSingle(),
          supabase
            .from("order_items")
            .select("quantity, price, product_name")
            .eq("order_id", orderId),
        ]);

        if (!mounted || !ord) return;
        setOrderRecord({
          id: ord.id,
          total: Number(ord.total || 0),
          status: ord.status || "confirmed",
          created_at: ord.created_at,
          address_snapshot: ord.address_snapshot || navState?.address || null,
          customer_email_status:
            ord.customer_email_status ||
            (navState?.emailDispatched === true
              ? "sent"
              : navState?.emailDispatched === false
              ? "failed"
              : "pending"),
          customer_email_error: ord.customer_email_error || navState?.emailError || null,
          items:
            ordItems && ordItems.length > 0
              ? ordItems.map((it: any) => ({
                  name: it.product_name || "Item",
                  quantity: Number(it.quantity || 1),
                  price: Number(it.price || 0),
                }))
              : navState?.itemsSummary || [],
        });
      } finally {
        if (mounted) setLoadingOrder(false);
      }
    };

    void loadOrder();
    return () => {
      mounted = false;
    };
  }, [orderId, user, navState]);

  const emailStatus = orderRecord?.customer_email_status || "pending";
  const addr = orderRecord?.address_snapshot;

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container py-12 md:py-16 max-w-2xl">
        <div className="text-center mb-8">
          <CheckCircle size={56} className="text-secondary mx-auto mb-4" />
          <h1 className="text-3xl font-heading font-bold text-foreground mb-2">Order Confirmed!</h1>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">
            Thank you for shopping with Leaf &amp; Kernel. Your order has been received and is being prepared.
          </p>
        </div>

        {loadingOrder ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 size={16} className="animate-spin" /> Loading your order summary...
          </div>
        ) : orderRecord ? (
          <div className="space-y-4 mb-8">
            <div className="p-5 rounded-xl border border-border bg-card space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
                <div>
                  <p className="text-xs text-muted-foreground">Order Number</p>
                  <p className="font-mono font-bold text-base text-foreground">
                    #{orderRecord.id.slice(0, 8).toUpperCase()}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">Amount Paid</p>
                  <p className="font-bold text-lg text-foreground">₹{orderRecord.total.toFixed(2)}</p>
                </div>
              </div>

              {navState?.paymentId && (
                <div className="text-xs text-muted-foreground flex justify-between">
                  <span>Payment Reference</span>
                  <span className="font-mono text-foreground">{navState.paymentId}</span>
                </div>
              )}

              {/* Email status badge */}
              <div
                className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                  emailStatus === "sent"
                    ? "bg-primary/10 border-primary/20 text-primary"
                    : emailStatus === "failed"
                    ? "bg-amber-500/10 border-amber-500/20 text-amber-700 dark:text-amber-300"
                    : "bg-muted border-border text-muted-foreground"
                }`}
              >
                {emailStatus === "sent" ? (
                  <>
                    <Mail size={15} className="shrink-0 mt-0.5" />
                    <span>Order confirmation email sent to your registered email address.</span>
                  </>
                ) : emailStatus === "failed" ? (
                  <>
                    <AlertCircle size={15} className="shrink-0 mt-0.5" />
                    <span>
                      Your order is confirmed, but confirmation email delivery could not complete automatically. You can track and manage your order here anytime.
                    </span>
                  </>
                ) : (
                  <>
                    <Clock size={15} className="shrink-0 mt-0.5" />
                    <span>Order confirmation email is queued and will arrive shortly.</span>
                  </>
                )}
              </div>

              {addr && (
                <div className="pt-2 border-t border-border">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground mb-1">
                    <MapPin size={14} className="text-primary" /> Delivery Address
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {addr.full_name || addr.name}
                    {addr.phone ? ` • ${addr.phone}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {addr.address_line1 || addr.street}
                    {addr.address_line2 ? `, ${addr.address_line2}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {addr.city}, {addr.state} - {addr.pincode}
                  </p>
                </div>
              )}

              {orderRecord.items && orderRecord.items.length > 0 && (
                <div className="pt-2 border-t border-border space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground mb-1">
                    <Package size={14} className="text-primary" /> Items ({orderRecord.items.length})
                  </div>
                  {orderRecord.items.map((item, idx) => (
                    <div key={idx} className="flex justify-between text-xs text-muted-foreground">
                      <span>
                        {item.name} × {item.quantity}
                      </span>
                      <span className="text-foreground font-medium">
                        ₹{(item.price * item.quantity).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-center gap-3">
          {orderId && (
            <Link
              to={`/track/${encodeURIComponent(orderId)}`}
              className="inline-flex items-center gap-2 px-6 py-3 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-forest-light transition-colors"
            >
              <Truck size={16} /> Track Order
            </Link>
          )}
          <Link
            to="/account"
            className="px-6 py-3 border border-border text-foreground font-semibold rounded-lg hover:bg-muted transition-colors"
          >
            View Orders
          </Link>
          <Link
            to="/shop"
            className="px-6 py-3 border border-border text-foreground font-semibold rounded-lg hover:bg-muted transition-colors"
          >
            Continue Shopping
          </Link>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default CheckoutSuccess;
