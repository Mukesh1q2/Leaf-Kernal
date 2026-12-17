import { useEffect, useState, useCallback, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import {
  FileText,
  Search,
  RefreshCw,
  Mail,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Truck,
  CreditCard,
  Clock,
  FlaskConical,
} from "lucide-react";
import GSTInvoice from "@/components/GSTInvoice";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { AdminErrorBanner, AdminTableLoadingRows, AdminPaginationBar } from "@/components/admin/AdminListStatus";
import { useCmsAuth } from "@/components/admin/AdminLayout";
import { TestOrderCleanupPanel } from "@/components/admin/TestOrderCleanupPanel";
import { getFeatureFlags, type FeatureFlag, type FeatureKey } from "@/lib/featureFlags";
import { canPerformMarketingAction } from "@/lib/marketingAccess";
import {
  ORDER_STATUSES,
  getAllowedNextOrderStatuses,
  summarizeOrderEmailStatuses,
  formatNotificationTypeLabel,
} from "@/lib/orderLifecycle";

const ORDERS_PAGE_SIZE = 25;
const ORDER_LIST_COLUMNS =
  "id, user_id, status, subtotal, discount, loyalty_discount, shipping, total, address_snapshot, stripe_session_id, coupon_code, manual_serviceability_review, created_at, customer_email_status, customer_email_sent_at, customer_email_error, admin_email_status, admin_email_sent_at, admin_email_error";

const AdminOrders = () => {
  const { isAdmin, isMaster, marketingAccess } = useCmsAuth();
  const [featureFlags, setFeatureFlags] = useState<Record<FeatureKey, FeatureFlag> | null>(null);
  const [testCleanupOpen, setTestCleanupOpen] = useState(false);
  const [testTagMap, setTestTagMap] = useState<Record<string, boolean>>({});
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [retryingKey, setRetryingKey] = useState<string | null>(null);
  const [emailDetailOrder, setEmailDetailOrder] = useState<any | null>(null);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);

  // Confirm cancellation dialog
  const [confirmCancelOrder, setConfirmCancelOrder] = useState<any | null>(null);

  // Refund modal state (triggers real Razorpay server refund)
  const [refundDialog, setRefundDialog] = useState<{
    open: boolean;
    order: any | null;
    reason: string;
    submitting: boolean;
    error: string | null;
  }>({ open: false, order: null, reason: "", submitting: false, error: null });

  // Shipped modal state (requires tracking number & carrier)
  const [shipDialog, setShipDialog] = useState<{
    open: boolean;
    order: any | null;
    carrier: string;
    trackingId: string;
    estimatedDelivery: string;
    submitting: boolean;
    error: string | null;
  }>({
    open: false,
    order: null,
    carrier: "",
    trackingId: "",
    estimatedDelivery: "",
    submitting: false,
    error: null,
  });

  // Invoice dialog with explicit loading and error states
  const [invoiceOrder, setInvoiceOrder] = useState<any>(null);
  const [invoiceItems, setInvoiceItems] = useState<any[]>([]);
  const [invoiceLoading, setInvoiceLoading] = useState(false);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [invoiceOpen, setInvoiceOpen] = useState(false);

  const { toast } = useToast();
  const debounceTimerRef = useRef<number | undefined>();
  const fetchSeqRef = useRef(0);

  useEffect(() => {
    void getFeatureFlags(true).then(setFeatureFlags);
  }, []);

  const flagRecord = (featureFlags || {}) as Record<string, { is_enabled?: boolean }>;
  const canReadTestCleanup = canPerformMarketingAction({
    access: marketingAccess,
    capability: "master_test_order_cleanup",
    action: "read",
    flags: flagRecord,
  });
  const canTagTestOrders = canPerformMarketingAction({
    access: marketingAccess,
    capability: "master_test_order_cleanup",
    action: "edit",
    flags: flagRecord,
  });

  // Debounce search input cleanly and reset to page 0
  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 250);
    return () => window.clearTimeout(t);
  }, [search]);

  const fetchOrders = useCallback(async (silent = false) => {
    const reqSeq = ++fetchSeqRef.current;
    if (!silent) setLoading(true);
    setLoadError(null);

    try {
      const from = page * ORDERS_PAGE_SIZE;

      // Primary path: Server-side search + deterministic pagination (ORDER BY created_at DESC, id DESC)
      const { data: rpcData, error: rpcErr } = await (supabase.rpc as any)("search_admin_orders", {
        p_status: filter,
        p_search: debouncedSearch || null,
        p_limit: ORDERS_PAGE_SIZE,
        p_offset: from,
      });

      if (reqSeq !== fetchSeqRef.current) return;

      if (!rpcErr && Array.isArray(rpcData)) {
        const mapped = rpcData.map((row: any) => ({
          ...row,
          delivery: row.delivery_tracking_id || row.delivery_carrier
            ? {
                carrier: row.delivery_carrier,
                tracking_id: row.delivery_tracking_id,
                status: row.delivery_status,
                estimated_delivery: row.delivery_estimated_delivery,
              }
            : null,
          email_dispatches: Array.isArray(row.email_dispatches) ? row.email_dispatches : [],
        }));
        setOrders(mapped);
        setTotalCount(rpcData.length > 0 ? Number(rpcData[0].total_count || rpcData.length) : 0);
        // Hydrate optional is_test_order flag cleanly without breaking search_admin_orders RPC signature
        if (mapped.length > 0) {
          const { data: tagRows } = await (supabase.from("orders") as any)
            .select("id, is_test_order")
            .in("id", mapped.map((m: any) => m.id));
          if (Array.isArray(tagRows)) {
            const nextMap: Record<string, boolean> = {};
            tagRows.forEach((t: any) => { nextMap[t.id] = Boolean(t.is_test_order); });
            setTestTagMap(nextMap);
          }
        }
        return;
      }

      // Fallback path when RPC migration is not yet applied
      const isMissingRpc =
        rpcErr &&
        (rpcErr.message.toLowerCase().includes("could not find the function") ||
          rpcErr.message.toLowerCase().includes("does not exist"));

      if (rpcErr && !isMissingRpc) {
        throw rpcErr;
      }

      const to = from + ORDERS_PAGE_SIZE - 1;
      let query = supabase
        .from("orders")
        .select(ORDER_LIST_COLUMNS, { count: "exact" })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });

      if (filter !== "all") {
        query = query.eq("status", filter);
      }

      if (debouncedSearch) {
        const q = debouncedSearch.replace(/[,()]/g, "");
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q);
        if (isUuid) {
          query = query.or(`id.eq.${q},stripe_session_id.ilike.%${q}%`);
        } else {
          query = query.or(
            `stripe_session_id.ilike.%${q}%,address_snapshot->>full_name.ilike.%${q}%,address_snapshot->>name.ilike.%${q}%,address_snapshot->>email.ilike.%${q}%,address_snapshot->>phone.ilike.%${q}%`
          );
        }
      }

      query = query.range(from, to);

      const { data, count, error } = await query;
      if (reqSeq !== fetchSeqRef.current) return;

      if (error) {
        throw error;
      }

      const rows = data || [];
      const orderIds = rows.map((r: any) => r.id);

      // Attach deliveries & durable email dispatch rows for visible page only
      const deliveryMap = new Map<string, any>();
      const dispatchMap = new Map<string, any[]>();
      if (orderIds.length > 0) {
        const [{ data: delData }, { data: dispData }] = await Promise.all([
          (supabase.from("deliveries" as any) as any)
            .select("order_id, carrier, tracking_id, status, estimated_delivery")
            .in("order_id", orderIds),
          (supabase.from("order_email_dispatches" as any) as any)
            .select("order_id, notification_type, status, error_message, sent_at, attempts, recipient_email")
            .in("order_id", orderIds),
        ]);
        if (reqSeq !== fetchSeqRef.current) return;

        (delData || []).forEach((d: any) => deliveryMap.set(d.order_id, d));
        (dispData || []).forEach((ed: any) => {
          const arr = dispatchMap.get(ed.order_id) || [];
          arr.push(ed);
          dispatchMap.set(ed.order_id, arr);
        });
      }

      setOrders(
        rows.map((r: any) => ({
          ...r,
          delivery: deliveryMap.get(r.id) || null,
          email_dispatches: dispatchMap.get(r.id) || [],
        }))
      );
      setTotalCount(count ?? rows.length);
    } catch (err: any) {
      if (reqSeq !== fetchSeqRef.current) return;
      const msg = err?.message || "Failed to load orders.";
      setLoadError(msg);
      if (!silent) toast({ title: "Failed to load orders", description: msg, variant: "destructive" });
    } finally {
      if (reqSeq === fetchSeqRef.current && !silent) {
        setLoading(false);
      }
    }
  }, [filter, page, debouncedSearch, toast]);

  useEffect(() => {
    void fetchOrders();
  }, [fetchOrders]);

  // Keep emailDetailOrder synced after refreshes
  useEffect(() => {
    if (!emailDetailOrder) return;
    const latest = orders.find((o) => o.id === emailDetailOrder.id);
    if (latest) setEmailDetailOrder(latest);
  }, [orders, emailDetailOrder]);

  useEffect(() => {
    const debouncedReload = () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = window.setTimeout(() => {
        void fetchOrders(true);
      }, 500);
    };

    const channel = supabase
      .channel("admin-orders-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, debouncedReload)
      .on("postgres_changes", { event: "*", schema: "public", table: "order_email_dispatches" }, debouncedReload)
      .subscribe();

    return () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      supabase.removeChannel(channel);
    };
  }, [fetchOrders]);

  const executeServerStatusUpdate = async (
    order: any,
    newStatus: string,
    extra: { tracking_id?: string; carrier?: string; estimated_delivery?: string } = {}
  ): Promise<boolean> => {
    setUpdatingOrderId(order.id);
    try {
      const { data, error } = await supabase.functions.invoke("admin-order-action", {
        body: {
          action: "update_status",
          order_id: order.id,
          new_status: newStatus,
          ...extra,
        },
      });

      if (error || data?.error) {
        throw new Error(data?.error || error?.message || "Status update failed.");
      }

      const emailStatus = data?.email_result?.status;
      const emailSuffix =
        emailStatus === "sent"
          ? " & customer emailed"
          : emailStatus === "failed"
          ? " (customer email failed — saved in Outbox for retry)"
          : "";

      const bigshipCancel = data?.bigship_cancel;
      let bigshipNote = "";
      if (bigshipCancel && !bigshipCancel.skipped) {
        bigshipNote = bigshipCancel.success
          ? ` Bigship shipment #${bigshipCancel.customGlobalOrderId} cancelled.`
          : ` Bigship cancel warning: ${bigshipCancel.error || "Cancel manually in Bigship portal."}`;
      }

      toast({
        title: `Order updated to ${newStatus}${emailSuffix}`,
        description: bigshipNote.trim() || undefined,
        variant: bigshipCancel && !bigshipCancel.skipped && !bigshipCancel.success ? "destructive" : "default",
      });
      await fetchOrders(true);
      return true;
    } catch (err: any) {
      toast({
        title: "Status Update Failed",
        description: err?.message || "Could not update order status.",
        variant: "destructive",
      });
      return false;
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const requestStatusChange = (order: any, newStatus: string) => {
    if (newStatus === order.status) return;

    const allowed = getAllowedNextOrderStatuses(order.status, {
      isAdmin,
      hasPaymentRef: Boolean(order.stripe_session_id),
    });
    if (!allowed.includes(newStatus)) {
      toast({
        title: "Transition Not Permitted",
        description: `Cannot change order from "${order.status}" to "${newStatus}".`,
        variant: "destructive",
      });
      return;
    }

    if (newStatus === "refunded") {
      setRefundDialog({
        open: true,
        order,
        reason: "",
        submitting: false,
        error: null,
      });
      return;
    }

    if (newStatus === "shipped") {
      setShipDialog({
        open: true,
        order,
        carrier: order.delivery?.carrier || "",
        trackingId: order.delivery?.tracking_id || "",
        estimatedDelivery: order.delivery?.estimated_delivery
          ? String(order.delivery.estimated_delivery).slice(0, 10)
          : "",
        submitting: false,
        error: null,
      });
      return;
    }

    if (newStatus === "cancelled") {
      setConfirmCancelOrder(order);
      return;
    }

    void executeServerStatusUpdate(order, newStatus);
  };

  const submitShipDialog = async () => {
    if (!shipDialog.order) return;
    const carrier = shipDialog.carrier.trim();
    const trackingId = shipDialog.trackingId.trim();
    if (!carrier || !trackingId) {
      setShipDialog((p) => ({
        ...p,
        error: "Both Carrier name and Tracking Number / AWB are required before marking an order shipped.",
      }));
      return;
    }

    setShipDialog((p) => ({ ...p, submitting: true, error: null }));
    const ok = await executeServerStatusUpdate(shipDialog.order, "shipped", {
      carrier,
      tracking_id: trackingId,
      estimated_delivery: shipDialog.estimatedDelivery.trim() || undefined,
    });
    if (ok) {
      setShipDialog((p) => ({ ...p, open: false, submitting: false }));
    } else {
      setShipDialog((p) => ({
        ...p,
        submitting: false,
        error: "Could not mark order shipped. Please verify details and try again.",
      }));
    }
  };

  const submitRefundDialog = async () => {
    if (!refundDialog.order) return;
    setRefundDialog((p) => ({ ...p, submitting: true, error: null }));
    setUpdatingOrderId(refundDialog.order.id);
    try {
      const { data, error } = await supabase.functions.invoke("admin-order-action", {
        body: {
          action: "refund_order",
          order_id: refundDialog.order.id,
          reason: refundDialog.reason.trim() || "Admin-initiated full refund",
        },
      });

      if (error || data?.error) {
        throw new Error(data?.error || error?.message || "Gateway refund request failed.");
      }

      const mailStatus = data?.email_result?.status;
      const bigshipCancel = data?.bigship_cancel;
      const bigshipMsg =
        bigshipCancel && !bigshipCancel.skipped
          ? bigshipCancel.success
            ? ` Bigship shipment #${bigshipCancel.customGlobalOrderId} cancelled.`
            : ` Note: Bigship cancel failed (${bigshipCancel.error}).`
          : "";
      toast({
        title: "Razorpay Refund Issued",
        description: `Refund ${data.refund_id || ""} processed for ₹${Number(data.refund_amount || refundDialog.order.total).toFixed(2)}.${
          mailStatus === "failed" ? " Refund email failed — queued in outbox for retry." : ""
        }${bigshipMsg}`,
      });
      setRefundDialog({ open: false, order: null, reason: "", submitting: false, error: null });
      await fetchOrders(true);
    } catch (err: any) {
      const msg = err?.message || "Could not process payment refund.";
      setRefundDialog((p) => ({ ...p, submitting: false, error: msg }));
      toast({ title: "Refund Failed", description: msg, variant: "destructive" });
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const retryOrderEmail = async (orderId: string, notificationType?: string) => {
    const key = notificationType ? `${orderId}:${notificationType}` : orderId;
    setRetryingKey(key);
    try {
      const { data, error } = await supabase.functions.invoke("send-order-notification", {
        body: {
          action: "retry_order_emails",
          order_id: orderId,
          ...(notificationType ? { notification_type: notificationType } : {}),
        },
      });
      if (error || data?.error) {
        toast({
          title: "Retry Failed",
          description: data?.error || error?.message || "Could not reach notification service.",
          variant: "destructive",
        });
      } else {
        const resultsMap = data?.results || {};
        const entries = Object.entries(resultsMap);
        const failedCount = entries.filter(([, v]: any) => v?.status === "failed").length;
        const sentCount = entries.filter(([, v]: any) => v?.status === "sent").length;
        toast({
          title: failedCount > 0 ? "Email Retry Partially Failed" : "Email Dispatches Completed",
          description:
            entries.length > 0
              ? `Sent: ${sentCount} · Failed: ${failedCount}`
              : "No pending/failed email dispatches needed retry.",
          variant: failedCount > 0 ? "destructive" : "default",
        });
      }
      await fetchOrders(true);
    } catch (e: any) {
      toast({ title: "Retry Failed", description: e?.message || "Error retrying email", variant: "destructive" });
    } finally {
      setRetryingKey(null);
    }
  };

  const viewInvoice = async (order: any) => {
    setInvoiceOrder(order);
    setInvoiceItems([]);
    setInvoiceError(null);
    setInvoiceLoading(true);
    setInvoiceOpen(true);

    try {
      const { data, error } = await supabase
        .from("order_items")
        .select("id, order_id, product_id, product_name, price, quantity")
        .eq("order_id", order.id);

      if (error) {
        throw error;
      }
      setInvoiceItems(data || []);
    } catch (err: any) {
      const msg = err?.message || "Failed to load line items for this invoice.";
      setInvoiceError(msg);
      toast({ title: "Invoice Load Failed", description: msg, variant: "destructive" });
    } finally {
      setInvoiceLoading(false);
    }
  };

  const getCustomerSummary = (o: any) => {
    const snap = o.address_snapshot || {};
    return {
      name: snap.full_name || snap.name || "Customer",
      email: snap.email || "",
      phone: snap.phone || "",
    };
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h2 className="text-2xl font-heading font-bold text-foreground">Orders</h2>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Search order ID, customer, email, AWB..."
              className="pl-9 w-full sm:w-72"
            />
          </div>
          <Select
            value={filter}
            onValueChange={(val) => {
              setFilter(val);
              setPage(0);
            }}
          >
            <SelectTrigger className="w-full sm:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Orders</SelectItem>
              {ORDER_STATUSES.map((s) => (
                <SelectItem key={s} value={s} className="capitalize">
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {canReadTestCleanup && (
            <Button variant="outline" size="sm" onClick={() => setTestCleanupOpen(true)} className="shrink-0">
              <FlaskConical className="h-3.5 w-3.5 mr-1.5" /> Test-Order Cleanup
            </Button>
          )}
        </div>
      </div>

      {loadError && <AdminErrorBanner message={loadError} onRetry={() => fetchOrders()} />}

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order ID</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Total</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Emails</TableHead>
                <TableHead>Update</TableHead>
                <TableHead>Invoice</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <AdminTableLoadingRows colSpan={8} />
              ) : orders.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-muted-foreground py-8">
                    No orders found.
                  </TableCell>
                </TableRow>
              ) : (
                orders.map((o) => {
                  const cust = getCustomerSummary(o);
                  const emailSummary = summarizeOrderEmailStatuses(o);
                  const allowedNext = getAllowedNextOrderStatuses(o.status, {
                    isAdmin,
                    hasPaymentRef: Boolean(o.stripe_session_id),
                  });
                  const isBusy = updatingOrderId === o.id;

                  return (
                    <TableRow key={o.id}>
                      <TableCell className="font-mono text-xs">
                        <div>{o.id.slice(0, 8)}...</div>
                        {o.delivery?.tracking_id && (
                          <div className="text-[10px] text-muted-foreground">AWB: {o.delivery.tracking_id}</div>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="text-xs">
                          <div className="font-medium text-foreground">{cust.name}</div>
                          {cust.email && <div className="text-muted-foreground">{cust.email}</div>}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap">
                        {format(new Date(o.created_at), "MMM dd, yyyy")}
                      </TableCell>
                      <TableCell className="font-semibold">₹{Number(o.total).toFixed(0)}</TableCell>
                      <TableCell>
                        <span
                          className={`text-xs font-medium px-2 py-1 rounded-full capitalize ${
                            o.status === "confirmed"
                              ? "bg-secondary/20 text-secondary"
                              : o.status === "shipped"
                              ? "bg-accent/30 text-accent-foreground"
                              : o.status === "delivered"
                              ? "bg-primary/20 text-primary"
                              : o.status === "cancelled" || o.status === "refunded"
                              ? "bg-destructive/20 text-destructive"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {o.status}
                        </span>
                        {o.status === "refunded" && o.refund_id && (
                          <div className="text-[10px] font-mono text-muted-foreground mt-0.5">{o.refund_id}</div>
                        )}
                        {o.manual_serviceability_review && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                            Manual PIN Check
                          </div>
                        )}
                        {(o.is_test_order || testTagMap[o.id]) && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-purple-100 text-purple-800">
                            Test Order
                          </div>
                        )}
                        {canTagTestOrders && o.status === "pending" && !String(o.stripe_session_id || "").startsWith("pay_") && (
                          <button
                            type="button"
                            onClick={async () => {
                              const nextTag = !(o.is_test_order || testTagMap[o.id]);
                              const { error } = await (supabase.rpc as any)("tag_test_order", {
                                p_order_id: o.id,
                                p_is_test: nextTag,
                                p_note: nextTag ? "Tagged from Orders table" : null,
                              });
                              if (error) {
                                toast({ title: "Tag failed", description: error.message, variant: "destructive" });
                              } else {
                                setTestTagMap((p) => ({ ...p, [o.id]: nextTag }));
                                toast({ title: nextTag ? "Marked as Test Order" : "Removed Test Tag" });
                              }
                            }}
                            className="mt-1 block text-[10px] text-primary hover:underline"
                          >
                            {o.is_test_order || testTagMap[o.id] ? "Unmark test" : "Mark as test"}
                          </button>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEmailDetailOrder(o)}
                            className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border ${
                              emailSummary.hasFailure
                                ? "bg-destructive/10 text-destructive border-destructive/30"
                                : emailSummary.isAllSent
                                ? "bg-green-50 text-green-800 border-green-200 dark:bg-green-950/30 dark:text-green-300 dark:border-green-800/40"
                                : emailSummary.isPartial
                                ? "bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-800/40"
                                : "bg-muted text-muted-foreground border-border"
                            }`}
                            title="Inspect per-recipient email outbox"
                          >
                            {emailSummary.hasFailure ? (
                              <AlertCircle className="h-3 w-3 shrink-0" />
                            ) : emailSummary.isAllSent ? (
                              <CheckCircle2 className="h-3 w-3 shrink-0" />
                            ) : emailSummary.isPartial ? (
                              <Clock className="h-3 w-3 shrink-0" />
                            ) : (
                              <Mail className="h-3 w-3 shrink-0" />
                            )}
                            <span>{emailSummary.overallLabel}</span>
                            <span className="opacity-75 text-[10px]">
                              (C:{emailSummary.customerStatus === "sent" ? "✓" : emailSummary.customerStatus === "failed" ? "!" : "…"} · A:
                              {emailSummary.adminStatus === "sent" ? "✓" : emailSummary.adminStatus === "failed" ? "!" : "…"})
                            </span>
                          </button>
                          {emailSummary.hasRetryable && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              disabled={retryingKey === o.id}
                              onClick={() => retryOrderEmail(o.id)}
                              title="Retry pending/failed outbox emails"
                            >
                              {retryingKey === o.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <RefreshCw className="h-3.5 w-3.5" />
                              )}
                            </Button>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Select
                          value={o.status}
                          disabled={isBusy || allowedNext.length === 0}
                          onValueChange={(v) => requestStatusChange(o, v)}
                        >
                          <SelectTrigger className="w-36 h-8 text-xs">
                            {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SelectValue />}
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={o.status} className="capitalize text-xs">
                              {o.status}
                            </SelectItem>
                            {ORDER_STATUSES.filter((s) => s !== o.status).map((s) => {
                              const permitted = allowedNext.includes(s);
                              return (
                                <SelectItem
                                  key={s}
                                  value={s}
                                  disabled={!permitted}
                                  className="capitalize text-xs"
                                >
                                  {s} {!permitted ? "(Locked)" : ""}
                                </SelectItem>
                              );
                            })}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="icon" onClick={() => viewInvoice(o)} title="View Invoice">
                          <FileText className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
          <AdminPaginationBar
            page={page}
            pageSize={ORDERS_PAGE_SIZE}
            totalCount={totalCount}
            onPageChange={setPage}
            loading={loading}
          />
        </CardContent>
      </Card>

      {/* Email Dispatch Outbox Dialog */}
      <Dialog open={Boolean(emailDetailOrder)} onOpenChange={(open) => !open && setEmailDetailOrder(null)}>
        <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Email Dispatch Outbox (#{emailDetailOrder?.id?.slice(0, 8).toUpperCase()})</DialogTitle>
            <DialogDescription>
              Durable per-notification delivery log across confirmation, admin alert, and lifecycle emails.
            </DialogDescription>
          </DialogHeader>
          {emailDetailOrder && (() => {
            const summary = summarizeOrderEmailStatuses(emailDetailOrder);
            return (
              <div className="space-y-3 text-sm">
                {summary.allDispatches.map((d) => {
                  const rowKey = `${emailDetailOrder.id}:${d.notification_type}`;
                  const canRetryRow = emailDetailOrder.status !== "pending" && d.status !== "sent" && d.status !== "skipped";
                  return (
                    <div key={d.notification_type} className="p-3 rounded-lg border border-border space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-xs">{formatNotificationTypeLabel(d.notification_type)}</span>
                        <span
                          className={`text-[11px] font-mono capitalize px-2 py-0.5 rounded ${
                            d.status === "sent"
                              ? "bg-green-100 text-green-800 dark:bg-green-950/40 dark:text-green-300"
                              : d.status === "failed"
                              ? "bg-destructive/10 text-destructive"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {d.status}
                        </span>
                      </div>
                      {d.recipient_email && (
                        <div className="text-xs text-muted-foreground">To: {d.recipient_email}</div>
                      )}
                      {d.sent_at && (
                        <div className="text-xs text-muted-foreground">
                          Sent at: {new Date(d.sent_at).toLocaleString()}
                        </div>
                      )}
                      {d.error_message && (
                        <div className="text-xs text-destructive bg-destructive/10 p-2 rounded mt-1">
                          {d.error_message}
                        </div>
                      )}
                      {canRetryRow && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="mt-1 h-7 text-xs"
                          disabled={retryingKey === rowKey}
                          onClick={() => retryOrderEmail(emailDetailOrder.id, d.notification_type)}
                        >
                          {retryingKey === rowKey ? (
                            <><Loader2 className="h-3 w-3 animate-spin mr-1.5" /> Retrying...</>
                          ) : (
                            <><RefreshCw className="h-3 w-3 mr-1.5" /> Retry This Email</>
                          )}
                        </Button>
                      )}
                    </div>
                  );
                })}

                {summary.hasRetryable && (
                  <Button
                    className="w-full"
                    disabled={retryingKey === emailDetailOrder.id}
                    onClick={() => retryOrderEmail(emailDetailOrder.id)}
                  >
                    {retryingKey === emailDetailOrder.id ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin mr-2" /> Retrying All...
                      </>
                    ) : (
                      <>
                        <RefreshCw className="h-4 w-4 mr-2" /> Retry All Pending / Failed Emails
                      </>
                    )}
                  </Button>
                )}
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Shipped Tracking Requirement Dialog */}
      <Dialog
        open={shipDialog.open}
        onOpenChange={(open) => !shipDialog.submitting && setShipDialog((p) => ({ ...p, open }))}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Truck className="h-5 w-5 text-primary" /> Shipment &amp; Tracking Details
            </DialogTitle>
            <DialogDescription>
              Order #{shipDialog.order?.id?.slice(0, 8).toUpperCase()} requires courier carrier and tracking ID before marking shipped.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="ship-carrier">Courier / Carrier Name *</Label>
              <Input
                id="ship-carrier"
                value={shipDialog.carrier}
                onChange={(e) => setShipDialog((p) => ({ ...p, carrier: e.target.value, error: null }))}
                placeholder="e.g. Bigship / Delhivery / BlueDart"
              />
            </div>
            <div>
              <Label htmlFor="ship-awb">Tracking Number / AWB *</Label>
              <Input
                id="ship-awb"
                value={shipDialog.trackingId}
                onChange={(e) => setShipDialog((p) => ({ ...p, trackingId: e.target.value, error: null }))}
                placeholder="Enter courier tracking number"
                className="font-mono"
              />
            </div>
            <div>
              <Label htmlFor="ship-eta">Estimated Delivery Date (Optional)</Label>
              <Input
                id="ship-eta"
                type="date"
                value={shipDialog.estimatedDelivery}
                onChange={(e) => setShipDialog((p) => ({ ...p, estimatedDelivery: e.target.value }))}
              />
            </div>
            {shipDialog.error && (
              <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-xs text-destructive">
                {shipDialog.error}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={shipDialog.submitting}
              onClick={() => setShipDialog((p) => ({ ...p, open: false }))}
            >
              Cancel
            </Button>
            <Button disabled={shipDialog.submitting} onClick={submitShipDialog}>
              {shipDialog.submitting ? <><Loader2 className="h-4 w-4 animate-spin mr-2" /> Saving...</> : "Confirm & Mark Shipped"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Server-Side Razorpay Refund Dialog */}
      <Dialog
        open={refundDialog.open}
        onOpenChange={(open) => !refundDialog.submitting && setRefundDialog((p) => ({ ...p, open }))}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <CreditCard className="h-5 w-5" /> Issue Razorpay Refund
            </DialogTitle>
            <DialogDescription>
              This calls the Razorpay Refund API for order #{refundDialog.order?.id?.slice(0, 8).toUpperCase()}. The order will be marked refunded only after Razorpay confirms the refund.
            </DialogDescription>
          </DialogHeader>
          {refundDialog.order && (
            <div className="space-y-4">
              <div className="p-3 rounded-lg bg-muted text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Refund Amount</span>
                  <span className="font-bold text-foreground">₹{Number(refundDialog.order.total).toFixed(2)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Payment Reference</span>
                  <span className="font-mono text-foreground">{refundDialog.order.stripe_session_id || "None"}</span>
                </div>
              </div>
              <div>
                <Label htmlFor="refund-reason">Refund Reason (for audit &amp; customer email)</Label>
                <Textarea
                  id="refund-reason"
                  rows={2}
                  value={refundDialog.reason}
                  onChange={(e) => setRefundDialog((p) => ({ ...p, reason: e.target.value, error: null }))}
                  placeholder="e.g. Customer requested cancellation / Damaged in transit"
                />
              </div>
              {refundDialog.error && (
                <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-xs text-destructive">
                  {refundDialog.error}
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={refundDialog.submitting}
              onClick={() => setRefundDialog((p) => ({ ...p, open: false }))}
            >
              Cancel
            </Button>
            <Button variant="destructive" disabled={refundDialog.submitting} onClick={submitRefundDialog}>
              {refundDialog.submitting ? (
                <><Loader2 className="h-4 w-4 animate-spin mr-2" /> Processing Refund...</>
              ) : (
                "Process Gateway Refund"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Order Cancellation */}
      <ConfirmDialog
        open={Boolean(confirmCancelOrder)}
        onOpenChange={(open) => !open && setConfirmCancelOrder(null)}
        title="Confirm Order Cancellation"
        description={`Are you sure you want to cancel order #${confirmCancelOrder?.id?.slice(0, 8).toUpperCase()}?`}
        confirmText="Cancel Order"
        variant="destructive"
        onConfirm={() => {
          const target = confirmCancelOrder;
          setConfirmCancelOrder(null);
          if (target) void executeServerStatusUpdate(target, "cancelled");
        }}
      />

      {/* GST Invoice Dialog with Loading & Error States */}
      <Dialog open={invoiceOpen} onOpenChange={setInvoiceOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          {invoiceLoading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              <span className="text-sm">Loading invoice line items...</span>
            </div>
          ) : invoiceError ? (
            <div className="py-8 text-center space-y-4">
              <AlertCircle className="h-8 w-8 text-destructive mx-auto" />
              <div>
                <h3 className="font-heading font-semibold text-base text-foreground">Could Not Load Invoice</h3>
                <p className="text-xs text-muted-foreground mt-1">{invoiceError}</p>
              </div>
              {invoiceOrder && (
                <Button size="sm" onClick={() => viewInvoice(invoiceOrder)}>
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry
                </Button>
              )}
            </div>
          ) : (
            invoiceOrder && (
              <GSTInvoice order={invoiceOrder} items={invoiceItems} onClose={() => setInvoiceOpen(false)} />
            )
          )}
        </DialogContent>
      </Dialog>

      <TestOrderCleanupPanel
        open={testCleanupOpen}
        onOpenChange={setTestCleanupOpen}
        isMaster={isMaster}
        access={marketingAccess}
        flags={flagRecord}
        onCleaned={() => void fetchOrders(true)}
      />
    </div>
  );
};

export default AdminOrders;
