import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Plus, Pencil, Trash2, Loader2, History, AlertTriangle } from "lucide-react";
import ImageUpload from "@/components/admin/ImageUpload";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { saveRevision } from "@/lib/revisions";
import { RevisionHistoryDialog } from "@/components/admin/RevisionHistoryDialog";
import { toDateTimeLocalInput, fromDateTimeLocalInput } from "@/lib/dateTimeLocal";
import { isValidNavigationUrl } from "@/lib/navigation";
import { logAdminActivity } from "@/lib/adminActivityLog";
import {
  filterLiveHeroBanners,
  getBannerEffectiveStatus,
  getBannerStatusDetails,
  type BannerEffectiveStatus,
} from "@/lib/bannerStatus";

const emptyForm = {
  title: "",
  subtitle: "",
  image_url: "",
  cta_text: "Shop Now",
  cta_link: "/shop",
  bg_color: "#1A4D2E",
  position: "hero",
  sort_order: "0",
  is_active: true,
  starts_at: "",
  ends_at: "",
};

const SLOT_GUIDANCE: Record<string, { label: string; dimensions: string; aspect: string }> = {
  hero: {
    label: "Hero Carousel (Homepage)",
    dimensions: "1920 × 800 px",
    aspect: "12:5 / 16:7 landscape (auto-scales to min-h-[500px])",
  },
  promo: {
    label: "Promo Banner (Shop & Catalog)",
    dimensions: "1200 × 360 px",
    aspect: "Wide horizontal banner (10:3)",
  },
};

const STOREFRONT_ROUTES = [
  { label: "All Products (/shop)", value: "/shop" },
  { label: "Combos & Bundles (/bundles)", value: "/bundles" },
  { label: "Wellness Quiz (/quiz)", value: "/quiz" },
  { label: "Journal / Blog (/blog)", value: "/blog" },
  { label: "Track Order (/track)", value: "/track" },
  { label: "About Us (/about)", value: "/about" },
];

