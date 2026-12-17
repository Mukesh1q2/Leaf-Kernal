import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, CheckCircle2, Send, ShieldCheck, Sparkles, Clock } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import {
  containsDisallowedHealthClaim,
  canPerformMarketingAction,
  type MarketingApprovalRequest,
  type MarketingCapabilityKey,
  type MyMarketingAccess,
} from "@/lib/marketingAccess";
import { logAdminActivity } from "@/lib/adminActivityLog";
import { useAuth } from "@/contexts/AuthContext";

const STATUS_BADGES: Record<string, { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "bg-muted text-muted-foreground" },
  awaiting_approval: { label: "Awaiting Approval", cls: "bg-amber-100 text-amber-800" },
  submitted: { label: "Submitted", cls: "bg-blue-100 text-blue-800" },
  under_review: { label: "Under Review", cls: "bg-indigo-100 text-indigo-800" },
  eligible: { label: "Eligible / Live", cls: "bg-green-100 text-green-800" },
  rejected: { label: "Rejected", cls: "bg-red-100 text-red-800" },
  paused: { label: "Paused", cls: "bg-slate-100 text-slate-800" },
  ended: { label: "Ended", cls: "bg-slate-100 text-slate-600" },
};

export function MarketingCampaignsTab({
  access,
  flags,
}: {
  access: MyMarketingAccess | null;
  flags: Record<string, { is_enabled?: boolean }>;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [approvals, setApprovals] = useState<MarketingApprovalRequest[]>([]);
  const [products, setProducts] = useState<Array<{ id: string; name: string; slug: string; price: number; stock_quantity: number; is_active: boolean }>>([]);
  const [bundles, setBundles] = useState<Array<{ id: string; name: string; slug: string; bundle_price: number; is_active: boolean }>>([]);
  const [banners, setBanners] = useState<Array<{ id: string; title: string; is_active: boolean }>>([]);
  const [creatives, setCreatives] = useState<Array<{ id: string; title: string; headline: string; placement: string }>>([]);
  const [coupons, setCoupons] = useState<Array<{ id: string; code: string; is_active: boolean }>>([]);

  // Guided wizard fields
  const [name, setName] = useState("");
  const [channel, setChannel] = useState<"meta_ads" | "google_ads" | "instagram_organic" | "facebook_organic">("meta_ads");
  const [goal, setGoal] = useState("Conversions (Purchases)");
  const [targetType, setTargetType] = useState<"product" | "bundle" | "collection" | "banner">("product");
  const [targetId, setTargetId] = useState("");
  const [creativeId, setCreativeId] = useState("none");
  const [couponCode, setCouponCode] = useState("none");
  const [dailyBudget, setDailyBudget] = useState("500");
  const [notes, setNotes] = useState("");
  const [checkNoHealthClaims, setCheckNoHealthClaims] = useState(false);
  const [checkVerifiedStock, setCheckVerifiedStock] = useState(false);
  const [checkNoQuizTargeting, setCheckNoQuizTargeting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    const [
      { data: campData },
      { data: appData },
      { data: prodData },
      { data: bndData },
      { data: banData },
      { data: crData },
      { data: cpnData },
    ] = await Promise.all([
      supabase.from("marketing_campaigns" as any).select("*").order("created_at", { ascending: false }),
      supabase.from("marketing_approval_requests" as any).select("*").order("created_at", { ascending: false }).limit(50),
      supabase.from("products").select("id, name, slug, price, stock_quantity, is_active").order("name"),
      supabase.from("product_bundles" as any).select("id, name, slug, bundle_price, is_active").order("name"),
      supabase.from("banners").select("id, title, is_active").order("title"),
      supabase.from("marketing_creatives" as any).select("id, title, headline, placement").order("created_at", { ascending: false }),
      supabase.from("coupons").select("id, code, is_active").eq("is_active", true).order("code"),
    ]);

    setCampaigns(campData || []);
    setApprovals((appData as any[]) || []);
    setProducts((prodData as any[]) || []);
    setBundles((bndData as any[]) || []);
    setBanners((banData as any[]) || []);
    setCreatives((crData as any[]) || []);
    setCoupons((cpnData as any[]) || []);
    if (prodData && prodData.length > 0 && !targetId) {
      const firstInStock = (prodData as any[]).find((p) => p.is_active && Number(p.stock_quantity || 0) > 0);
      if (firstInStock) setTargetId(firstInStock.id);
    }
    setLoading(false);
  }, [targetId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const channelCap = (ch: string): MarketingCapabilityKey =>
    ch === "google_ads"
      ? "marketing_google_ads"
      : ch === "instagram_organic" || ch === "facebook_organic"
      ? "marketing_social_organic"
      : "marketing_meta_ads";

  const canDraftCurrent = canPerformMarketingAction({
    access,
    capability: channelCap(channel),
    action: "draft",
    flags,
  });

  // Check live stock/active warnings for the currently selected target
  const selectedTargetWarning = (() => {
    if (targetType === "product" && targetId) {
      const p = products.find((x) => x.id === targetId);
      if (!p) return "Select an active, in-stock product.";
      if (!p.is_active) return `Product "${p.name}" is inactive/draft and cannot be promoted.`;
      if (Number(p.stock_quantity || 0) <= 0) return `Product "${p.name}" is out of stock (0 units).`;
      const recentUse = campaigns.filter((c) => c.product_id === p.id && ["submitted", "under_review", "eligible"].includes(c.status)).length;
      if (recentUse > 0) {
        return `Note: "${p.name}" is already in ${recentUse} active/submitted campaign(s). Consider featuring another product too.`;
      }
    }
    if (targetType === "bundle" && targetId) {
      const b = bundles.find((x) => x.id === targetId);
      if (!b) return "Select an active bundle.";
      if (!b.is_active) return `Bundle "${b.name}" is inactive and cannot be promoted.`;
    }
    return null;
  })();

  const isTargetBlocked =
    (targetType === "product" &&
      (!targetId ||
        (() => {
          const p = products.find((x) => x.id === targetId);
          return !p || !p.is_active || Number(p.stock_quantity || 0) <= 0;
        })())) ||
    (targetType === "bundle" &&
      (!targetId ||
        (() => {
          const b = bundles.find((x) => x.id === targetId);
          return !b || !b.is_active;
        })()));

  const saveDraft = async () => {
    if (!canDraftCurrent) {
      toast({ title: "Permission Denied", description: "Channel disabled or draft permission missing.", variant: "destructive" });
      return;
    }
    if (!name.trim()) {
      toast({ title: "Campaign name required", variant: "destructive" });
      return;
    }
    if (containsDisallowedHealthClaim(`${name} ${goal} ${notes}`)) {
      toast({ title: "Compliance Block", description: "Remove unsupported disease/cure claims.", variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      const destUrl =
        targetType === "product" && targetId
          ? `/product/${products.find((x) => x.id === targetId)?.slug || ""}`
          : targetType === "bundle"
          ? "/bundles"
          : "/shop";

      const checklistReady = checkNoHealthClaims && checkVerifiedStock && checkNoQuizTargeting && !isTargetBlocked;
      const couponObj = coupons.find((c) => c.code === couponCode);
      const payload = {
        name: name.trim(),
        channel,
        goal,
        product_id: targetType === "product" && targetId ? targetId : null,
        bundle_id: targetType === "bundle" && targetId ? targetId : null,
        banner_id: targetType === "banner" && targetId ? targetId : null,
        coupon_id: couponCode !== "none" ? couponObj?.id || null : null,
        creative_id: creativeId !== "none" ? creativeId : null,
        landing_path: destUrl,
        daily_budget_inr: channel.includes("ads") ? Number(dailyBudget || 0) : 0,
        status: "draft",
        checklist_snapshot: {
          completed: checklistReady,
          no_health_claims: checkNoHealthClaims,
          verified_stock: checkVerifiedStock,
          no_quiz_targeting: checkNoQuizTargeting,
          notes: notes.trim() || null,
        },
        created_by: user?.id,
      };
      const { error } = await supabase.from("marketing_campaigns" as any).insert(payload);
      if (error) throw error;

      await logAdminActivity({
        action: "create",
        entityType: "marketing_campaign",
        entityId: payload.name,
        summary: `Created campaign draft "${payload.name}" (${channel})`,
      });
      toast({ title: "Campaign Draft Saved", description: "Submit for approval or review checklist below." });
      setName("");
      setNotes("");
      await loadData();
    } catch (err: any) {
      toast({ title: "Could not save draft", description: err?.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const requestReviewApproval = async (camp: any) => {
    try {
      const reqType = camp.channel.includes("organic") ? "social_publish" : "campaign_publish";
      const { error } = await (supabase.rpc as any)("submit_marketing_approval", {
        p_request_type: reqType,
        p_entity_type: "marketing_campaign",
        p_entity_id: camp.id,
        p_entity_label: camp.name,
        p_payload: { channel: camp.channel, daily_budget_inr: camp.daily_budget_inr },
        p_reason: "Campaign draft ready for higher-privileged review",
      });
      if (error) throw error;

      await supabase
        .from("marketing_campaigns" as any)
        .update({ status: "awaiting_approval" })
        .eq("id", camp.id);

      toast({ title: "Submitted for Approval", description: "A higher-privileged reviewer can now approve this campaign." });
      await loadData();
    } catch (err: any) {
      toast({ title: "Request failed", description: err?.message, variant: "destructive" });
    }
  };

  const submitToPlatform = async (camp: any, approvalId?: string | null) => {
    try {
      const { data, error } = await supabase.functions.invoke("marketing-ops", {
        body: {
          action: "submit_campaign",
          campaign_id: camp.id,
          approval_request_id: approvalId || null,
        },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast({
        title: data?.blocked ? "Blocked: Platform Setup Needed" : "Submitted for Platform Review",
        description: data?.message,
        variant: data?.blocked ? "destructive" : "default",
      });
      await loadData();
    } catch (err: any) {
      toast({ title: "Submission blocked", description: err?.message, variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-heading flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" /> Guided Campaign Wizard
          </CardTitle>
          <CardDescription>
            Short workflow: Goal → Product or Bundle → Creative → Destination &amp; Offer → Readiness Checklist → Save &amp; Submit for Approval.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <Label>1. Campaign Name *</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Q1 Ashwagandha Awareness" />
            </div>

            <div>
              <Label>2. Channel</Label>
              <Select value={channel} onValueChange={(v: any) => setChannel(v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="meta_ads">Meta Paid Ads (FB / IG)</SelectItem>
                  <SelectItem value="google_ads">Google Ads</SelectItem>
                  <SelectItem value="instagram_organic">Instagram Organic Post</SelectItem>
                  <SelectItem value="facebook_organic">Facebook Page Organic Post</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>3. Campaign Goal</Label>
              <Select value={goal} onValueChange={setGoal}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Conversions (Purchases)">Conversions (Purchases)</SelectItem>
                  <SelectItem value="Product Discovery Traffic">Product Discovery Traffic</SelectItem>
                  <SelectItem value="Bundle Awareness">Bundle Awareness</SelectItem>
                  <SelectItem value="Organic Community Education">Organic Community Education</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>4. Promote Type</Label>
              <Select value={targetType} onValueChange={(v: any) => { setTargetType(v); setTargetId(""); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="product">Single Product</SelectItem>
                  <SelectItem value="bundle">Combo / Value Pack Bundle</SelectItem>
                  <SelectItem value="banner">Active Homepage Banner</SelectItem>
                  <SelectItem value="collection">All Active Catalog (/shop)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {targetType === "product" && (
              <div>
                <Label>Select Product</Label>
                <Select value={targetId} onValueChange={setTargetId}>
                  <SelectTrigger><SelectValue placeholder="Choose active product..." /></SelectTrigger>
                  <SelectContent>
                    {products.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name} — ₹{p.price} {!p.is_active ? "(Draft)" : Number(p.stock_quantity || 0) <= 0 ? "(Out of stock)" : `(${p.stock_quantity} left)`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {targetType === "bundle" && (
              <div>
                <Label>Select Bundle</Label>
                <Select value={targetId} onValueChange={setTargetId}>
                  <SelectTrigger><SelectValue placeholder="Choose active bundle..." /></SelectTrigger>
                  <SelectContent>
                    {bundles.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.name} — ₹{b.bundle_price} {!b.is_active ? "(Inactive)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {targetType === "banner" && (
              <div>
                <Label>Select Banner</Label>
                <Select value={targetId} onValueChange={setTargetId}>
                  <SelectTrigger><SelectValue placeholder="Choose banner..." /></SelectTrigger>
                  <SelectContent>
                    {banners.map((b) => (
                      <SelectItem key={b.id} value={b.id}>{b.title} {!b.is_active ? "(Inactive)" : ""}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div>
              <Label>5. Approved Creative</Label>
              <Select value={creativeId} onValueChange={setCreativeId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Select later</SelectItem>
                  {creatives.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.title} ({c.placement})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>Offer / Coupon Code (Optional)</Label>
              <Select value={couponCode} onValueChange={setCouponCode}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No coupon</SelectItem>
                  {coupons.map((c) => (
                    <SelectItem key={c.id} value={c.code}>{c.code}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {channel.includes("ads") && (
              <div>
                <Label>Daily Budget Cap (₹ INR)</Label>
                <Input type="number" min={100} value={dailyBudget} onChange={(e) => setDailyBudget(e.target.value)} />
              </div>
            )}
          </div>

          {selectedTargetWarning && (
            <div className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
              isTargetBlocked ? "bg-destructive/10 border-destructive/30 text-destructive" : "bg-amber-50 border-amber-300 text-amber-900"
            }`}>
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{selectedTargetWarning}</span>
            </div>
          )}

          <div>
            <Label>Landing &amp; Review Notes</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Brief summary for reviewer..." />
          </div>

          <div className="p-3.5 rounded-lg border bg-muted/40 space-y-2.5 text-xs">
            <p className="font-semibold text-foreground flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-primary" /> Pre-Submission Readiness &amp; Compliance Checklist
            </p>
            <label className="flex items-center gap-2 cursor-pointer">
              <Checkbox checked={checkNoHealthClaims} onCheckedChange={(v) => setCheckNoHealthClaims(Boolean(v))} />
              <span>Copy contains zero unverified disease-cure or medical claims.</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <Checkbox checked={checkVerifiedStock} onCheckedChange={(v) => setCheckVerifiedStock(Boolean(v))} />
              <span>Linked product/bundle price, shipping dimensions, and stock match the storefront.</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <Checkbox checked={checkNoQuizTargeting} onCheckedChange={(v) => setCheckNoQuizTargeting(Boolean(v))} />
              <span>Campaign avoids inferred health interests or wellness quiz targeting audiences.</span>
            </label>
          </div>

          <Button onClick={saveDraft} disabled={saving || !canDraftCurrent || isTargetBlocked}>
            {saving ? "Saving Draft..." : "Save Campaign Draft"}
          </Button>
        </CardContent>
      </Card>

      {/* Campaign Queue */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base font-heading">Campaign Drafts &amp; Platform Status ({campaigns.length})</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <p className="text-xs text-muted-foreground py-6 text-center">Loading campaigns...</p>
          ) : campaigns.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">No campaign drafts created yet.</p>
          ) : (
            campaigns.map((camp) => {
              const badge = STATUS_BADGES[camp.status] || STATUS_BADGES.draft;
              const approvedReq = approvals.find(
                (a) => a.entity_id === camp.id && a.status === "approved" && a.reviewed_by !== a.requested_by
              );
              const pendingReq = approvals.find((a) => a.entity_id === camp.id && a.status === "pending");
              const cap = channelCap(camp.channel);
              const canSubmit = canPerformMarketingAction({ access, capability: cap, action: "submit_for_review", flags });
              const canPublish = canPerformMarketingAction({ access, capability: cap, action: "publish", flags });

              return (
                <div key={camp.id} className="rounded-xl border p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-sm">{camp.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {camp.channel} · {camp.goal} · Dest: <code className="font-mono">{camp.landing_path || "/"}</code>
                        {camp.daily_budget_inr ? ` · ₹${camp.daily_budget_inr}/day` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge className={`text-[11px] border-0 ${badge.cls}`}>{badge.label}</Badge>
                      {camp.checklist_snapshot?.completed && (
                        <Badge variant="outline" className="text-[11px] text-green-700 border-green-300">
                          <CheckCircle2 className="h-3 w-3 mr-1" /> Checklist OK
                        </Badge>
                      )}
                    </div>
                  </div>

                  {camp.platform_error && (
                    <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
                      {camp.platform_error}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {!access?.is_master && !approvedReq && !pendingReq && canSubmit && (
                      <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => requestReviewApproval(camp)}>
                        <Clock className="h-3.5 w-3.5 mr-1.5" /> Submit for Master Approval
                      </Button>
                    )}

                    {pendingReq && (
                      <Badge variant="secondary" className="text-xs">Awaiting Higher-Privileged Reviewer</Badge>
                    )}

                    {(access?.is_master || (canPublish && approvedReq)) && camp.status !== "under_review" && camp.status !== "eligible" && (
                      <Button
                        size="sm"
                        className="h-8 text-xs"
                        onClick={() => submitToPlatform(camp, approvedReq?.id)}
                      >
                        <Send className="h-3.5 w-3.5 mr-1.5" /> Submit to Platform Queue
                      </Button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
