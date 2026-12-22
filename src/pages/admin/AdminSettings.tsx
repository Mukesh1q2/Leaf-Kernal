import { lazy, Suspense, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { Save, SlidersHorizontal, Loader2, ArrowUp, ArrowDown, X } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCmsAuth } from "@/components/admin/AdminLayout";
import { Link } from "react-router-dom";
import { clearStoreSettingsCache } from "@/hooks/useStoreSettings";
import { logAdminActivity } from "@/lib/adminActivityLog";
import { resolveHeroQuizCta, validateHeroQuizCtaInput } from "@/lib/heroCta";

const RichTextEditor = lazy(() => import("@/components/RichTextEditor"));

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

const AdminSettings = () => {
  const { isMaster } = useCmsAuth();
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [catalogProducts, setCatalogProducts] = useState<Array<{ id: string; name: string; is_active: boolean | null }>>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [detectingWarehouse, setDetectingWarehouse] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    const load = async () => {
      const [{ data, error }, { data: prodRows }] = await Promise.all([
        supabase.from("site_settings").select("key, value"),
        supabase
          .from("products")
          .select("id, name, is_active, category:categories(slug, is_active)")
          .eq("is_active", true)
          .order("name"),
      ]);
      if (error) {
        toast({ title: "Failed to load settings", description: error.message, variant: "destructive" });
      } else {
        const map: Record<string, string> = {};
        (data || []).forEach(row => { map[row.key] = row.value || ""; });
        setSettings(map);
      }
      setCatalogProducts(
        (prodRows || []).filter((p: any) => !p.category || (p.category.slug !== "bundles" && p.category.is_active !== false))
      );
      setLoading(false);
    };
    load();
  }, []);

  const parseProductIds = (key: string): string[] => {
    try {
      const parsed = JSON.parse(settings[key] || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const updateProductIds = (key: string, nextIds: string[]) => {
    update(key, JSON.stringify(nextIds));
  };

  const update = (key: string, value: string) => {
    setSettings(prev => ({ ...prev, [key]: value }));
  };

  const saveAll = async () => {
    // Basic field validation
    if (settings.contact_email && !EMAIL_RE.test(settings.contact_email.trim())) {
      toast({ title: "Invalid contact email", description: "Please enter a valid email address.", variant: "destructive" });
      return;
    }
    if (settings.free_shipping_threshold) {
      const thresh = Number(settings.free_shipping_threshold);
      if (isNaN(thresh) || thresh < 0) {
        toast({ title: "Invalid free shipping threshold", description: "Must be a non-negative number.", variant: "destructive" });
        return;
      }
    }
    if (settings.standard_shipping_fee) {
      const shippingFee = Number(settings.standard_shipping_fee);
      if (isNaN(shippingFee) || shippingFee < 0) {
        toast({ title: "Invalid standard shipping fee", description: "Must be a non-negative number.", variant: "destructive" });
        return;
      }
    }
    if (settings.gst_rate_pct) {
      const gst = Number(settings.gst_rate_pct);
      if (isNaN(gst) || gst < 0 || gst > 100) {
        toast({ title: "Invalid GST rate", description: "GST percentage must be between 0 and 100.", variant: "destructive" });
        return;
      }
    }
    if (settings.cod_fee) {
      const fee = Number(settings.cod_fee);
      if (isNaN(fee) || fee < 0) {
        toast({ title: "Invalid COD fee", description: "Must be a non-negative number.", variant: "destructive" });
        return;
      }
    }

    if (settings.gstin && !GSTIN_RE.test(settings.gstin.trim().toUpperCase())) {
      toast({
        title: "Invalid GSTIN format",
        description: "Expected 15-character Indian GSTIN (e.g. 07AANFL1400G1ZO).",
        variant: "destructive",
      });
      return;
    }

    const heroQuizEnabled = settings.hero_quiz_cta_enabled !== "false";
    const globalQuizEnabled = settings.quiz_enabled !== "false";
    const heroQuizValidation = validateHeroQuizCtaInput(
      heroQuizEnabled,
      settings.hero_quiz_cta_label ?? "✨ Take the 60s Quiz",
      settings.hero_quiz_cta_link ?? "/quiz",
      globalQuizEnabled
    );
    if (!heroQuizValidation.valid) {
      toast({
        title: "Invalid Hero Quiz CTA",
        description: heroQuizValidation.error,
        variant: "destructive",
      });
      return;
    }

    const normalizedPayload: Record<string, string> = { ...settings };
    if (normalizedPayload.gstin) {
      const cleanGstin = normalizedPayload.gstin.trim().toUpperCase();
      normalizedPayload.gstin = cleanGstin;
      normalizedPayload.company_gstin = cleanGstin;
    }

    setSaving(true);
    const promises = Object.entries(normalizedPayload).map(([key, value]) =>
      supabase.from("site_settings").upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: "key" })
    );

    const results = await Promise.all(promises);
    const errors = results.filter(r => r.error);

    setSaving(false);
    if (errors.length > 0) {
      toast({
        title: "Failed to save some settings",
        description: errors[0].error?.message || "Database write error",
        variant: "destructive",
      });
      return;
    }

    setSettings(normalizedPayload);
    clearStoreSettingsCache();
    await logAdminActivity({
      action: "update",
      entityType: "site_settings",
      summary: "Updated store, GSTIN, shipping, and homepage collection settings",
      after: {
        gstin: normalizedPayload.gstin,
        home_best_sellers_mode: normalizedPayload.home_best_sellers_mode || "auto",
        home_trending_mode: normalizedPayload.home_trending_mode || "auto",
      },
    });
    toast({ title: "Settings saved successfully!" });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-pulse text-muted-foreground flex items-center gap-2">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span>Loading settings...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-heading font-bold text-foreground">Settings</h2>
          <p className="text-xs text-muted-foreground mt-0.5">Configure store information, shipping thresholds, homepage copy, and social profiles</p>
        </div>
        <div className="flex items-center gap-2">
          {isMaster && (
            <Button variant="outline" asChild>
              <Link to="/admin/settings/features">
                <SlidersHorizontal className="mr-2 h-4 w-4" /> Feature Controls
              </Link>
            </Button>
          )}
          <Button onClick={saveAll} disabled={saving}>
            {saving ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...</> : <><Save className="mr-2 h-4 w-4" /> Save All</>}
          </Button>
        </div>
      </div>

      <Tabs defaultValue="general">
        <TabsList>
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="homepage">Homepage &amp; Content</TabsTrigger>
          <TabsTrigger value="seo">SEO</TabsTrigger>
          <TabsTrigger value="shipping">Shipping &amp; Payments</TabsTrigger>
          <TabsTrigger value="social">Social Media</TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="space-y-4 mt-4">
          <Card>
            <CardHeader><CardTitle className="text-sm">Store Information</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div><Label>Store Name</Label><Input value={settings.store_name || ""} onChange={(e) => update("store_name", e.target.value)} /></div>
              <div><Label>Tagline</Label><Input value={settings.store_tagline || ""} onChange={(e) => update("store_tagline", e.target.value)} /></div>
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Contact Email</Label><Input value={settings.contact_email || ""} onChange={(e) => update("contact_email", e.target.value)} /></div>
                <div><Label>Support Phone</Label><Input value={settings.support_phone || ""} onChange={(e) => update("support_phone", e.target.value)} /></div>
              </div>
              <div><Label>WhatsApp Number (e.g. 918796745590)</Label><Input value={settings.whatsapp_number || ""} onChange={(e) => update("whatsapp_number", e.target.value)} /></div>
              <div><Label>Registered Business Address</Label><Textarea value={settings.business_address || ""} onChange={(e) => update("business_address", e.target.value)} rows={2} /></div>
              <div className="grid grid-cols-2 gap-4">
                <div><Label>FSSAI License Number</Label><Input value={settings.fssai_number || ""} onChange={(e) => update("fssai_number", e.target.value)} /></div>
                <div><Label>GSTIN (15-character)</Label><Input value={settings.gstin || ""} onChange={(e) => update("gstin", e.target.value.toUpperCase())} placeholder="07AANFL1400G1ZO" maxLength={15} className="font-mono uppercase" /></div>
              </div>
              <div className="flex flex-wrap items-center gap-6">
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={settings.maintenance_mode === "true"} onCheckedChange={(v) => update("maintenance_mode", v ? "true" : "false")} />
                  Maintenance Mode
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={settings.quiz_enabled !== "false"} onCheckedChange={(v) => update("quiz_enabled", v ? "true" : "false")} />
                  Show Wellness Quiz in Header, Mobile &amp; Footer Navigation
                </label>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Default Return &amp; Replacement Policy</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label>Policy Title</Label>
                  <Input
                    value={settings.return_policy_title || ""}
                    onChange={(e) => update("return_policy_title", e.target.value)}
                    placeholder="Return & Replacement Policy"
                  />
                </div>
                <div>
                  <Label>Effective Date</Label>
                  <Input
                    type="date"
                    value={settings.return_policy_effective_date || ""}
                    onChange={(e) => update("return_policy_effective_date", e.target.value)}
                  />
                </div>
              </div>
              <div>
                <Label>Short Policy Summary (shown on product &amp; bundle pages)</Label>
                <Input
                  value={settings.return_policy_summary || ""}
                  onChange={(e) => update("return_policy_summary", e.target.value)}
                  placeholder="7-day return & replacement window for damaged, wrong, defective, or missing items."
                />
              </div>
              <div className="space-y-1.5">
                <Label>Full Policy Content (sanitized before rendering)</Label>
                <Suspense
                  fallback={
                    <div className="min-h-[220px] rounded-md border border-input bg-muted/30 flex items-center justify-center text-xs text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                      Loading rich text editor...
                    </div>
                  }
                >
                  <RichTextEditor
                    content={settings.return_policy_html || ""}
                    onChange={(html) => update("return_policy_html", html)}
                    placeholder="Write your return & replacement policy..."
                  />
                </Suspense>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="homepage" className="space-y-4 mt-4">
          <Card>
            <CardHeader><CardTitle className="text-sm">Homepage Hero &amp; Brand Statements</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div><Label>Default Hero Headline</Label><Input value={settings.hero_headline || ""} onChange={(e) => update("hero_headline", e.target.value)} placeholder="Plant-powered superfoods for modern life" /></div>
              <div><Label>Default Hero Subtitle</Label><Textarea value={settings.hero_subtitle || ""} onChange={(e) => update("hero_subtitle", e.target.value)} rows={2} placeholder="Rooted in ancient Ayurvedic wisdom..." /></div>
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Hero CTA Button Text</Label><Input value={settings.hero_cta_text || ""} onChange={(e) => update("hero_cta_text", e.target.value)} placeholder="Shop Superfoods" /></div>
                <div><Label>Hero CTA Button Link</Label><Input value={settings.hero_cta_link || ""} onChange={(e) => update("hero_cta_link", e.target.value)} placeholder="/shop" /></div>
              </div>
              <div className="pt-3 border-t space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <Label className="text-sm font-medium">Secondary Hero Quiz CTA (applies to both active banners &amp; fallback hero)</Label>
                    <p className="text-xs text-muted-foreground">Automatically hidden whenever the global Wellness Quiz toggle is disabled.</p>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-medium">
                    <Switch
                      checked={settings.hero_quiz_cta_enabled !== "false"}
                      onCheckedChange={(v) => update("hero_quiz_cta_enabled", v ? "true" : "false")}
                    />
                    {settings.hero_quiz_cta_enabled !== "false" ? "Enabled" : "Hidden"}
                  </label>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <Label>Quiz CTA Label</Label>
                    <Input
                      value={settings.hero_quiz_cta_label ?? "✨ Take the 60s Quiz"}
                      onChange={(e) => update("hero_quiz_cta_label", e.target.value)}
                      placeholder="✨ Take the 60s Quiz"
                    />
                  </div>
                  <div>
                    <Label>Quiz CTA Destination</Label>
                    <Input
                      value={settings.hero_quiz_cta_link ?? "/quiz"}
                      onChange={(e) => update("hero_quiz_cta_link", e.target.value)}
                      placeholder="/quiz"
                      className="font-mono text-xs"
                    />
                  </div>
                </div>
                {(() => {
                  const previewCta = resolveHeroQuizCta({
                    quiz_enabled: settings.quiz_enabled !== "false",
                    hero_quiz_cta_enabled: settings.hero_quiz_cta_enabled !== "false",
                    hero_quiz_cta_label: settings.hero_quiz_cta_label ?? "✨ Take the 60s Quiz",
                    hero_quiz_cta_link: settings.hero_quiz_cta_link ?? "/quiz",
                  });
                  return (
                    <div className="rounded-lg border border-border bg-primary/95 px-4 py-3 text-xs text-primary-foreground flex flex-wrap items-center gap-3">
                      <span className="opacity-75 uppercase tracking-wider text-[10px] font-semibold">Live Hero CTA Preview:</span>
                      <span className="inline-flex items-center px-3 py-1.5 rounded bg-secondary text-secondary-foreground font-semibold">
                        {settings.hero_cta_text || "Shop Superfoods"}
                      </span>
                      {previewCta ? (
                        <span className="inline-flex items-center px-3 py-1.5 rounded bg-gold text-primary font-semibold">
                          {previewCta.label}
                          <span className="ml-1.5 font-mono text-[10px] opacity-75">({previewCta.href})</span>
                        </span>
                      ) : (
                        <span className="text-amber-200 italic">
                          {settings.quiz_enabled === "false"
                            ? "Hidden — global Wellness Quiz toggle is OFF"
                            : settings.hero_quiz_cta_enabled === "false"
                              ? "Hidden — secondary Quiz CTA is toggled OFF"
                              : "Hidden — enter a valid label and link"}
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div><Label>Quality Commitment Motto</Label><Textarea value={settings.quality_statement || ""} onChange={(e) => update("quality_statement", e.target.value)} rows={2} placeholder="Pure green goodness and authentic Ayurvedic superfoods..." /></div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div><Label>Stat 1 Value</Label><Input value={settings.stat_plant_based || ""} onChange={(e) => update("stat_plant_based", e.target.value)} placeholder="100%" /></div>
                <div><Label>Stat 2 Value</Label><Input value={settings.stat_heritage || ""} onChange={(e) => update("stat_heritage", e.target.value)} placeholder="Pure" /></div>
                <div><Label>Stat 3 Value</Label><Input value={settings.stat_quality || ""} onChange={(e) => update("stat_quality", e.target.value)} placeholder="Lab-Tested" /></div>
                <div><Label>Stat 4 Value</Label><Input value={settings.stat_delivery || ""} onChange={(e) => update("stat_delivery", e.target.value)} placeholder="Pan-India" /></div>
              </div>
            </CardContent>
          </Card>

          {(
            [
              {
                label: "Our Best Sellers",
                prefix: "home_best_sellers",
                idsKey: "home_best_sellers_product_ids",
                hasEyebrow: true,
                autoDesc: "Featured active products ranked by review count",
              },
              {
                label: "Trending Now",
                prefix: "home_trending",
                idsKey: "home_trending_product_ids",
                hasEyebrow: false,
                autoDesc: "14-day shopper views/add-to-cart/purchase ranking",
              },
            ] as const
          ).map((col) => {
            const selectedIds = parseProductIds(col.idsKey);
            const availableToAdd = catalogProducts.filter((p) => !selectedIds.includes(p.id));
            return (
              <Card key={col.prefix}>
                <CardHeader className="flex flex-row items-center justify-between gap-4">
                  <div>
                    <CardTitle className="text-sm">{col.label} Section</CardTitle>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Control storefront visibility, heading copy, ranking mode, item limit, and manual product ordering.
                    </p>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-medium">
                    <Switch
                      checked={settings[`${col.prefix}_enabled`] !== "false"}
                      onCheckedChange={(v) => update(`${col.prefix}_enabled`, v ? "true" : "false")}
                    />
                    Enabled
                  </label>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {col.hasEyebrow && (
                      <div>
                        <Label>Eyebrow Label</Label>
                        <Input
                          value={settings[`${col.prefix}_eyebrow`] ?? ""}
                          onChange={(e) => update(`${col.prefix}_eyebrow`, e.target.value)}
                          placeholder="Customer Favorites"
                        />
                      </div>
                    )}
                    <div>
                      <Label>Section Title</Label>
                      <Input
                        value={settings[`${col.prefix}_title`] ?? ""}
                        onChange={(e) => update(`${col.prefix}_title`, e.target.value)}
                        placeholder={col.label}
                      />
                    </div>
                  </div>
                  <div>
                    <Label>Subtitle / Copy</Label>
                    <Input
                      value={settings[`${col.prefix}_subtitle`] ?? ""}
                      onChange={(e) => update(`${col.prefix}_subtitle`, e.target.value)}
                      placeholder="Optional supporting copy"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <Label>Selection / Ranking Mode</Label>
                      <Select
                        value={settings[`${col.prefix}_mode`] === "manual" ? "manual" : "auto"}
                        onValueChange={(v) => update(`${col.prefix}_mode`, v)}
                      >
                        <SelectTrigger className="mt-1">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="auto">Automatic ({col.autoDesc})</SelectItem>
                          <SelectItem value="manual">Manual Curated Product List</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label>Max Items Displayed (1–12)</Label>
                      <Input
                        type="number"
                        min={1}
                        max={12}
                        value={settings[`${col.prefix}_limit`] || "8"}
                        onChange={(e) => update(`${col.prefix}_limit`, e.target.value)}
                      />
                    </div>
                  </div>

                  {settings[`${col.prefix}_mode`] === "manual" && (
                    <div className="space-y-2 rounded-lg border p-3 bg-muted/20">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <Label className="text-xs font-semibold">Ordered Products ({selectedIds.length})</Label>
                        {availableToAdd.length > 0 && (
                          <Select
                            value=""
                            onValueChange={(pid) => {
                              if (pid && !selectedIds.includes(pid)) {
                                updateProductIds(col.idsKey, [...selectedIds, pid]);
                              }
                            }}
                          >
                            <SelectTrigger className="w-60 h-8 text-xs">
                              <SelectValue placeholder="+ Add product to collection..." />
                            </SelectTrigger>
                            <SelectContent>
                              {availableToAdd.map((p) => (
                                <SelectItem key={p.id} value={p.id}>
                                  {p.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </div>
                      {selectedIds.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No products manually selected yet. Until you add items here, the section falls back to top featured/rated items (max 4).
                        </p>
                      ) : (
                        <ul className="space-y-1.5">
                          {selectedIds.map((id, idx) => {
                            const prod = catalogProducts.find((p) => p.id === id);
                            return (
                              <li key={id} className="flex items-center justify-between gap-2 bg-background border rounded px-2.5 py-1.5 text-xs">
                                <span className="font-medium truncate">
                                  {idx + 1}. {prod?.name || id.slice(0, 8)}
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6"
                                    disabled={idx === 0}
                                    onClick={() => {
                                      const copy = [...selectedIds];
                                      [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                                      updateProductIds(col.idsKey, copy);
                                    }}
                                  >
                                    <ArrowUp className="h-3 w-3" />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6"
                                    disabled={idx === selectedIds.length - 1}
                                    onClick={() => {
                                      const copy = [...selectedIds];
                                      [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
                                      updateProductIds(col.idsKey, copy);
                                    }}
                                  >
                                    <ArrowDown className="h-3 w-3" />
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6 text-destructive"
                                    onClick={() =>
                                      updateProductIds(
                                        col.idsKey,
                                        selectedIds.filter((item) => item !== id)
                                      )
                                    }
                                  >
                                    <X className="h-3 w-3" />
                                  </Button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </TabsContent>

        <TabsContent value="seo" className="space-y-4 mt-4">
          <Card>
            <CardHeader><CardTitle className="text-sm">SEO Configuration</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div><Label>Title Template</Label><Input value={settings.seo_title_template || ""} onChange={(e) => update("seo_title_template", e.target.value)} placeholder="{page} | Leaf &amp; Kernel" /></div>
              <div><Label>Default Meta Description</Label><Textarea value={settings.seo_default_description || ""} onChange={(e) => update("seo_default_description", e.target.value)} rows={2} /></div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="shipping" className="space-y-4 mt-4">
          <Card>
            <CardHeader><CardTitle className="text-sm">Shipping &amp; Payment</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div><Label>Free Shipping Threshold (₹)</Label><Input type="number" value={settings.free_shipping_threshold || ""} onChange={(e) => update("free_shipping_threshold", e.target.value)} placeholder="999" /></div>
                <div><Label>Standard Shipping Fee (₹)</Label><Input type="number" value={settings.standard_shipping_fee || ""} onChange={(e) => update("standard_shipping_fee", e.target.value)} placeholder="79" /></div>
                <div><Label>Default GST Rate (%)</Label><Input type="number" value={settings.gst_rate_pct || ""} onChange={(e) => update("gst_rate_pct", e.target.value)} placeholder="18" /></div>
              </div>
              <div className="p-3 rounded-lg border bg-muted/40 flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">Storefront Announcement Bar</p>
                  <p className="text-xs text-muted-foreground">Manage the top promotional message, linked coupons, and schedule.</p>
                </div>
                <Button variant="outline" size="sm" asChild>
                  <Link to="/admin/announcements">Manage Bar</Link>
                </Button>
              </div>
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={settings.cod_enabled === "true"} onCheckedChange={(v) => update("cod_enabled", v ? "true" : "false")} />
                  Cash on Delivery
                </label>
              </div>
              <div><Label>COD Extra Fee (₹)</Label><Input type="number" value={settings.cod_fee || ""} onChange={(e) => update("cod_fee", e.target.value)} /></div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-sm">Bigship Automation &amp; Ekart Courier Routing</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between p-3 rounded-lg border bg-muted/30">
                <div>
                  <p className="text-sm font-medium">Auto-Push Paid Orders to Bigship</p>
                  <p className="text-xs text-muted-foreground">
                    Automatically creates the order on Bigship, picks cheapest Ekart rate, and stores the AWB right after Razorpay payment confirmation.
                  </p>
                </div>
                <Switch
                  checked={settings.bigship_auto_dispatch !== "false"}
                  onCheckedChange={(v) => update("bigship_auto_dispatch", v ? "true" : "false")}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label>Courier Selection Strategy</Label>
                  <Select
                    value={settings.bigship_courier_mode || "ekart_cheapest"}
                    onValueChange={(v) => update("bigship_courier_mode", v)}
                  >
                    <SelectTrigger className="mt-1">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ekart_cheapest">Cheapest Ekart (Fallback to Cheapest)</SelectItem>
                      <SelectItem value="ekart_only">Ekart Only (Strict)</SelectItem>
                      <SelectItem value="cheapest_any">Cheapest Available Courier</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Bigship Pickup Warehouse ID</Label>
                  <div className="flex gap-2 mt-1">
                    <Input
                      type="number"
                      value={settings.bigship_warehouse_id || ""}
                      onChange={(e) => update("bigship_warehouse_id", e.target.value)}
                      placeholder="Auto-detected if blank"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={detectingWarehouse}
                      onClick={async () => {
                        setDetectingWarehouse(true);
                        try {
                          const { data, error } = await supabase.functions.invoke("bigship-dispatch", {
                            body: { action: "list_warehouses" },
                          });
                          if (error || !data?.success) {
                            toast({
                              title: "Warehouse lookup failed",
                              description: data?.error || error?.message || "Ensure BIGSHIP_USERNAME and BIGSHIP_PASSWORD secrets are configured.",
                              variant: "destructive",
                            });
                            return;
                          }
                          const first = data.warehouses?.[0];
                          if (!first?.warehouseId) {
                            toast({
                              title: "No active warehouse returned",
                              description: "Create a pickup address in Bigship Dashboard → Settings → Warehouse.",
                              variant: "destructive",
                            });
                            return;
                          }
                          update("bigship_warehouse_id", String(first.warehouseId));
                          toast({
                            title: "Warehouse detected",
                            description: `${first.warehouseName || "Pickup Warehouse"} (ID: ${first.warehouseId}, PIN: ${first.pincode || ""})`,
                          });
                        } finally {
                          setDetectingWarehouse(false);
                        }
                      }}
                    >
                      {detectingWarehouse ? "Detecting…" : "Auto-Detect"}
                    </Button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div><Label>Default Weight (kg)</Label><Input type="number" step="0.1" value={settings.bigship_package_weight_kg || ""} onChange={(e) => update("bigship_package_weight_kg", e.target.value)} placeholder="0.5" /></div>
                <div><Label>Length (cm)</Label><Input type="number" value={settings.bigship_package_length_cm || ""} onChange={(e) => update("bigship_package_length_cm", e.target.value)} placeholder="15" /></div>
                <div><Label>Breadth (cm)</Label><Input type="number" value={settings.bigship_package_breadth_cm || ""} onChange={(e) => update("bigship_package_breadth_cm", e.target.value)} placeholder="12" /></div>
                <div><Label>Height (cm)</Label><Input type="number" value={settings.bigship_package_height_cm || ""} onChange={(e) => update("bigship_package_height_cm", e.target.value)} placeholder="8" /></div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="social" className="space-y-4 mt-4">
          <Card>
            <CardHeader><CardTitle className="text-sm">Social Media Links</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div><Label>Instagram URL</Label><Input value={settings.instagram_url || ""} onChange={(e) => update("instagram_url", e.target.value)} placeholder="https://instagram.com/..." /></div>
              <div><Label>Facebook URL</Label><Input value={settings.facebook_url || ""} onChange={(e) => update("facebook_url", e.target.value)} placeholder="https://facebook.com/..." /></div>
              <div><Label>YouTube URL</Label><Input value={settings.youtube_url || ""} onChange={(e) => update("youtube_url", e.target.value)} placeholder="https://youtube.com/..." /></div>
              <div><Label>Twitter / X URL</Label><Input value={settings.twitter_url || ""} onChange={(e) => update("twitter_url", e.target.value)} placeholder="https://x.com/..." /></div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
};

export default AdminSettings;
