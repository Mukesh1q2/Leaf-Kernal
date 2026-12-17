import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Shield, CheckCircle2, XCircle, UserCheck, Ban, Lock } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import {
  MARKETING_CAPABILITY_LABELS,
  type MarketingApprovalRequest,
  type MarketingCapabilityKey,
  type MarketingDelegation,
} from "@/lib/marketingAccess";
import { formatKolkataDate } from "@/lib/adminReports";

export function MarketingAccessTab({
  isMaster,
  onAccessChanged,
}: {
  isMaster: boolean;
  onAccessChanged: () => Promise<void>;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [staffUsers, setStaffUsers] = useState<Array<{ user_id: string; role: string; is_master: boolean; name?: string }>>([]);
  const [delegations, setDelegations] = useState<MarketingDelegation[]>([]);
  const [approvals, setApprovals] = useState<MarketingApprovalRequest[]>([]);

  // Grant delegation form (Master Admin only)
  const [targetUserId, setTargetUserId] = useState("");
  const [capability, setCapability] = useState<MarketingCapabilityKey>("marketing_utm_builder");
  const [perms, setPerms] = useState({
    read: true,
    draft: true,
    edit: true,
    submit: true,
    publish: false,
    del: false,
  });
  const [expiresDays, setExpiresDays] = useState("30");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    const [{ data: roleRows }, { data: delRows }, { data: appRows }, { data: profiles }] = await Promise.all([
      supabase.from("user_roles").select("user_id, role, is_master").in("role", ["admin", "editor", "content_manager"]),
      supabase.from("marketing_delegations" as any).select("*").order("created_at", { ascending: false }),
      supabase.from("marketing_approval_requests" as any).select("*").order("created_at", { ascending: false }).limit(50),
      supabase.from("profiles").select("user_id, full_name"),
    ]);

    const nameMap = new Map((profiles || []).map((p: any) => [p.user_id, p.full_name]));
    const staff = (roleRows || [])
      .filter((r: any) => !r.is_master)
      .map((r: any) => ({
        user_id: r.user_id,
        role: r.role,
        is_master: Boolean(r.is_master),
        name: nameMap.get(r.user_id) || `${r.role} (${r.user_id.slice(0, 8)})`,
      }));

    setStaffUsers(staff);
    if (staff.length > 0 && !targetUserId) {
      setTargetUserId(staff[0].user_id);
    }
    setDelegations((delRows as any[]) || []);
    setApprovals((appRows as any[]) || []);
    setLoading(false);
  }, [targetUserId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const grantDelegation = async () => {
    if (!isMaster) return;
    if (!targetUserId) {
      toast({ title: "Select a staff user first", variant: "destructive" });
      return;
    }

    setSubmitting(true);
    try {
      const expiresAt =
        Number(expiresDays) > 0
          ? new Date(Date.now() + Number(expiresDays) * 86400_000).toISOString()
          : null;

      const { error } = await (supabase.rpc as any)("grant_marketing_delegation", {
        p_user_id: targetUserId,
        p_capability_key: capability,
        p_can_read: perms.read,
        p_can_draft: perms.draft,
        p_can_edit: perms.edit,
        p_can_submit_for_review: perms.submit,
        p_can_publish: perms.publish,
        p_can_delete: perms.del,
        p_expires_at: expiresAt,
        p_reason: reason.trim() || null,
      });
      if (error) throw error;

      toast({ title: "Delegation Granted", description: "Scoped access recorded in audit log." });
      setReason("");
      await onAccessChanged();
      await loadAll();
    } catch (err: any) {
      toast({ title: "Could not grant delegation", description: err?.message, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const revokeDelegation = async (id: string) => {
    if (!isMaster) return;
    const { error } = await (supabase.rpc as any)("revoke_marketing_delegation", {
      p_delegation_id: id,
      p_reason: "Revoked from Marketing Access panel",
    });
    if (error) {
      toast({ title: "Revoke failed", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Delegation Revoked" });
    await onAccessChanged();
    void loadAll();
  };

  const reviewApproval = async (req: MarketingApprovalRequest, decision: "approved" | "rejected") => {
    if (req.requested_by === user?.id) {
      toast({
        title: "Self-Approval Blocked",
        description: "Requesters cannot approve or reject their own requests.",
        variant: "destructive",
      });
      return;
    }

    const { error } = await (supabase.rpc as any)("review_marketing_approval", {
      p_request_id: req.id,
      p_decision: decision === "approved" ? "approve" : "reject",
      p_note: decision === "approved" ? "Approved by reviewer" : "Rejected during review",
    });
    if (error) {
      toast({ title: "Review action failed", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: decision === "approved" ? "Request Approved" : "Request Rejected" });
    void loadAll();
  };

  return (
    <div className="space-y-6">
      {isMaster && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg font-heading flex items-center gap-2">
              <UserCheck className="h-5 w-5 text-primary" /> Delegate Least-Privilege Marketing Access
            </CardTitle>
            <CardDescription>
              Grant narrowly scoped, revocable, optionally expiring access to Admin, Editor, or Content Manager accounts. Sensitive publishing, product deletion, and test-order cleanup still require higher-privileged approval.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label>Staff Account (Admin / Editor)</Label>
                <Select value={targetUserId} onValueChange={setTargetUserId}>
                  <SelectTrigger><SelectValue placeholder="Choose non-master staff..." /></SelectTrigger>
                  <SelectContent>
                    {staffUsers.length === 0 ? (
                      <SelectItem value="none" disabled>No non-master Admin/Editor accounts found</SelectItem>
                    ) : (
                      staffUsers.map((s) => (
                        <SelectItem key={s.user_id} value={s.user_id}>
                          {s.name} ({s.role})
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Capability Area</Label>
                <Select value={capability} onValueChange={(v: MarketingCapabilityKey) => setCapability(v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(MARKETING_CAPABILITY_LABELS).map(([k, label]) => (
                      <SelectItem key={k} value={k}>{label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Expiration Window</Label>
                <Select value={expiresDays} onValueChange={setExpiresDays}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="7">7 Days</SelectItem>
                    <SelectItem value="30">30 Days</SelectItem>
                    <SelectItem value="90">90 Days</SelectItem>
                    <SelectItem value="0">No Expiry (Manual Revoke)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-xs p-3 rounded-lg bg-muted/40 border">
              <label className="flex items-center gap-2"><Checkbox checked={perms.read} onCheckedChange={(v) => setPerms((p) => ({ ...p, read: Boolean(v) }))} /> Read</label>
              <label className="flex items-center gap-2"><Checkbox checked={perms.draft} onCheckedChange={(v) => setPerms((p) => ({ ...p, draft: Boolean(v) }))} /> Draft</label>
              <label className="flex items-center gap-2"><Checkbox checked={perms.edit} onCheckedChange={(v) => setPerms((p) => ({ ...p, edit: Boolean(v) }))} /> Edit</label>
              <label className="flex items-center gap-2"><Checkbox checked={perms.submit} onCheckedChange={(v) => setPerms((p) => ({ ...p, submit: Boolean(v) }))} /> Submit for Review</label>
              <label className="flex items-center gap-2"><Checkbox checked={perms.publish} onCheckedChange={(v) => setPerms((p) => ({ ...p, publish: Boolean(v) }))} /> Execute Approved Publish</label>
              <label className="flex items-center gap-2"><Checkbox checked={perms.del} onCheckedChange={(v) => setPerms((p) => ({ ...p, del: Boolean(v) }))} /> Execute Approved Delete/Cleanup</label>
            </div>

            <div className="grid gap-3 sm:grid-cols-3 items-end">
              <div className="sm:col-span-2">
                <Label>Delegation Reason (Audit Log)</Label>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Q1 Instagram creative & UTM preparation" />
              </div>
              <Button onClick={grantDelegation} disabled={submitting || !targetUserId}>
                {submitting ? "Granting..." : "Grant / Update Delegation"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Active & Past Delegations */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base font-heading flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" /> Delegated Access Ledger ({delegations.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Staff User</TableHead>
                <TableHead>Capability</TableHead>
                <TableHead>Scopes</TableHead>
                <TableHead>Expires</TableHead>
                <TableHead>Status</TableHead>
                {isMaster && <TableHead className="text-right">Action</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={6} className="text-center py-6 text-xs text-muted-foreground">Loading...</TableCell></TableRow>
              ) : delegations.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center py-6 text-xs text-muted-foreground">No delegated staff permissions configured. Marketing Center remains Master-Admin-only.</TableCell></TableRow>
              ) : (
                delegations.map((d) => {
                  const staffName = staffUsers.find((s) => s.user_id === d.user_id)?.name || d.user_id.slice(0, 8);
                  const scopes = [
                    d.can_read && "read",
                    d.can_draft && "draft",
                    d.can_edit && "edit",
                    d.can_submit_for_review && "submit",
                    d.can_publish && "publish",
                    d.can_delete && "delete",
                  ].filter(Boolean);
                  return (
                    <TableRow key={d.id}>
                      <TableCell className="text-xs font-medium">{staffName}</TableCell>
                      <TableCell className="text-xs">{MARKETING_CAPABILITY_LABELS[d.capability_key] || d.capability_key}</TableCell>
                      <TableCell className="text-xs">{scopes.join(", ")}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {d.expires_at ? formatKolkataDate(d.expires_at, false) : "Manual"}
                      </TableCell>
                      <TableCell>
                        <Badge variant={d.is_active ? "default" : "secondary"} className="text-[10px]">
                          {d.is_active ? "Active" : "Revoked"}
                        </Badge>
                      </TableCell>
                      {isMaster && (
                        <TableCell className="text-right">
                          {d.is_active && (
                            <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" onClick={() => revokeDelegation(d.id)}>
                              <Ban className="h-3.5 w-3.5 mr-1" /> Revoke
                            </Button>
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Non-Self Approval Queue */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base font-heading">Approval Queue (Non-Self Higher-Privileged Review)</CardTitle>
          <CardDescription className="text-xs">
            Requesters can never approve or reject their own sensitive requests (`reviewed_by &lt;&gt; requested_by` enforced in PostgreSQL).
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead>Target</TableHead>
                <TableHead>Requested By</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Decision</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {approvals.length === 0 ? (
                <TableRow><TableCell colSpan={5} className="text-center py-6 text-xs text-muted-foreground">No pending or past approval requests.</TableCell></TableRow>
              ) : (
                approvals.map((req) => {
                  const isOwn = req.requested_by === user?.id;
                  return (
                    <TableRow key={req.id}>
                      <TableCell className="text-xs font-mono">{req.request_type}</TableCell>
                      <TableCell className="text-xs font-medium">{req.entity_label}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{req.requested_by_email || req.requested_by.slice(0, 8)}</TableCell>
                      <TableCell>
                        <Badge variant={req.status === "approved" || req.status === "executed" ? "default" : req.status === "rejected" ? "destructive" : "secondary"} className="text-[10px]">
                          {req.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {req.status === "pending" && isOwn ? (
                          <span className="text-[11px] text-muted-foreground inline-flex items-center gap-1">
                            <Lock className="h-3 w-3" /> Self-approval blocked
                          </span>
                        ) : req.status === "pending" && isMaster ? (
                          <div className="flex justify-end gap-1">
                            <Button size="sm" variant="outline" className="h-7 text-xs text-green-700" onClick={() => reviewApproval(req, "approved")}>
                              <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Approve
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive" onClick={() => reviewApproval(req, "rejected")}>
                              <XCircle className="h-3.5 w-3.5 mr-1" /> Reject
                            </Button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">
                            {req.reviewed_by_email || "—"}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
