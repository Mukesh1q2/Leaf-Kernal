import { useEffect, useState, useCallback, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import { FileText, Search, RefreshCw, Mail, AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import GSTInvoice from "@/components/GSTInvoice";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { AdminErrorBanner, AdminTableLoadingRows, AdminPaginationBar } from "@/components/admin/AdminListStatus";

const ORDERS_PAGE_SIZE = 25;
const ORDER_LIST_COLUMNS =
  "id, user_id, status, subtotal, discount, loyalty_discount, shipping, total, address_snapshot, stripe_session_id, coupon_code, created_at, customer_email_status, customer_email_sent_at, customer_email_error, admin_email_status, admin_email_sent_at, admin_email_error";

const statuses = ["pending", "confirmed", "shipped", "delivered", "cancelled", "refunded"];

const STATUS_TO_LIFECYCLE_EMAIL: Record<string, string> = {
  shipped: "customer_shipping_update",
  delivered: "customer_delivery_update",
  cancelled: "customer_cancellation",
  refunded: "customer_refund",
};

const AdminOrders = () => {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [emailDetailOrder, setEmailDetailOrder] = useState<any | null>(null);
  const [confirmTransition, setConfirmTransition] = useState<{
    open: boolean;
    order: any | null;
    newStatus: string;
  }>({ open: false, order: null, newStatus: "" });
  const [invoiceOrder, setInvoiceOrder] = useState<any>(null);
  const [invoiceItems, setInvoiceItems] = useState<any[]>([]);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const { toast } = useToast();
  const debounceTimerRef = useRef<number | undefined>();

  const hasSearch = search.trim().length > 0;

  const fetchOrders = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      let query = supabase
        .from("orders")
        .select(ORDER_LIST_COLUMNS, { count: "exact" })
        .order("created_at", { ascending: false });

      if (filter !== "all") {
        query = query.eq("status", filter);
      }

      if (hasSearch) {
        query = query.limit(250);
      } else {
        const from = page * ORDERS_PAGE_SIZE;
        const to = from + ORDERS_PAGE_SIZE - 1;
        query = query.range(from, to);
      }

      const { data, count, error } = await query;
      if (error) {
        setLoadError(error.message || "Failed to load orders.");
        if (!silent) toast({ title: "Failed to load orders", description: error.message, variant: "destructive" });
        return;
      }
      setOrders(data || []);
      setTotalCount(count ?? (data || []).length);
    } catch (err: any) {
      setLoadError(err?.message || "Failed to load orders.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [filter, page, hasSearch, toast]);

  useEffect(() => {
    void fetchOrders();
  }, [fetchOrders]);

  useEffect(() => {
    const channel = supabase
      .channel("admin-orders-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "orders" },
        () => {
          if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = window.setTimeout(() => {
            void fetchOrders(true);
          }, 500);
        }
      )
      .subscribe();

    return () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      supabase.removeChannel(channel);
    };
  }, [fetchOrders]);

  const executeStatusUpdate = async (order: any, newStatus: string) => {
    const id = order.id;
    const currentStatus = order.status;
    if (newStatus === currentStatus) return;

    if (newStatus === "cancelled" && (currentStatus === "shipped" || currentStatus === "delivered")) {
      toast({
        title: "Invalid Transition",
        description: `Cannot cancel an order that has already been ${currentStatus}.`,
        variant: "destructive",
      });
      return;
    }

    const { error } = await supabase.from("orders").update({ status: newStatus }).eq("id", id);
    if (error) {
      toast({
        title: "Update Failed",
        description: error.message,
        variant: "destructive",
      });
      return;
    }

    let emailSuffix = "";
    const lifecycleEvent = STATUS_TO_LIFECYCLE_EMAIL[newStatus];
    if (lifecycleEvent && currentStatus !== "pending") {
      try {
        const { data: emailRes, error: emailErr } = await supabase.functions.invoke("send-order-notification", {
          body: {
            action: "lifecycle_email",
            order_id: id,
            event_type: lifecycleEvent,
          },
        });
        if (emailErr || emailRes?.result?.status === "failed") {
          emailSuffix = " (customer email notification failed — check email settings)";
        } else if (emailRes?.result?.status === "sent") {
          emailSuffix = " & customer emailed";
        }
      } catch {
        emailSuffix = " (could not reach notification service)";
      }
    }

    toast({ title: `Order updated to ${newStatus}${emailSuffix}` });
    fetchOrders();
  };

  const requestStatusChange = (order: any, newStatus: string) => {
    if (newStatus === order.status) return;
    if (newStatus === "cancelled" || newStatus === "refunded") {
      setConfirmTransition({ open: true, order, newStatus });
      return;
    }
    executeStatusUpdate(order, newStatus);
  };

  const retryOrderEmail = async (orderId: string) => {
    setRetryingId(orderId);
    try {
      const { data, error } = await supabase.functions.invoke("send-order-notification", {
        body: { action: "retry_confirmation", order_id: orderId },
      });
      if (error) {
        toast({ title: "Retry Failed", description: error.message, variant: "destructive" });
      } else {
        const custStatus = data?.result?.customer?.status;
        const adminStatus = data?.result?.admin?.status;
        toast({
          title: "Notification Dispatch Attempted",
          description: `Customer: ${custStatus || "unknown"} · Admin: ${adminStatus || "unknown"}`,
          variant: custStatus === "failed" || adminStatus === "failed" ? "destructive" : "default",
        });
      }
      await fetchOrders();
    } catch (e: any) {
      toast({ title: "Retry Failed", description: e.message, variant: "destructive" });
    } finally {
      setRetryingId(null);
    }
  };

  const viewInvoice = async (order: any) => {
    const { data } = await supabase
      .from("order_items")
      .select("id, order_id, product_id, product_name, price, quantity")
      .eq("order_id", order.id);
    setInvoiceOrder(order);
    setInvoiceItems(data || []);
    setInvoiceOpen(true);
  };

  const getCustomerSummary = (o: any) => {
    const snap = o.address_snapshot || {};
    return {
      name: snap.full_name || snap.name || "Customer",
      email: snap.email || "",
      phone: snap.phone || "",
    };
  };

  const filtered = orders.filter((o) => {
    const matchesStatus = filter === "all" || o.status === filter;
    if (!matchesStatus) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    const cust = getCustomerSummary(o);
    return (
      o.id.toLowerCase().includes(q) ||
      cust.name.toLowerCase().includes(q) ||
      cust.email.toLowerCase().includes(q) ||
      cust.phone.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h2 className="text-2xl font-heading font-bold text-foreground">Orders</h2>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order ID, customer, email..."
              className="pl-9 w-full sm:w-64"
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
              {statuses.map((s) => (
                <SelectItem key={s} value={s} className="capitalize">
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
              ) : (
                filtered.map((o) => {
                  const cust = getCustomerSummary(o);
                  const emailHasFailure =
                    o.customer_email_status === "failed" || o.admin_email_status === "failed";
                  const canRetryEmail =
                    o.status !== "pending" &&
                    (emailHasFailure ||
                      o.customer_email_status === "pending" ||
                      o.admin_email_status === "pending");

                  return (
                    <TableRow key={o.id}>
                      <TableCell className="font-mono text-xs">{o.id.slice(0, 8)}...</TableCell>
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
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEmailDetailOrder(o)}
                            className={`inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded border ${
                              emailHasFailure
                                ? "bg-destructive/10 text-destructive border-destructive/30"
                                : o.customer_email_status === "sent" && o.admin_email_status === "sent"
                                ? "bg-green-50 text-green-800 border-green-200"
                                : "bg-muted text-muted-foreground border-border"
                            }`}
                            title="Inspect email delivery details"
                          >
                            {emailHasFailure ? (
                              <AlertCircle className="h-3 w-3" />
                            ) : o.customer_email_status === "sent" && o.admin_email_status === "sent" ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              <Mail className="h-3 w-3" />
                            )}
                            <span>
                              {emailHasFailure
                                ? "Failed"
                                : o.customer_email_status === "sent" && o.admin_email_status === "sent"
                                ? "Sent"
                                : o.customer_email_status || "pending"}
                            </span>
                          </button>
                          {canRetryEmail && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              disabled={retryingId === o.id}
                              onClick={() => retryOrderEmail(o.id)}
                              title="Retry order confirmation email"
                            >
                              {retryingId === o.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <RefreshCw className="h-3.5 w-3.5" />
                              )}
                            </Button>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Select value={o.status} onValueChange={(v) => requestStatusChange(o, v)}>
                          <SelectTrigger className="w-32 h-8 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {statuses.map((s) => {
                              const isCancellationBlocked =
                                s === "cancelled" && (o.status === "shipped" || o.status === "delivered");
                              return (
                                <SelectItem
                                  key={s}
                                  value={s}
                                  disabled={isCancellationBlocked}
                                  className="capitalize text-xs"
                                >
                                  {s} {isCancellationBlocked ? "(Locked)" : ""}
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
              {!loading && filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-muted-foreground py-8">
                    No orders found.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {!hasSearch && (
            <AdminPaginationBar
              page={page}
              pageSize={ORDERS_PAGE_SIZE}
              totalCount={totalCount}
              onPageChange={setPage}
              loading={loading}
            />
          )}
        </CardContent>
      </Card>

      {/* Email Status Details Dialog */}
      <Dialog open={Boolean(emailDetailOrder)} onOpenChange={(open) => !open && setEmailDetailOrder(null)}>
        <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Email Delivery Status (#{emailDetailOrder?.id?.slice(0, 8).toUpperCase()})</DialogTitle>
          </DialogHeader>
          {emailDetailOrder && (
            <div className="space-y-4 text-sm">
              <div className="p-3 rounded-lg border border-border space-y-1">
                <div className="font-semibold">Customer Confirmation</div>
                <div>
                  Status: <span className="font-mono capitalize">{emailDetailOrder.customer_email_status || "pending"}</span>
                </div>
                {emailDetailOrder.customer_email_sent_at && (
                  <div className="text-xs text-muted-foreground">
                    Sent at: {new Date(emailDetailOrder.customer_email_sent_at).toLocaleString()}
                  </div>
                )}
                {emailDetailOrder.customer_email_error && (
                  <div className="text-xs text-destructive bg-destructive/10 p-2 rounded mt-1">
                    {emailDetailOrder.customer_email_error}
                  </div>
                )}
              </div>
              <div className="p-3 rounded-lg border border-border space-y-1">
                <div className="font-semibold">Admin New-Order Alert</div>
                <div>
                  Status: <span className="font-mono capitalize">{emailDetailOrder.admin_email_status || "pending"}</span>
                </div>
                {emailDetailOrder.admin_email_sent_at && (
                  <div className="text-xs text-muted-foreground">
                    Sent at: {new Date(emailDetailOrder.admin_email_sent_at).toLocaleString()}
                  </div>
                )}
                {emailDetailOrder.admin_email_error && (
                  <div className="text-xs text-destructive bg-destructive/10 p-2 rounded mt-1">
                    {emailDetailOrder.admin_email_error}
                  </div>
                )}
              </div>
              {emailDetailOrder.status !== "pending" && (
                <Button
                  className="w-full"
                  disabled={retryingId === emailDetailOrder.id}
                  onClick={() => retryOrderEmail(emailDetailOrder.id)}
                >
                  {retryingId === emailDetailOrder.id ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin mr-2" /> Retrying...
                    </>
                  ) : (
                    <>
                      <RefreshCw className="h-4 w-4 mr-2" /> Retry Pending / Failed Confirmations
                    </>
                  )}
                </Button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Confirm Cancel / Refund */}
      <ConfirmDialog
        open={confirmTransition.open}
        onOpenChange={(open) => setConfirmTransition((p) => ({ ...p, open }))}
        title={`Confirm Order ${confirmTransition.newStatus === "refunded" ? "Refund" : "Cancellation"}`}
        description={`Are you sure you want to mark order #${confirmTransition.order?.id?.slice(0, 8).toUpperCase()} as "${confirmTransition.newStatus}"? This will record the update and notify the customer by email if configured.`}
        confirmText={`Mark as ${confirmTransition.newStatus}`}
        variant="destructive"
        onConfirm={() => {
          const target = confirmTransition;
          setConfirmTransition({ open: false, order: null, newStatus: "" });
          if (target.order) executeStatusUpdate(target.order, target.newStatus);
        }}
      />

      <Dialog open={invoiceOpen} onOpenChange={setInvoiceOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          {invoiceOrder && <GSTInvoice order={invoiceOrder} items={invoiceItems} onClose={() => setInvoiceOpen(false)} />}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminOrders;
