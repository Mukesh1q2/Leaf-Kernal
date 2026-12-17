import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldCheck, Trash2, Clock } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { formatKolkataDate } from "@/lib/adminReports";
import {
  canPerformMarketingAction,
  type CleanableTestOrder,
  type MarketingApprovalRequest,
  type MyMarketingAccess,
} from "@/lib/marketingAccess";
import { useAuth } from "@/contexts/AuthContext";

export function TestOrderCleanupPanel({
  open,
  onOpenChange,
  isMaster,
  access,
  flags,
  onCleaned,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isMaster: boolean;
  access: MyMarketingAccess | null;
  flags: Record<string, { is_enabled?: boolean }>;
  onCleaned: () => void;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [candidates, setCandidates] = useState<CleanableTestOrder[]>([]);
  const [auditRows, setAuditRows] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<MarketingApprovalRequest[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmCountText, setConfirmCountText] = useState("");
  const [cleanupReason, setCleanupReason] = useState("");
  const [executing, setExecuting] = useState(false);

  const canRead = canPerformMarketingAction({
    access,
    capability: "master_test_order_cleanup",
    action: "read",
    flags,
  });
  const canEdit = canPerformMarketingAction({
    access,
    capability: "master_test_order_cleanup",
    action: "edit",
    flags,
  });
  const canDelete = canPerformMarketingAction({
    access,
    capability: "master_test_order_cleanup",
    action: "delete",
    flags,
  });

  const loadData = useCallback(async () => {
    if (!open || !canRead) return;
    setLoading(true);
    try {
      const [{ data: listData, error: listErr }, { data: auditData }, { data: appData }] = await Promise.all([
        (supabase.rpc as any)("list_cleanable_test_orders"),
        supabase
          .from("test_order_cleanup_audit" as any)
          .select("*")
          .order("cleaned_at", { ascending: false })
          .limit(20),
        supabase
          .from("marketing_approval_requests" as any)
          .select("*")
          .eq("request_type", "test_order_cleanup")
          .order("created_at", { ascending: false })
          .limit(10),
      ]);
      if (listErr) throw listErr;
      setCandidates((listData as CleanableTestOrder[]) || []);
      setAuditRows(auditData || []);
      setApprovals((appData as any[]) || []);
      setSelectedIds(new Set());
    } catch (err: any) {
      toast({
        title: "Unable to load test-order candidates",
        description: err?.message || "Ensure the latest migration has been applied.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [open, canRead, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const toggleTagTest = async (row: CleanableTestOrder) => {
    if (!canEdit) return;
    const { error } = await (supabase.rpc as any)("tag_test_order", {
      p_order_id: row.id,
      p_is_test: !row.is_test_order,
      p_note: !row.is_test_order ? "Tagged via Test-Order Cleanup review" : null,
    });
    if (error) {
      toast({ title: "Could not update test tag", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: !row.is_test_order ? "Marked as Confirmed Test Order" : "Removed Test Order Tag" });
    onCleaned();
    void loadData();
  };

  const eligibleRows = candidates.filter((c) => c.eligible_for_cleanup);
  const selectedOrders = eligibleRows.filter((c) => selectedIds.has(c.id));

  const approvedRequest = approvals.find(
    (a) =>
      a.status === "approved" &&
      a.requested_by === user?.id &&
      a.reviewed_by &&
      a.reviewed_by !== a.requested_by
  );

  const requestApproval = async () => {
    if (selectedOrders.length === 0 || !cleanupReason.trim()) {
      toast({ title: "Select orders & enter reason first", variant: "destructive" });
      return;
    }
    const { error } = await (supabase.rpc as any)("submit_marketing_approval", {
      p_request_type: "test_order_cleanup",
      p_entity_type: "test_orders",
      p_entity_id: `batch_${selectedOrders.length}`,
      p_entity_label: `${selectedOrders.length} pending test order(s)`,
      p_payload: { order_ids: selectedOrders.map((o) => o.id), reason: cleanupReason.trim() },
      p_reason: cleanupReason.trim(),
    });
    if (error) {
      toast({ title: "Request failed", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Cleanup Request Sent for Master Admin Approval" });
    setConfirmOpen(false);
    void loadData();
  };

  const executeCleanup = async () => {
    if (selectedOrders.length === 0) return;
    const expectedCount = selectedOrders.length;
    if (Number(confirmCountText.trim()) !== expectedCount) {
      toast({
        title: "Count mismatch",
        description: `Enter ${expectedCount} to confirm removing ${expectedCount} test order(s).`,
        variant: "destructive",
      });
      return;
    }
    if (!cleanupReason.trim()) {
      toast({ title: "Cleanup reason required", variant: "destructive" });
      return;
    }

    setExecuting(true);
    try {
      const { data, error } = await (supabase.rpc as any)("cleanup_pending_test_orders_atomic", {
        p_order_ids: selectedOrders.map((o) => o.id),
        p_confirm_count: expectedCount,
        p_reason: cleanupReason.trim(),
        p_approval_request_id: isMaster ? null : approvedRequest?.id || null,
      });
      if (error) throw error;

      toast({
        title: `Cleaned Up ${data?.deleted_count ?? expectedCount} Test Order(s)`,
        description: "Recorded permanently in Test-Order Cleanup Audit & Activity Log. Zero emails or refunds sent.",
      });
      setConfirmOpen(false);
      setConfirmCountText("");
      setCleanupReason("");
      onCleaned();
      await loadData();
    } catch (err: any) {
      toast({ title: "Cleanup blocked", description: err?.message, variant: "destructive" });
    } finally {
      setExecuting(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-heading flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-primary" /> Pending Test-Order Cleanup (Master Admin)
            </DialogTitle>
            <DialogDescription>
              Only orders explicitly marked as Test Orders, still <strong>pending</strong>, with zero captured payment, zero shipment/AWB, zero refunds, and zero dispatched notifications can be cleaned up.
            </DialogDescription>
          </DialogHeader>

          {!canRead ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              Pending Test-Order Cleanup is disabled in Feature Controls or restricted to Master Admin.
            </div>
          ) : (
            <div className="space-y-6">
              <div className="p-3 rounded-lg border bg-amber-50 border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  Pending checkouts are <strong>never</strong> assumed to be test orders automatically. Review and mark each genuine test order first. Customer cancellations and Razorpay refunds remain untouched.
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Badge className="bg-green-100 text-green-800 border-0">
                    {eligibleRows.length} Eligible for Removal
                  </Badge>
                  <Badge variant="outline">
                    {selectedOrders.length} Selected
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={loadData} disabled={loading}>
                    <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} /> Refresh
                  </Button>
                  {selectedOrders.length > 0 && (isMaster || canDelete) && (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => {
                        setConfirmCountText("");
                        setConfirmOpen(true);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 mr-1.5" /> Review &amp; Clean Selected ({selectedOrders.length})
                    </Button>
                  )}
                </div>
              </div>

              <div className="border rounded-lg overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10"></TableHead>
                      <TableHead>Order</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead>Total</TableHead>
                      <TableHead>Test Tag</TableHead>
                      <TableHead>Eligibility / Safety Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-8 text-xs text-muted-foreground">
                          Inspecting pending &amp; test orders...
                        </TableCell>
                      </TableRow>
                    ) : candidates.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-8 text-xs text-muted-foreground">
                          No pending or test orders found.
                        </TableCell>
                      </TableRow>
                    ) : (
                      candidates.map((row) => (
                        <TableRow key={row.id}>
                          <TableCell>
                            <Checkbox
                              disabled={!row.eligible_for_cleanup}
                              checked={selectedIds.has(row.id)}
                              onCheckedChange={(v) => {
                                const next = new Set(selectedIds);
                                if (v) next.add(row.id);
                                else next.delete(row.id);
                                setSelectedIds(next);
                              }}
                            />
                          </TableCell>
                          <TableCell className="text-xs font-mono">
                            <div>#{row.short_id}</div>
                            <div className="text-[11px] text-muted-foreground font-sans">
                              {formatKolkataDate(row.created_at, true)}
                            </div>
                          </TableCell>
                          <TableCell className="text-xs">{row.customer_label}</TableCell>
                          <TableCell className="text-xs font-semibold">₹{Number(row.total).toFixed(2)}</TableCell>
                          <TableCell>
                            {canEdit ? (
                              <Button
                                size="sm"
                                variant={row.is_test_order ? "default" : "outline"}
                                className="h-7 text-[11px]"
                                disabled={!row.is_test_order && row.status !== "pending"}
                                onClick={() => toggleTagTest(row)}
                              >
                                {row.is_test_order ? "Confirmed Test" : "Mark Test"}
                              </Button>
                            ) : (
                              <Badge variant={row.is_test_order ? "default" : "secondary"} className="text-[10px]">
                                {row.is_test_order ? "Confirmed Test" : "Untagged"}
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            {row.eligible_for_cleanup ? (
                              <span className="text-green-700 inline-flex items-center gap-1 font-medium">
                                <CheckCircle2 className="h-3.5 w-3.5" /> Safe to remove (Unpaid, unshipped)
                              </span>
                            ) : (
                              <span className="text-muted-foreground">{row.block_reason || "Blocked"}</span>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>

              {/* Immutable Audit History */}
              <div className="space-y-2">
                <h4 className="text-sm font-heading font-semibold">Cleanup Audit History (Preserved After Removal)</h4>
                <div className="border rounded-lg overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Order #</TableHead>
                        <TableHead>Cleaned At</TableHead>
                        <TableHead>Actor</TableHead>
                        <TableHead>Reason</TableHead>
                        <TableHead className="text-right">Value</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {auditRows.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center py-4 text-xs text-muted-foreground">
                            No test-order cleanups recorded yet.
                          </TableCell>
                        </TableRow>
                      ) : (
                        auditRows.map((a) => (
                          <TableRow key={a.id}>
                            <TableCell className="font-mono text-xs">#{a.order_short_id}</TableCell>
                            <TableCell className="text-xs">{formatKolkataDate(a.cleaned_at, true)}</TableCell>
                            <TableCell className="text-xs">{a.cleaned_by_email || a.cleaned_by?.slice(0, 8)}</TableCell>
                            <TableCell className="text-xs">{a.cleanup_reason}</TableCell>
                            <TableCell className="text-right text-xs">₹{Number(a.order_total).toFixed(2)}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Preview & Exact Count Confirmation Dialog */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-destructive font-heading">
              Confirm Cleanup of {selectedOrders.length} Pending Test Order(s)
            </DialogTitle>
            <DialogDescription>
              This is a permanent test-data cleanup, NOT a normal customer-order cancellation. Zero emails, stock releases, or payment refunds will be emitted. An immutable audit row is saved for each deleted test order.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 text-xs">
            <div className="max-h-36 overflow-y-auto rounded border p-2.5 bg-muted/40 space-y-1">
              {selectedOrders.map((o) => (
                <div key={o.id} className="flex justify-between">
                  <span className="font-mono">#{o.short_id} · {o.customer_label}</span>
                  <span className="font-semibold">₹{Number(o.total).toFixed(2)}</span>
                </div>
              ))}
            </div>

            <div>
              <Label>Reason for Cleanup *</Label>
              <Textarea
                rows={2}
                value={cleanupReason}
                onChange={(e) => setCleanupReason(e.target.value)}
                placeholder="e.g. Pre-launch QA checkout verification test orders"
              />
            </div>

            <div>
              <Label>
                Type the number <strong>{selectedOrders.length}</strong> to confirm removal *
              </Label>
              <Input
                value={confirmCountText}
                onChange={(e) => setConfirmCountText(e.target.value)}
                placeholder={`Enter ${selectedOrders.length}`}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={executing}>Cancel</Button>
            {!isMaster && !approvedRequest ? (
              <Button onClick={requestApproval} disabled={executing}>
                <Clock className="h-3.5 w-3.5 mr-1.5" /> Request Master Admin Approval
              </Button>
            ) : (
              <Button variant="destructive" onClick={executeCleanup} disabled={executing}>
                {executing ? "Cleaning Up..." : `Remove ${selectedOrders.length} Test Order(s)`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
