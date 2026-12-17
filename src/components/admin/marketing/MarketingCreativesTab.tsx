import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import ImageUpload from "@/components/admin/ImageUpload";
import { Image as ImageIcon, Plus, Trash2, Smartphone, AlertTriangle } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { containsDisallowedHealthClaim } from "@/lib/marketingAccess";
import { logAdminActivity } from "@/lib/adminActivityLog";
import { useAuth } from "@/contexts/AuthContext";

const PLACEMENT_OPTIONS = [
  { value: "instagram_feed", label: "Instagram Feed (1:1 / 4:5)" },
  { value: "instagram_reel", label: "Instagram Reel (9:16 Vertical)" },
  { value: "facebook_feed", label: "Facebook Feed (1:1 / 4:5)" },
  { value: "stories", label: "Instagram / Facebook Stories (9:16)" },
  { value: "google_shopping", label: "Google Shopping / Search Card" },
  { value: "whatsapp_broadcast", label: "WhatsApp Catalog / Broadcast" },
];

export function MarketingCreativesTab({ canRead, canEdit }: { canRead: boolean; canEdit: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [creatives, setCreatives] = useState<any[]>([]);
  const [products, setProducts] = useState<Array<{ id: string; name: string; image_url: string | null }>>([]);
  const [bundles, setBundles] = useState<Array<{ id: string; name: string; image_url: string | null }>>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [title, setTitle] = useState("");
  const [placement, setPlacement] = useState("instagram_feed");
  const [productId, setProductId] = useState<string>("none");
  const [bundleId, setBundleId] = useState<string>("none");
  const [mediaUrl, setMediaUrl] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [headline, setHeadline] = useState("");
  const [primaryText, setPrimaryText] = useState("");
  const [description, setDescription] = useState("");
  const [ctaLabel, setCtaLabel] = useState("Shop Now");

  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const [{ data: cr }, { data: prods }, { data: bnds }] = await Promise.all([
      supabase.from("marketing_creatives" as any).select("*").order("created_at", { ascending: false }),
      supabase.from("products").select("id, name, image_url").eq("is_active", true).order("name"),
      supabase.from("product_bundles" as any).select("id, name, image_url").eq("is_active", true).order("name"),
    ]);
    setCreatives(cr || []);
    setProducts(prods || []);
    setBundles((bnds as any[]) || []);
    setLoading(false);
  }, [canRead]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!canRead) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          Creative Library is disabled in Feature Controls or not delegated to your account.
        </CardContent>
      </Card>
    );
  }

  const hasClaimWarning =
    containsDisallowedHealthClaim(headline) ||
    containsDisallowedHealthClaim(primaryText) ||
    containsDisallowedHealthClaim(description);

  const saveCreative = async () => {
    if (!canEdit) return;
    if (!title.trim() || !headline.trim() || !primaryText.trim() || (!mediaUrl.trim() && !videoUrl.trim())) {
      toast({
        title: "Required fields",
        description: "Creative title, headline, primary text, and an image or video URL are required.",
        variant: "destructive",
      });
      return;
    }
    if (hasClaimWarning) {
      toast({
        title: "Compliance Warning",
        description: "Remove unsupported disease-cure or medical claims before saving.",
        variant: "destructive",
      });
      return;
    }

    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        placement,
        product_id: productId !== "none" ? productId : null,
        bundle_id: bundleId !== "none" ? bundleId : null,
        media_url: mediaUrl.trim() || videoUrl.trim(),
        media_type: videoUrl.trim() && !mediaUrl.trim() ? "video" : "image",
        headline: headline.trim(),
        primary_text: primaryText.trim(),
        description: description.trim() || null,
        cta_label: ctaLabel,
        compliance_checked: true,
        is_approved: true,
        created_by: user?.id || null,
      };
      const { error } = await supabase.from("marketing_creatives" as any).insert(payload);
      if (error) throw error;

      await logAdminActivity({
        action: "create",
        entityType: "marketing_creative",
        entityId: payload.title,
        summary: `Added marketing creative "${payload.title}" (${placement})`,
      });
      toast({ title: "Creative Saved to Library" });
      setTitle("");
      setHeadline("");
      setPrimaryText("");
      setDescription("");
      setMediaUrl("");
      setVideoUrl("");
      await loadData();
    } catch (err: any) {
      toast({ title: "Could not save creative", description: err?.message || "Error saving creative", variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const deleteCreative = async (id: string, name: string) => {
    if (!canEdit) return;
    const { error } = await supabase.from("marketing_creatives" as any).delete().eq("id", id);
    if (error) {
      toast({ title: "Failed to remove creative", description: error.message, variant: "destructive" });
      return;
    }
    await logAdminActivity({
      action: "delete",
      entityType: "marketing_creative",
      entityId: id,
      summary: `Removed marketing creative "${name}"`,
    });
    void loadData();
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle className="text-lg font-heading flex items-center gap-2">
              <ImageIcon className="h-5 w-5 text-primary" /> Creative &amp; Ad Copy Builder
            </CardTitle>
            <CardDescription>
              Reuse approved product photography, upload campaign banners, and save compliant copy for social &amp; ad campaigns.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>Internal Creative Name *</Label>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Ashwagandha Festive Reel" />
              </div>
              <div>
                <Label>Placement Format</Label>
                <Select value={placement} onValueChange={setPlacement}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PLACEMENT_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Linked Product (Optional)</Label>
                <Select
                  value={productId}
                  onValueChange={(v) => {
                    setProductId(v);
                    const p = products.find((x) => x.id === v);
                    if (p?.image_url && !mediaUrl) setMediaUrl(p.image_url);
                  }}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {products.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Linked Bundle (Optional)</Label>
                <Select
                  value={bundleId}
                  onValueChange={(v) => {
                    setBundleId(v);
                    const b = bundles.find((x) => x.id === v);
                    if (b?.image_url && !mediaUrl) setMediaUrl(b.image_url);
                  }}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {bundles.map((b) => (
                      <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Creative Image (Upload or reuse product asset)</Label>
              <ImageUpload value={mediaUrl} onChange={setMediaUrl} folder="marketing-creatives" />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>Video Asset URL (Optional MP4 / Reel link)</Label>
                <Input value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} placeholder="https://..." />
              </div>
              <div>
                <Label>Call to Action</Label>
                <Select value={ctaLabel} onValueChange={setCtaLabel}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Shop Now">Shop Now</SelectItem>
                    <SelectItem value="Explore Combo">Explore Combo</SelectItem>
                    <SelectItem value="Learn More">Learn More</SelectItem>
                    <SelectItem value="Order Today">Order Today</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div>
              <Label>Headline *</Label>
              <Input value={headline} onChange={(e) => setHeadline(e.target.value)} maxLength={90} placeholder="Pure Plant-Powered Daily Wellness" />
            </div>
            <div>
              <Label>Primary Caption / Ad Text</Label>
              <Textarea value={primaryText} onChange={(e) => setPrimaryText(e.target.value)} rows={3} placeholder="Lab-tested botanical ingredients crafted in small batches..." />
            </div>
            <div>
              <Label>Supporting Description</Label>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={125} placeholder="Free shipping available on qualifying orders across India." />
            </div>

            {hasClaimWarning && (
              <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-xs text-destructive flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Copy appears to make prohibited medical/disease-cure claims. Keep wording factual and compliant.</span>
              </div>
            )}

            {canEdit && (
              <Button onClick={saveCreative} disabled={saving}>
                <Plus className="h-4 w-4 mr-1.5" /> {saving ? "Saving..." : "Save Creative to Library"}
              </Button>
            )}
          </CardContent>
        </Card>

        {/* Live Mobile & Feed Preview */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base font-heading flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-primary" /> Mobile Placement Preview
            </CardTitle>
            <CardDescription className="text-xs">Preview how this asset appears in customer feeds.</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center">
            <div className="w-72 rounded-2xl border bg-background shadow-sm overflow-hidden">
              <div className="px-3 py-2 flex items-center justify-between border-b text-xs">
                <span className="font-semibold">Leaf &amp; Kernel</span>
                <Badge variant="outline" className="text-[10px]">
                  {placement === "instagram_reel" || placement === "stories" ? "9:16 Vertical" : "Feed Card"}
                </Badge>
              </div>
              <div className="px-3 py-2 text-xs text-foreground line-clamp-2">
                {primaryText || "Your engaging botanical caption will preview right here..."}
              </div>
              <div className={`bg-muted flex items-center justify-center overflow-hidden ${placement === "instagram_reel" || placement === "stories" ? "aspect-[9/12]" : "aspect-square"}`}>
                {mediaUrl ? (
                  <img src={mediaUrl} alt="Creative preview" className="w-full h-full object-cover" />
                ) : (
                  <span className="text-xs text-muted-foreground">Upload or link an image</span>
                )}
              </div>
              <div className="p-3 bg-muted/40 flex items-center justify-between gap-2 border-t">
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">{headline || "Creative Headline"}</p>
                  <p className="text-[11px] text-muted-foreground truncate">{description || "leafandkernel.com"}</p>
                </div>
                <span className="shrink-0 px-2.5 py-1 rounded bg-primary text-primary-foreground text-[11px] font-medium">
                  {ctaLabel}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Saved Creatives Grid */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base font-heading">Approved Creative Library ({creatives.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-xs text-muted-foreground py-6 text-center">Loading creative library...</p>
          ) : creatives.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">No creatives added yet.</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {creatives.map((c) => (
                <div key={c.id} className="rounded-xl border p-3 space-y-2 flex flex-col justify-between bg-card">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold truncate">{c.title}</span>
                      <Badge variant="secondary" className="text-[10px] shrink-0">{c.placement}</Badge>
                    </div>
                    {c.media_url && (
                      <img src={c.media_url} alt={c.title} className="w-full h-36 object-cover rounded-lg border" />
                    )}
                    <p className="text-xs font-medium">{c.headline}</p>
                    {c.primary_text && <p className="text-xs text-muted-foreground line-clamp-2">{c.primary_text}</p>}
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t text-xs">
                    <Badge variant="outline" className="text-[10px]">{c.cta_label}</Badge>
                    {canEdit && (
                      <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" onClick={() => deleteCreative(c.id, c.title)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
