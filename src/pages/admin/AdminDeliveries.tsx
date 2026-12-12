import { useEffect, useState, useCallback, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { format } from "date-fns";
import {
  fetchBigshipTracking,
  syncBigshipToDelivery,
  BigshipTrackingResult,
} from "@/services/bigshipTracking";
import { RefreshCw, ExternalLink, Truck, Check, AlertCircle, Search, Loader2, Send, FileText } from "lucide-react";
import { AdminErrorBanner } from "@/components/admin/AdminListStatus";

const STATUSES = ["placed", "packed", "shipped", "out_for_delivery", "delayed", "delivered", "returned"];

async function extractInvokeError(error: any, data: any, fallback: string): Promise<string> {
  if (data?.error) return String(data.error);
  const ctx = error?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const payload = await ctx.json();
      if (payload?.error) return String(payload.error);
    } catch {
      // Ignore parse error and fall back to error message
    }
  }
  return error?.message || fallback;
}

const AdminDeliveries = () => {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState<any>({ tracking_id: "", carrier: "", status: "placed", estimated_delivery: "" });
  const [syncingOrderId, setSyncingOrderId] = useState<string | null>(null);
  const [bookingOrderId, setBookingOrderId] = useState<string | null>(null);
  const [downloadingDoc, setDownloadingDoc] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [fetchingAwb, setFetchingAwb] = useState(false);
  const [previewBigship, setPreviewBigship] = useState<BigshipTrackingResult | null>(null);
  const debounceRef = useRef<number | undefined>();

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      let ordersList: any[] = [];
      const { data: o, error: oErr } = await supabase
        .from("orders")
        .select("id, user_id, status, total, created_at, address_snapshot")
        .order("created_at", { ascending: false })
        .limit(200);

      if (!oErr && o) {
        ordersList = o;
      } else {
        const { data: rpcOrders, error: rpcErr } = await supabase.rpc("get_fulfillment_orders_for_staff" as any, {
          p_limit: 200,
        });
        if (rpcErr) {
          throw new Error(rpcErr.message || oErr?.message || "Failed to load orders");
        }
        if (Array.isArray(rpcOrders)) ordersList = rpcOrders;
      }

      const orderIds = ordersList.map((x: any) => x.id);
      let d: any[] = [];
      if (orderIds.length > 0) {
        const { data: delData, error: dErr } = await (supabase.from("deliveries" as any) as any)
          .select("id, order_id, tracking_id, carrier, status, estimated_delivery, updated_at, bigship_order_id, bigship_courier_id, bigship_rate, bigship_sync_status, bigship_error, bigship_booked_at")
          .in("order_id", orderIds);
        if (dErr) {
          toast.error(`Could not load delivery records: ${dErr.message}`);
        } else {
          d = delData || [];
        }
      }

      const dmap = new Map(d.map((x: any) => [x.order_id, x]));
      setOrders(ordersList.map((x: any) => ({ ...x, delivery: dmap.get(x.id) })));
    } catch (err: any) {
      setLoadError(err?.message || "Failed to load deliveries.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();

    const triggerDebouncedLoad = () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        void load(true);
      }, 500);
    };

    const channel = supabase
      .channel("admin-deliveries-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "deliveries" }, triggerDebouncedLoad)
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, triggerDebouncedLoad)
      .subscribe();

    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
      supabase.removeChannel(channel);
    };
  }, [load]);

  const openEdit = (order: any) => {
    setEditing(order);
    const d = order.delivery || {};
    setPreviewBigship(null);
    setForm({
      tracking_id: d.tracking_id || "",
      carrier: d.carrier || "",
      status: d.status || "placed",
      estimated_delivery: d.estimated_delivery || "",
    });

    if (d.tracking_id) {
      handleFetchAwbDetails(d.tracking_id);
    }
  };

  const handleFetchAwbDetails = async (awbNumber: string) => {
    const clean = awbNumber.trim();
    if (!clean) return;

    setFetchingAwb(true);
    try {
      const res = await fetchBigshipTracking(clean);
      if (res.success) {
        setPreviewBigship(res);
        setForm((prev: any) => ({
          ...prev,
          carrier: res.carrier || prev.carrier,
          status: res.mappedStatus || prev.status,
          estimated_delivery: res.estimatedDelivery ? res.estimatedDelivery.slice(0, 10) : prev.estimated_delivery,
        }));
        toast.info(`Bigship details loaded: ${res.carrier} (${res.rawStatus})`);
      } else {
        toast.warning(res.error || "Could not fetch Bigship details for this AWB.");
      }
    } catch {
      toast.error("Failed to connect to Bigship.");
    } finally {
      setFetchingAwb(false);
    }
  };

  const syncSingleOrder = async (orderId: string, trackingId?: string) => {
    if (!trackingId) {
      return toast.warning("Order has no tracking ID to sync.");
    }

    setSyncingOrderId(orderId);
    try {
      const res = await syncBigshipToDelivery(orderId, trackingId);
      if (res.success) {
        toast.success(`Synced order #${orderId.slice(0, 8)}: ${res.data?.rawStatus} (${res.data?.carrier})`);
        await load();
      } else {
        toast.error(res.error || "Failed to sync with Bigship.");
      }
    } catch (err: any) {
      toast.error(err?.message || "Sync failed.");
    } finally {
      setSyncingOrderId(null);
    }
  };

  const bookBigshipOrder = async (orderId: string, forceRetry = false) => {
    setBookingOrderId(orderId);
    try {
      const { data, error } = await supabase.functions.invoke("bigship-dispatch", {
        body: { action: "create_and_book", order_id: orderId, force_retry: forceRetry },
      });
      if (error || !data?.success) {
        const msg = await extractInvokeError(error, data, "Bigship booking failed.");
        toast.error(msg);
        await load(true);
        return;
      }
      toast.success(
        `Booked on Bigship (#${data.customGlobalOrderId}) via ${data.carrier}${
          data.awb ? ` · AWB: ${data.awb}` : ""
        }${data.rate ? ` (₹${Number(data.rate).toFixed(2)})` : ""}`
      );
      await load(true);
    } catch (err: any) {
      toast.error(err?.message || "Bigship booking request failed.");
    } finally {
      setBookingOrderId(null);
    }
  };

  const openBigshipDoc = async (orderId: string, docType: "label" | "manifest" | "invoice") => {
    setDownloadingDoc(`${orderId}:${docType}`);
    try {
      const { data, error } = await supabase.functions.invoke("bigship-dispatch", {
        body: { action: "download_document", order_id: orderId, document_type: docType },
      });
      if (error || !data?.success || !data?.url) {
        const msg = await extractInvokeError(error, data, `Could not download Bigship ${docType}.`);
        toast.error(msg);
        return;
      }
      window.open(data.url, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      toast.error(err?.message || `Failed to fetch ${docType}`);
    } finally {
      setDownloadingDoc(null);
    }
  };

  const syncAllActiveOrders = async () => {
    setSyncingAll(true);
    try {
      const { data, error } = await supabase.functions.invoke("sync-bigship-deliveries", {
        body: { limit: 60 },
      });

      if (error || !data?.success) {
        toast.error(data?.error || error?.message || "Bigship batch sync failed.");
        return;
      }

      if ((data.total || 0) === 0) {
        toast.info("No active in-transit shipments found with tracking IDs.");
      } else {
        toast.success(
          `Bigship sync complete: ${data.synced}/${data.total} shipments updated${
            data.notFound ? ` (${data.notFound} awaiting first carrier scan)` : ""
          }.`
        );
      }
      await load(true);
    } catch (err: any) {
      toast.error(err?.message || "Bigship batch sync failed.");
    } finally {
      setSyncingAll(false);
    }
  };

  const save = async () => {
    if (!editing || saving) return;

    if (["cancelled", "refunded"].includes(editing.status) && ["shipped", "out_for_delivery", "delivered"].includes(form.status)) {
      return toast.error(`Cannot dispatch or deliver an order that is ${editing.status}.`);
    }

    if (editing.status === "pending" && ["packed", "shipped", "out_for_delivery", "delivered"].includes(form.status)) {
      return toast.error("Cannot fulfill an order whose payment is still pending.");
    }

    if (["shipped", "out_for_delivery"].includes(form.status) && (!form.tracking_id.trim() || !form.carrier.trim())) {
      return toast.error("Tracking number (AWB) and carrier name are required when marking an order shipped.");
    }

    setSaving(true);
    try {
      const payload: any = {
        order_id: editing.id,
        tracking_id: form.tracking_id.trim() || null,
        carrier: form.carrier.trim() || null,
        status: form.status,
        estimated_delivery: form.estimated_delivery || null,
      };
      if (editing.delivery) {
        const { error } = await (supabase.from("deliveries" as any) as any).update(payload).eq("id", editing.delivery.id);
        if (error) return toast.error(error.message);
      } else {
        const { error } = await (supabase.from("deliveries" as any) as any).insert(payload);
        if (error) return toast.error(error.message);
      }

      // Send transactional lifecycle email when shipped or delivered
      let emailStatusNote = "";
      if (form.status === "delivered" && editing.delivery?.status !== "delivered") {
        const { data: mailRes, error: mailErr } = await supabase.functions.invoke("send-order-notification", {
          body: { action: "lifecycle_email", order_id: editing.id, event_type: "customer_delivery_update" },
        });
        emailStatusNote =
          mailRes?.result?.status === "sent"
            ? " & customer emailed"
            : mailErr || mailRes?.result?.status === "failed"
            ? " (customer email failed — queued in Orders outbox for retry)"
            : "";
      } else if (form.status === "shipped" && editing.delivery?.status !== "shipped") {
        const { data: mailRes, error: mailErr } = await supabase.functions.invoke("send-order-notification", {
          body: {
            action: "lifecycle_email",
            order_id: editing.id,
            event_type: "customer_shipping_update",
            tracking_id: payload.tracking_id,
            carrier: payload.carrier,
          },
        });
        emailStatusNote =
          mailRes?.result?.status === "sent"
            ? " & shipping email sent"
            : mailErr || mailRes?.result?.status === "failed"
            ? " (shipping email failed — queued in Orders outbox for retry)"
            : "";
      }

      toast.success(`Delivery saved${emailStatusNote}`);
      setEditing(null);
      load();
    } finally {
      setSaving(false);
    }
  };

  const filteredOrders = orders.filter((o) => {
    const delivStatus = o.delivery?.status || "placed";
    if (statusFilter !== "all" && delivStatus !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      o.id.toLowerCase().includes(q) ||
      (o.delivery?.tracking_id || "").toLowerCase().includes(q) ||
      (o.delivery?.carrier || "").toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {loadError && <AdminErrorBanner message={loadError} onRetry={() => load()} />}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-2xl font-heading font-bold text-foreground">Delivery Management</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Manage dispatches, assign AWBs, and sync real-time courier tracking via Bigship Logistics.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={syncAllActiveOrders}
          disabled={syncingAll}
          className="gap-2 self-start"
        >
          <RefreshCw size={14} className={syncingAll ? "animate-spin" : ""} />
          {syncingAll ? "Syncing All Shipments…" : "Sync All Active from Bigship"}
        </Button>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by order ID, AWB tracking number, or carrier..."
            className="pl-9"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Stages</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s} value={s} className="capitalize">
                {s.replace(/_/g, " ")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Tracking / AWB</TableHead>
                <TableHead>Carrier</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>ETA</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                    Loading deliveries...
                  </TableCell>
                </TableRow>
              ) : (
                filteredOrders.map((o) => {
                  const hasAwb = Boolean(o.delivery?.tracking_id);
                  const isSyncing = syncingOrderId === o.id;
                  const isBooking = bookingOrderId === o.id;
                  const canBookBigship =
                    !["pending", "cancelled", "refunded"].includes(o.status) &&
                    o.delivery?.bigship_sync_status !== "booked";

                  return (
                    <TableRow key={o.id}>
                      <TableCell className="font-mono text-xs">{o.id.slice(0, 8)}</TableCell>
                      <TableCell className="text-xs whitespace-nowrap">{format(new Date(o.created_at), "MMM dd")}</TableCell>
                      <TableCell className="text-xs">
                        {hasAwb ? (
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 font-mono">
                              <span>{o.delivery.tracking_id}</span>
                              <a
                                href="https://app.bigship.direct/shipment-tracking"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-muted-foreground hover:text-secondary"
                                title="View on Bigship Portal"
                              >
                                <ExternalLink size={12} />
                              </a>
                            </div>
                            {o.delivery?.bigship_order_id && (
                              <div className="text-[10px] text-muted-foreground">
                                Bigship #{o.delivery.bigship_order_id}
                                {o.delivery.bigship_rate ? ` · ₹${Number(o.delivery.bigship_rate).toFixed(0)}` : ""}
                              </div>
                            )}
                          </div>
                        ) : o.delivery?.bigship_sync_status === "failed" ? (
                          <span className="text-[11px] text-destructive" title={o.delivery.bigship_error || "Bigship push failed"}>
                            Bigship Failed
                          </span>
                        ) : (
                          <span className="text-muted-foreground italic">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">{o.delivery?.carrier || "—"}</TableCell>
                      <TableCell className="text-xs capitalize">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                            o.delivery?.status === "delivered"
                              ? "bg-emerald-500/10 text-emerald-600"
                              : o.delivery?.status === "shipped" || o.delivery?.status === "out_for_delivery"
                              ? "bg-blue-500/10 text-blue-600"
                              : o.delivery?.status === "delayed"
                              ? "bg-amber-500/10 text-amber-700"
                              : o.delivery?.status === "returned"
                              ? "bg-rose-500/10 text-rose-600"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {(o.delivery?.status || "placed").replace(/_/g, " ")}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        {o.delivery?.estimated_delivery
                          ? format(new Date(o.delivery.estimated_delivery), "MMM dd")
                          : "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {canBookBigship && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => bookBigshipOrder(o.id, o.delivery?.bigship_sync_status === "failed")}
                              disabled={isBooking}
                              className="h-8 px-2 text-xs gap-1"
                              title="Create Bigship order and book cheapest Ekart courier"
                            >
                              {isBooking ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                              {isBooking ? "Booking…" : o.delivery?.bigship_sync_status === "failed" ? "Retry Bigship" : "Book Ekart"}
                            </Button>
                          )}
                          {o.delivery?.bigship_order_id && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openBigshipDoc(o.id, "label")}
                              disabled={downloadingDoc === `${o.id}:label`}
                              className="h-8 px-2 text-xs gap-1"
                              title="Download Bigship Shipping Label"
                            >
                              <FileText size={12} />
                              Label
                            </Button>
                          )}
                          {hasAwb && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => syncSingleOrder(o.id, o.delivery.tracking_id)}
                              disabled={isSyncing}
                              className="h-8 px-2 text-xs text-secondary hover:text-secondary/80 gap-1"
                              title="Sync live status from Bigship"
                            >
                              <RefreshCw size={12} className={isSyncing ? "animate-spin" : ""} />
                              {isSyncing ? "Syncing…" : "Sync"}
                            </Button>
                          )}
                          <Button size="sm" variant="outline" className="h-8 px-2.5 text-xs" onClick={() => openEdit(o)}>
                            Manage
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
              {!loading && filteredOrders.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                    No matching deliveries found
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Update Delivery & Bigship Tracking</DialogTitle>
          </DialogHeader>

          {editing?.status === "cancelled" && (
            <div className="p-3 rounded bg-destructive/10 text-destructive text-xs font-medium border border-destructive/20 flex items-center gap-2">
              <AlertCircle size={15} />
              <span>Notice: This order is Cancelled. Fulfillment status cannot be set to Shipped or Delivered.</span>
            </div>
          )}

          {editing?.delivery?.bigship_error && (
            <div className="p-3 rounded bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs border border-amber-500/20 space-y-1">
              <p className="font-semibold">Last Bigship Automation Error:</p>
              <p className="font-mono text-[11px]">{editing.delivery.bigship_error}</p>
            </div>
          )}

          {editing?.delivery?.bigship_order_id && (
            <div className="p-3 rounded-lg bg-muted/40 border border-border text-xs flex items-center justify-between gap-2">
              <div>
                <p className="font-semibold">Bigship Order #{editing.delivery.bigship_order_id}</p>
                {editing.delivery.bigship_rate && (
                  <p className="text-muted-foreground text-[11px]">
                    Booked freight: ₹{Number(editing.delivery.bigship_rate).toFixed(2)}
                  </p>
                )}
              </div>
              <div className="flex gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => openBigshipDoc(editing.id, "label")}
                  disabled={downloadingDoc === `${editing.id}:label`}
                >
                  Label PDF
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs"
                  onClick={() => openBigshipDoc(editing.id, "manifest")}
                  disabled={downloadingDoc === `${editing.id}:manifest`}
                >
                  Manifest PDF
                </Button>
              </div>
            </div>
          )}

          <div className="space-y-4">
            <div>
              <Label className="text-xs font-medium">Tracking ID / AWB</Label>
              <div className="flex gap-2 mt-1">
                <Input
                  value={form.tracking_id}
                  onChange={(e) => setForm({ ...form, tracking_id: e.target.value })}
                  placeholder="e.g. SF4384997017BIH"
                  className="font-mono text-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleFetchAwbDetails(form.tracking_id)}
                  disabled={fetchingAwb || !form.tracking_id.trim()}
                  className="shrink-0 gap-1.5 text-xs"
                >
                  <RefreshCw size={12} className={fetchingAwb ? "animate-spin" : ""} />
                  {fetchingAwb ? "Fetching…" : "Auto-Fill"}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                Click Auto-Fill to fetch carrier and status directly from Bigship.
              </p>
            </div>

            {previewBigship && (
              <div className="p-3 rounded-lg bg-muted/60 border border-border text-xs space-y-1.5">
                <div className="flex items-center justify-between font-semibold">
                  <div className="flex items-center gap-1.5">
                    {previewBigship.courierImage && (
                      <img
                        src={previewBigship.courierImage}
                        alt="Courier"
                        className="w-4 h-4 object-contain rounded bg-white p-0.5 border"
                      />
                    )}
                    <span>{previewBigship.carrier}</span>
                  </div>
                  <span className="text-[11px] uppercase tracking-wider text-secondary font-bold">
                    {previewBigship.rawStatus}
                  </span>
                </div>
                {previewBigship.currentLocation && (
                  <p className="text-muted-foreground text-[11px]">
                    Current Hub: <span className="text-foreground">{previewBigship.currentLocation}</span>
                  </p>
                )}
                {previewBigship.latestMessage && (
                  <p className="text-muted-foreground text-[11px] italic">"{previewBigship.latestMessage}"</p>
                )}
              </div>
            )}

            <div>
              <Label className="text-xs font-medium">Carrier</Label>
              <Input
                value={form.carrier}
                onChange={(e) => setForm({ ...form, carrier: e.target.value })}
                placeholder="e.g. Shadowfax, Xpressbees, Delhivery…"
                className="text-xs mt-1"
              />
            </div>

            <div>
              <Label className="text-xs font-medium">Fulfillment Stage</Label>
              <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                <SelectTrigger className="text-xs mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STATUSES.map((s) => {
                    const isBlockedForCancelled =
                      editing?.status === "cancelled" && ["shipped", "out_for_delivery", "delivered"].includes(s);
                    return (
                      <SelectItem key={s} value={s} disabled={isBlockedForCancelled} className="capitalize text-xs">
                        {s.replace(/_/g, " ")} {isBlockedForCancelled ? "(Blocked - Cancelled)" : ""}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-xs font-medium">Estimated Delivery Date</Label>
              <Input
                type="date"
                value={form.estimated_delivery}
                onChange={(e) => setForm({ ...form, estimated_delivery: e.target.value })}
                className="text-xs mt-1"
              />
            </div>
          </div>

          <DialogFooter className="mt-4">
            <Button variant="outline" size="sm" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button size="sm" onClick={save} disabled={saving}>
              {saving ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Saving...
                </>
              ) : (
                "Save Delivery Details"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminDeliveries;