const AdminBanners = () => {
  const [banners, setBanners] = useState<any[]>([]);
  const [products, setProducts] = useState<Array<{ id: string; name: string; slug: string; is_active: boolean | null }>>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [ctaType, setCtaType] = useState<"page" | "product" | "external">("page");
  const [saving, setSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState<{ open: boolean; bannerId: string | null; bannerTitle: string }>({
    open: false,
    bannerId: null,
    bannerTitle: "",
  });
  const { toast } = useToast();

  const loadBannersAndProducts = async () => {
    const [{ data, error }, { data: prodData }] = await Promise.all([
      supabase
        .from("banners")
        .select("*")
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: false }),
      supabase.from("products").select("id, name, slug, is_active").order("name"),
    ]);
    if (error) {
      toast({ title: "Failed to load banners", description: error.message, variant: "destructive" });
    } else {
      setBanners(data || []);
    }
    setProducts(prodData || []);
  };

  useEffect(() => {
    void loadBannersAndProducts();
  }, []);

  const detectCtaType = (url: string): "page" | "product" | "external" => {
    if (/^https?:\/\//i.test(url)) return "external";
    if (url.startsWith("/product/")) return "product";
    return "page";
  };

  const openNew = () => {
    setEditId(null);
    setForm(emptyForm);
    setCtaType("page");
    setDialogOpen(true);
  };

  const openEdit = (b: any) => {
    const link = b.cta_link || "/shop";
    setEditId(b.id);
    setForm({
      title: b.title,
      subtitle: b.subtitle || "",
      image_url: b.image_url || "",
      cta_text: b.cta_text || "Shop Now",
      cta_link: link,
      bg_color: b.bg_color || "#1A4D2E",
      position: b.position === "announcement" || b.position === "popup" ? "hero" : b.position,
      sort_order: String(b.sort_order || 0),
      is_active: b.is_active ?? true,
      starts_at: toDateTimeLocalInput(b.starts_at),
      ends_at: toDateTimeLocalInput(b.ends_at),
    });
    setCtaType(detectCtaType(link));
    setDialogOpen(true);
  };

  const save = async () => {
    if (!form.title.trim()) {
      toast({ title: "Title required", description: "Please enter a banner title.", variant: "destructive" });
      return;
    }
    const ctaLink = form.cta_link.trim() || "/shop";
    if (!isValidNavigationUrl(ctaLink)) {
      toast({
        title: "Invalid link URL",
        description: "CTA link must start with '/' (e.g. /shop) or 'https://'.",
        variant: "destructive",
      });
      return;
    }

    const startsAtIso = fromDateTimeLocalInput(form.starts_at);
    const endsAtIso = fromDateTimeLocalInput(form.ends_at);
    if (form.starts_at && !startsAtIso) {
      toast({ title: "Invalid start date", variant: "destructive" });
      return;
    }
    if (form.ends_at && !endsAtIso) {
      toast({ title: "Invalid end date", variant: "destructive" });
      return;
    }
    if (startsAtIso && endsAtIso && new Date(startsAtIso) > new Date(endsAtIso)) {
      toast({ title: "Invalid schedule", description: "End date must be after start date.", variant: "destructive" });
      return;
    }

    const sortOrder = parseInt(form.sort_order, 10);
    const cleanSortOrder = isNaN(sortOrder) ? 0 : sortOrder;
    setSaving(true);

    const payload = {
      title: form.title.trim(),
      subtitle: form.subtitle?.trim() || null,
      image_url: form.image_url?.trim() || null,
      cta_text: form.cta_text.trim() || "Shop Now",
      cta_link: ctaLink,
      bg_color: form.bg_color || "#1A4D2E",
      position: form.position === "promo" ? "promo" : "hero",
      sort_order: cleanSortOrder,
      is_active: form.is_active,
      starts_at: startsAtIso,
      ends_at: endsAtIso,
    };

    if (editId) {
      const { error } = await supabase.from("banners").update(payload).eq("id", editId);
      if (error) {
        setSaving(false);
        toast({ title: "Failed to update banner", description: error.message, variant: "destructive" });
        return;
      }
      saveRevision("banner", editId, payload.title, payload);
      await logAdminActivity({
        action: "update",
        entityType: "banner",
        entityId: editId,
        summary: `Updated banner "${payload.title}" (${payload.position})`,
        after: { title: payload.title, position: payload.position, is_active: payload.is_active },
      });
      toast({ title: "Banner updated successfully" });
    } else {
      const { data: created, error } = await supabase.from("banners").insert(payload).select().single();
      if (error) {
        setSaving(false);
        toast({ title: "Failed to create banner", description: error.message, variant: "destructive" });
        return;
      }
      if (created) {
        saveRevision("banner", created.id, payload.title, payload);
        await logAdminActivity({
          action: "create",
          entityType: "banner",
          entityId: created.id,
          summary: `Created banner "${payload.title}" (${payload.position})`,
          after: { title: payload.title, position: payload.position, is_active: payload.is_active },
        });
      }
      toast({ title: "Banner created successfully" });
    }

    setSaving(false);
    setDialogOpen(false);
    void loadBannersAndProducts();
  };

  const promptDeleteBanner = (b: any) => {
    setDeleteDialog({
      open: true,
      bannerId: b.id,
      bannerTitle: b.title,
    });
  };

  const confirmDeleteBanner = async () => {
    if (!deleteDialog.bannerId) return;
    setIsDeleting(true);

    const { error } = await supabase.from("banners").delete().eq("id", deleteDialog.bannerId);
    setIsDeleting(false);
    setDeleteDialog((prev) => ({ ...prev, open: false }));

    if (error) {
      toast({ title: "Failed to delete banner", description: error.message, variant: "destructive" });
    } else {
      await logAdminActivity({
        action: "delete",
        entityType: "banner",
        entityId: deleteDialog.bannerId,
        summary: `Deleted banner "${deleteDialog.bannerTitle}"`,
      });
      toast({ title: "Banner deleted successfully" });
      void loadBannersAndProducts();
    }
  };

  const positionLabels: Record<string, string> = {
    hero: "Hero Carousel",
    announcement: "Legacy Announcement (Unused)",
    popup: "Legacy Popup (Unused)",
    promo: "Promo Banner",
  };

  const statusStyles: Record<BannerEffectiveStatus, { label: string; cls: string }> = {
    Live: { label: "Live", cls: "bg-emerald-100 text-emerald-800 border-emerald-200" },
    Scheduled: { label: "Scheduled", cls: "bg-blue-100 text-blue-800 border-blue-200" },
    Expired: { label: "Expired", cls: "bg-amber-100 text-amber-800 border-amber-200" },
    Inactive: { label: "Inactive", cls: "bg-muted text-muted-foreground border-border" },
    Blocked: { label: "Blocked", cls: "bg-destructive/10 text-destructive border-destructive/30" },
  };

  const activeGuidance = SLOT_GUIDANCE[form.position] || SLOT_GUIDANCE.hero;
  const linkedProductSlug = form.cta_link.startsWith("/product/") ? form.cta_link.replace("/product/", "") : "";
  const matchedProduct = linkedProductSlug ? products.find((p) => p.slug === linkedProductSlug) : null;
  const productTargetWarning =
    linkedProductSlug && !matchedProduct
      ? "Linked product slug no longer matches any product."
      : matchedProduct && matchedProduct.is_active === false
        ? `Linked product "${matchedProduct.name}" is currently Draft/Inactive.`
        : null;

  const liveHeroBanners = filterLiveHeroBanners(banners);
  const liveHeroCount = liveHeroBanners.length;
  const expiredActiveBanners = banners.filter((b) => b.is_active && getBannerEffectiveStatus(b) === "Expired");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-heading font-bold text-foreground">Banners &amp; Promotions</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Currently live on storefront Hero: <strong>{liveHeroCount}</strong> banner(s). Top announcement strips are managed in{" "}
            <a href="/admin/announcements" className="text-secondary underline font-medium">Admin → Announcements</a>.
          </p>
        </div>
        <Button onClick={openNew}>
          <Plus className="mr-2 h-4 w-4" /> Add Banner
        </Button>
      </div>

      {expiredActiveBanners.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-900 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">
              {expiredActiveBanners.length} banner(s) are toggled Active but past their End Date
            </p>
            <p className="mt-0.5 opacity-90">
              Expired banners are automatically hidden from customers. Until a Live Hero banner is scheduled ({liveHeroCount} live right now), the homepage shows your Store Settings fallback hero.
            </p>
          </div>
        </div>
      )}

      {/* Exact Storefront Hero Query Preview */}
      <Card className="border-primary/20 bg-muted/20">
        <CardContent className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Homepage Hero Preview (matches live storefront query)
            </p>
            {liveHeroBanners.length > 0 ? (
              <p className="text-sm text-foreground">
                Showing <strong>{liveHeroBanners.length}</strong> live hero banner(s). First slide:{" "}
                <strong className="text-primary">{liveHeroBanners[0].title}</strong>
                {liveHeroBanners[0].cta_link ? (
                  <span className="text-xs text-muted-foreground ml-1.5 font-mono">
                    → {liveHeroBanners[0].cta_link}
                  </span>
                ) : null}
              </p>
            ) : (
              <p className="text-sm text-amber-800 dark:text-amber-200">
                No hero banner is currently live — homepage displays the <strong>Store Settings fallback hero</strong>. Activate and schedule a Hero Carousel banner below to override it.
              </p>
            )}
          </div>
          {liveHeroBanners.length > 0 && liveHeroBanners[0].image_url && (
            <img
              src={liveHeroBanners[0].image_url}
              alt={liveHeroBanners[0].title}
              className="w-40 h-16 object-cover rounded-md border shrink-0"
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Title</TableHead>
                <TableHead>Position</TableHead>
                <TableHead>CTA</TableHead>
                <TableHead>Order</TableHead>
                <TableHead>Effective State</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {banners.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                    No banners yet — default Store Settings hero will appear on the homepage.
                  </TableCell>
                </TableRow>
              )}
              {banners.map((b) => {
                const details = getBannerStatusDetails(b);
                const eff = details.status;
                const pill = statusStyles[eff];
                const expiredWhileActive = eff === "Expired" && b.is_active;
                return (
                  <TableRow key={b.id}>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2">
                        {b.image_url && (
                          <img src={b.image_url} alt={b.title} className="w-12 h-7 object-cover rounded border" />
                        )}
                        <div>
                          <div>{b.title}</div>
                          {b.ends_at && (
                            <div className="text-[11px] text-muted-foreground">
                              Ends: {new Date(b.ends_at).toLocaleString("en-IN")}
                            </div>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="text-xs bg-muted px-2 py-0.5 rounded">{positionLabels[b.position] || b.position}</span>
                    </TableCell>
                    <TableCell className="text-xs">
                      {b.cta_text} → <span className="font-mono">{b.cta_link}</span>
                    </TableCell>
                    <TableCell>{b.sort_order}</TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Badge variant="outline" className={pill.cls}>
                            {pill.label}
                          </Badge>
                          {expiredWhileActive && (
                            <span
                              className="inline-flex items-center gap-1 text-[11px] text-amber-700"
                              title="Banner is toggled Active but end schedule has passed, so it is hidden from the storefront."
                            >
                              <AlertTriangle className="h-3.5 w-3.5" /> Active flag past end date
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-muted-foreground max-w-[220px]">{details.reason}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="icon" onClick={() => openEdit(b)}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => promptDeleteBanner(b)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader className="flex flex-row items-center justify-between">
            <DialogTitle>{editId ? "Edit" : "New"} Banner</DialogTitle>
            {editId && (
              <Button type="button" variant="outline" size="sm" onClick={() => setHistoryOpen(true)} className="gap-1 text-xs">
                <History className="h-3.5 w-3.5" /> Revisions
              </Button>
            )}
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Title *</Label>
              <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Summer Wellness Sale" />
            </div>
            <div>
              <Label>Subtitle</Label>
              <Input value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} placeholder="Get up to 25% off on Ashwagandha & Moringa" />
            </div>
            <div>
              <Label>Slot Position</Label>
              <Select value={form.position} onValueChange={(v) => setForm({ ...form, position: v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hero">Hero Carousel (Homepage)</SelectItem>
                  <SelectItem value="promo">Promo Banner (Shop &amp; Catalog)</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground mt-1">
                Recommended: <strong>{activeGuidance.dimensions}</strong> — {activeGuidance.aspect}.
              </p>
            </div>
            <div>
              <Label>Image</Label>
              <ImageUpload value={form.image_url} onChange={(url) => setForm({ ...form, image_url: url })} folder="banners" />
              {form.image_url && (
                <div className="mt-2 rounded-lg overflow-hidden border relative aspect-[12/5] bg-muted">
                  <img src={form.image_url} alt="Banner crop preview" className="w-full h-full object-cover" />
                  <span className="absolute bottom-1.5 right-2 text-[10px] bg-black/65 text-white px-2 py-0.5 rounded">
                    Desktop Crop Preview
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-2 border rounded-lg p-3 bg-muted/20">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>CTA Button Text</Label>
                  <Input value={form.cta_text} onChange={(e) => setForm({ ...form, cta_text: e.target.value })} placeholder="Shop Now" />
                </div>
                <div>
                  <Label>Target Type</Label>
                  <Select
                    value={ctaType}
                    onValueChange={(v: "page" | "product" | "external") => {
                      setCtaType(v);
                      if (v === "page" && !form.cta_link.startsWith("/")) setForm({ ...form, cta_link: "/shop" });
                      if (v === "external" && !form.cta_link.startsWith("http")) setForm({ ...form, cta_link: "https://" });
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="page">Storefront Page</SelectItem>
                      <SelectItem value="product">Specific Product</SelectItem>
                      <SelectItem value="external">External URL</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {ctaType === "page" && (
                <div>
                  <Label>Select Page / Route</Label>
                  <Select value={form.cta_link} onValueChange={(v) => setForm({ ...form, cta_link: v })}>
                    <SelectTrigger>
                      <SelectValue placeholder="Choose route..." />
                    </SelectTrigger>
                    <SelectContent>
                      {STOREFRONT_ROUTES.map((r) => (
                        <SelectItem key={r.value} value={r.value}>
                          {r.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {ctaType === "product" && (
                <div>
                  <Label>Select Product</Label>
                  <Select
                    value={form.cta_link}
                    onValueChange={(v) => setForm({ ...form, cta_link: v })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select target product..." />
                    </SelectTrigger>
                    <SelectContent>
                      {products.map((p) => (
                        <SelectItem key={p.id} value={`/product/${p.slug}`}>
                          {p.name} {p.is_active === false ? "(Inactive)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div>
                <Label>CTA Link URL</Label>
                <Input value={form.cta_link} onChange={(e) => setForm({ ...form, cta_link: e.target.value })} placeholder="/shop" className="font-mono text-xs" />
                {productTargetWarning && (
                  <p className="text-xs text-amber-700 mt-1">{productTargetWarning}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Tint / Fallback Background</Label>
                <Input type="color" value={form.bg_color} onChange={(e) => setForm({ ...form, bg_color: e.target.value })} className="h-10 p-1" />
              </div>
              <div>
                <Label>Sort Order (lower appears first)</Label>
                <Input type="number" value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: e.target.value })} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Start Date (optional)</Label>
                <Input type="datetime-local" value={form.starts_at} onChange={(e) => setForm({ ...form, starts_at: e.target.value })} />
              </div>
              <div>
                <Label>End Date (optional)</Label>
                <Input type="datetime-local" value={form.ends_at} onChange={(e) => setForm({ ...form, ends_at: e.target.value })} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Switch checked={form.is_active} onCheckedChange={(v) => setForm({ ...form, is_active: v })} />
              <Label>Active</Label>
            </div>
            <Button onClick={save} disabled={saving} className="w-full">
              {saving ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...
                </>
              ) : editId ? (
                "Update Banner"
              ) : (
                "Create Banner"
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <RevisionHistoryDialog
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        entityType="banner"
        entityId={editId}
        onRestore={(payload) => {
          setForm({
            title: payload.title || "",
            subtitle: payload.subtitle || "",
            image_url: payload.image_url || "",
            cta_text: payload.cta_text || "Shop Now",
            cta_link: payload.cta_link || "/shop",
            bg_color: payload.bg_color || "#1A4D2E",
            position: payload.position || "hero",
            sort_order: String(payload.sort_order || 0),
            is_active: payload.is_active ?? true,
            starts_at: toDateTimeLocalInput(payload.starts_at),
            ends_at: toDateTimeLocalInput(payload.ends_at),
          });
          setCtaType(detectCtaType(payload.cta_link || "/shop"));
          toast({ title: "Restored banner draft from revision" });
        }}
      />

      <ConfirmDialog
        open={deleteDialog.open}
        onOpenChange={(open) => setDeleteDialog((prev) => ({ ...prev, open }))}
        title="Delete Banner"
        description={`Are you sure you want to delete banner "${deleteDialog.bannerTitle}"?`}
        confirmLabel="Delete"
        variant="destructive"
        isLoading={isDeleting}
        onConfirm={confirmDeleteBanner}
      />
    </div>
  );
};

export default AdminBanners;
