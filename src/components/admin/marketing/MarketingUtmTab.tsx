import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Copy, Link2, Plus, Trash2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { buildTrackedUtmUrl, normalizeUtmToken } from "@/lib/marketingAccess";
import { logAdminActivity } from "@/lib/adminActivityLog";
import { useAuth } from "@/contexts/AuthContext";

const PRESETS = [
  { label: "Meta Paid Ads (FB / IG)", source: "meta", medium: "paid_social" },
  { label: "Instagram Organic / Bio", source: "instagram", medium: "social" },
  { label: "Google Ads Search / Shopping", source: "google", medium: "cpc" },
  { label: "Creators & Influencers", source: "creator", medium: "affiliate" },
  { label: "Email Newsletter", source: "newsletter", medium: "email" },
  { label: "WhatsApp Broadcast", source: "whatsapp", medium: "messaging" },
];

export function MarketingUtmTab({ canRead, canEdit }: { canRead: boolean; canEdit: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [products, setProducts] = useState<Array<{ id: string; name: string; slug: string }>>([]);
  const [bundles, setBundles] = useState<Array<{ id: string; name: string; slug: string }>>([]);
  const [links, setLinks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [label, setLabel] = useState("");
  const [targetKind, setTargetKind] = useState<"home" | "shop" | "bundles" | "product" | "bundle">("product");
  const [selectedSlug, setSelectedSlug] = useState("");
  const [source, setSource] = useState("instagram");
  const [medium, setMedium] = useState("social");
  const [campaign, setCampaign] = useState("monsoon_wellness");
  const [content, setContent] = useState("");

  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [{ data: prods }, { data: bnds }, { data: saved }] = await Promise.all([
      supabase.from("products").select("id, name, slug").eq("is_active", true).order("name"),
      supabase.from("product_bundles" as any).select("id, name, slug").eq("is_active", true).order("name"),
      supabase.from("marketing_utm_links" as any).select("*").order("created_at", { ascending: false }).limit(50),
    ]);
    setProducts(prods || []);
    setBundles((bnds as any[]) || []);
    setLinks(saved || []);
    if (prods && prods.length > 0 && !selectedSlug) {
      setSelectedSlug(prods[0].slug);
    }
    setLoading(false);
  }, [canRead, selectedSlug]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!canRead) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          Campaign &amp; UTM Builder is disabled or not delegated to your account.
        </CardContent>
      </Card>
    );
  }

  const destinationPath =
    targetKind === "home"
      ? "/"
      : targetKind === "shop"
      ? "/shop"
      : targetKind === "bundles"
      ? "/bundles"
      : targetKind === "bundle" && selectedSlug
      ? `/bundles#${selectedSlug}`
      : selectedSlug
      ? `/product/${selectedSlug}`
      : "/shop";

  const built = buildTrackedUtmUrl({
    destinationPath,
    source,
    medium,
    campaign,
    content,
  });

  const saveLink = async () => {
    if (!canEdit) {
      toast({ title: "Permission Denied", description: "Edit permission is required to save UTM links.", variant: "destructive" });
      return;
    }
    if (built.error || !built.url) {
      toast({ title: "Invalid UTM Parameters", description: built.error, variant: "destructive" });
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: label.trim() || `${normalizeUtmToken(source)} / ${normalizeUtmToken(campaign)}`,
        destination_type: targetKind,
        destination_path: destinationPath,
        utm_source: normalizeUtmToken(source),
        utm_medium: normalizeUtmToken(medium),
        utm_campaign: normalizeUtmToken(campaign),
        utm_content: normalizeUtmToken(content) || null,
        full_url: built.url,
        created_by: user?.id || null,
      };
      const { error } = await supabase.from("marketing_utm_links" as any).insert(payload);
      if (error) throw error;

      await logAdminActivity({
        action: "create",
        entityType: "marketing_utm_link",
        entityId: payload.utm_campaign,
        summary: `Saved tracked UTM link "${payload.name}" (${payload.utm_source}/${payload.utm_medium})`,
      });
      toast({ title: "UTM Link Saved", description: "Ready to copy and use in your campaign." });
      setLabel("");
      await loadData();
    } catch (err: any) {
      toast({ title: "Could not save UTM link", description: err?.message || "Database error", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const deleteLink = async (row: any) => {
    if (!canEdit) return;
    const { error } = await supabase.from("marketing_utm_links" as any).delete().eq("id", row.id);
    if (error) {
      toast({ title: "Delete failed", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "UTM Link Removed" });
    void loadData();
  };

  const copyUrl = async (url: string) => {
    await navigator.clipboard.writeText(url);
    toast({ title: "Copied to Clipboard" });
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg font-heading flex items-center gap-2">
            <Link2 className="h-5 w-5 text-primary" /> Standardized UTM Link Builder
          </CardTitle>
          <CardDescription>
            Generate clean, lowercase tracked links for Meta, Instagram, Google Ads, Creators, Email, and WhatsApp. Parameters are automatically normalized and scrubbed of health/quiz data.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label className="text-xs text-muted-foreground mb-2 block">Quick Channel Presets</Label>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <Button
                  key={p.label}
                  type="button"
                  size="sm"
                  variant={source === p.source && medium === p.medium ? "default" : "outline"}
                  className="text-xs h-7"
                  onClick={() => {
                    setSource(p.source);
                    setMedium(p.medium);
                  }}
                >
                  {p.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <Label>Link Friendly Name</Label>
              <Input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. IG Story Ashwagandha Launch"
              />
            </div>

            <div>
              <Label>Destination Type</Label>
              <Select
                value={targetKind}
                onValueChange={(v: any) => {
                  setTargetKind(v);
                  if (v === "product" && products[0]) setSelectedSlug(products[0].slug);
                  if (v === "bundle" && bundles[0]) setSelectedSlug(bundles[0].slug);
                }}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="product">Active Product Page</SelectItem>
                  <SelectItem value="bundle">Active Bundle / Combo</SelectItem>
                  <SelectItem value="shop">Shop Catalog (/shop)</SelectItem>
                  <SelectItem value="bundles">Bundles Page (/bundles)</SelectItem>
                  <SelectItem value="home">Homepage (/)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {(targetKind === "product" || targetKind === "bundle") && (
              <div>
                <Label>{targetKind === "product" ? "Choose Active Product" : "Choose Active Bundle"}</Label>
                <Select value={selectedSlug} onValueChange={setSelectedSlug}>
                  <SelectTrigger><SelectValue placeholder="Select item..." /></SelectTrigger>
                  <SelectContent>
                    {(targetKind === "product" ? products : bundles).map((item) => (
                      <SelectItem key={item.id} value={item.slug}>{item.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div>
              <Label>utm_source *</Label>
              <Input value={source} onChange={(e) => setSource(e.target.value)} placeholder="instagram" />
            </div>
            <div>
              <Label>utm_medium *</Label>
              <Input value={medium} onChange={(e) => setMedium(e.target.value)} placeholder="social" />
            </div>
            <div>
              <Label>utm_campaign *</Label>
              <Input value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="summer_launch" />
            </div>
            <div>
              <Label>utm_content (Optional creative / hook)</Label>
              <Input value={content} onChange={(e) => setContent(e.target.value)} placeholder="reel_card_a" />
            </div>
          </div>

          <div className="p-3 rounded-lg border bg-muted/50 space-y-2">
            <span className="text-xs font-medium text-muted-foreground block">Normalized Tracked URL Preview</span>
            {built.error ? (
              <p className="text-xs text-destructive font-medium">{built.error}</p>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
                <code className="text-xs font-mono break-all text-foreground">{built.url}</code>
                <div className="flex items-center gap-2 shrink-0">
                  <Button size="sm" variant="outline" onClick={() => copyUrl(built.url)}>
                    <Copy className="h-3.5 w-3.5 mr-1.5" /> Copy
                  </Button>
                  {canEdit && (
                    <Button size="sm" onClick={saveLink} disabled={saving}>
                      <Plus className="h-3.5 w-3.5 mr-1.5" /> {saving ? "Saving..." : "Save Link"}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base font-heading">Saved Campaign Tracking Links</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Label</TableHead>
                <TableHead>Source / Medium</TableHead>
                <TableHead>Campaign</TableHead>
                <TableHead>Destination</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-6">Loading links...</TableCell>
                </TableRow>
              ) : links.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-6">
                    No tracked links saved yet. Build one above to keep team links consistent.
                  </TableCell>
                </TableRow>
              ) : (
                links.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="text-xs font-medium">{l.name || l.label}</TableCell>
                    <TableCell className="text-xs">
                      <Badge variant="outline" className="text-[11px]">{l.utm_source} / {l.utm_medium}</Badge>
                    </TableCell>
                    <TableCell className="text-xs font-mono">{l.utm_campaign}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{l.destination_path}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button size="icon" variant="ghost" onClick={() => copyUrl(l.full_url)} title="Copy full tracked URL">
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        {canEdit && (
                          <Button size="icon" variant="ghost" className="text-destructive" onClick={() => deleteLink(l)} title="Delete">
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
