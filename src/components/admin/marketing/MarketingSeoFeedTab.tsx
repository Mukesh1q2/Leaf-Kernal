import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Download, RefreshCw, Save, AlertTriangle, CheckCircle2, Globe } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import {
  validateAndBuildFeed,
  generateGoogleMerchantXml,
  generateMetaCatalogCsv,
} from "@/lib/feedGenerator";
import { logAdminActivity } from "@/lib/adminActivityLog";

export function MarketingSeoFeedTab({
  canReadSeo,
  canEditSeo,
  canReadFeed,
  canEditFeed,
  gmcEnabled,
  metaFeedEnabled,
}: {
  canReadSeo: boolean;
  canEditSeo: boolean;
  canReadFeed: boolean;
  canEditFeed: boolean;
  gmcEnabled: boolean;
  metaFeedEnabled: boolean;
}) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [blogs, setBlogs] = useState<any[]>([]);

  const [siteTitle, setSiteTitle] = useState("");
  const [siteDesc, setSiteDesc] = useState("");
  const [siteOgImg, setSiteOgImg] = useState("");
  const [savingGlobal, setSavingGlobal] = useState(false);

  const [editingProdId, setEditingProdId] = useState<string | null>(null);
  const [prodSeoTitle, setProdSeoTitle] = useState("");
  const [prodSeoDesc, setProdSeoDesc] = useState("");
  const [syncingGmc, setSyncingGmc] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    const [{ data: prods }, { data: cats }, { data: blogRows }, { data: settingsRows }] = await Promise.all([
      supabase
        .from("products")
        .select("id, name, slug, short_description, description, price, original_price, stock_quantity, image_url, is_active, category_id, seo_title, seo_description, rating, review_count")
        .order("name"),
      supabase.from("categories").select("id, slug, is_active"),
      supabase.from("blog_posts").select("id, title, slug, excerpt, featured_image_alt, is_published").order("created_at", { ascending: false }).limit(25),
      supabase
        .from("site_settings")
        .select("key, value")
        .in("key", ["seo_default_title", "seo_default_description", "seo_default_image"]),
    ]);

    setProducts(prods || []);
    setCategories(cats || []);
    setBlogs(blogRows || []);
    const sMap = new Map((settingsRows || []).map((r: any) => [r.key, r.value]));
    setSiteTitle(sMap.get("seo_default_title") || "Leaf & Kernel | Pure Plant-Powered Ayurvedic Superfoods");
    setSiteDesc(sMap.get("seo_default_description") || "Clean, lab-tested botanical wellness formulated for modern daily nutrition.");
    setSiteOgImg(sMap.get("seo_default_image") || "");
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const catMap = new Map(categories.map((c) => [c.id, c]));
  const feedInput = products.map((p) => {
    const cat = p.category_id ? catMap.get(p.category_id) : null;
    return {
      ...p,
      category_slug: cat?.slug || null,
      category_is_active: cat ? cat.is_active !== false : true,
    };
  });
  const feedDiag = validateAndBuildFeed(feedInput);

  const saveGlobalSeo = async () => {
    if (!canEditSeo) return;
    setSavingGlobal(true);
    try {
      const upserts = [
        { key: "seo_default_title", value: siteTitle.trim() },
        { key: "seo_default_description", value: siteDesc.trim() },
        { key: "seo_default_image", value: siteOgImg.trim() },
      ];
      for (const row of upserts) {
        const { error } = await supabase.from("site_settings").upsert(row, { onConflict: "key" });
        if (error) throw error;
      }
      await logAdminActivity({
        action: "update",
        entityType: "seo_settings",
        entityId: "global",
        summary: "Updated default storefront SEO title, meta description & OG image",
      });
      toast({ title: "Storefront SEO Defaults Saved" });
    } catch (err: any) {
      toast({ title: "Save failed", description: err?.message, variant: "destructive" });
    } finally {
      setSavingGlobal(false);
    }
  };

  const saveProductSeo = async (id: string) => {
    if (!canEditSeo) return;
    const { error } = await supabase
      .from("products")
      .update({ seo_title: prodSeoTitle.trim() || null, seo_description: prodSeoDesc.trim() || null })
      .eq("id", id);
    if (error) {
      toast({ title: "Failed to update product SEO", description: error.message, variant: "destructive" });
      return;
    }
    await logAdminActivity({
      action: "update",
      entityType: "product_seo",
      entityId: id,
      summary: "Updated product SEO metadata",
    });
    setEditingProdId(null);
    toast({ title: "Product SEO Updated" });
    void loadAll();
  };

  const downloadGmcXml = () => {
    try {
      const xml = generateGoogleMerchantXml(feedDiag.validItems, canReadFeed && gmcEnabled);
      const blob = new Blob([xml], { type: "application/xml;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "leafandkernel-gmc-feed.xml";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast({ title: "Export blocked", description: err?.message, variant: "destructive" });
    }
  };

  const downloadMetaCsv = () => {
    try {
      const csv = generateMetaCatalogCsv(feedDiag.validItems, canReadFeed && metaFeedEnabled);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "leafandkernel-meta-catalog.csv";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast({ title: "Export blocked", description: err?.message, variant: "destructive" });
    }
  };

  const runServerFeedSync = async () => {
    if (!canEditFeed) return;
    setSyncingGmc(true);
    try {
      const { data, error } = await supabase.functions.invoke("marketing-ops", {
        body: { action: "sync_merchant_feed" },
      });
      if (error || data?.error) throw new Error(data?.error || error?.message);
      setSyncNote(data?.message || "Diagnostics updated.");
      toast({
        title: data?.gmc_api_connected ? "Merchant Feed Synced" : "Diagnostics Checked (API Not Connected)",
        description: data?.message,
      });
    } catch (err: any) {
      toast({ title: "Feed check failed", description: err?.message, variant: "destructive" });
    } finally {
      setSyncingGmc(false);
    }
  };

  return (
    <div className="space-y-6">
      {canReadSeo ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg font-heading flex items-center gap-2">
                <Globe className="h-5 w-5 text-primary" /> Global Storefront SEO &amp; Schema Policy
              </CardTitle>
              <CardDescription>
                Structured product schema automatically omits ratings (`aggregateRating`) unless real verified review count &gt; 0. No synthetic ratings are ever emitted.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <Label>Default Site Meta Title</Label>
                <Input value={siteTitle} onChange={(e) => setSiteTitle(e.target.value)} maxLength={70} />
              </div>
              <div>
                <Label>Default Meta Description</Label>
                <Textarea value={siteDesc} onChange={(e) => setSiteDesc(e.target.value)} rows={2} maxLength={160} />
              </div>
              <div>
                <Label>Default Social Sharing Image URL (OG / Twitter)</Label>
                <Input value={siteOgImg} onChange={(e) => setSiteOgImg(e.target.value)} placeholder="https://www.leafandkernel.com/..." />
              </div>
              {canEditSeo && (
                <Button onClick={saveGlobalSeo} disabled={savingGlobal}>
                  <Save className="h-4 w-4 mr-1.5" /> {savingGlobal ? "Saving..." : "Save Global SEO Defaults"}
                </Button>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base font-heading">Product SEO &amp; Verified Rating Schema Check</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead>SEO Title</TableHead>
                    <TableHead>Reviews Schema</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TableRow><TableCell colSpan={4} className="text-center py-6 text-xs text-muted-foreground">Loading...</TableCell></TableRow>
                  ) : (
                    products.map((p) => {
                      const isEditing = editingProdId === p.id;
                      return (
                        <TableRow key={p.id}>
                          <TableCell className="text-xs font-medium">
                            {p.name}
                            {!p.is_active && <Badge variant="secondary" className="ml-2 text-[10px]">Draft</Badge>}
                          </TableCell>
                          <TableCell className="text-xs max-w-md">
                            {isEditing ? (
                              <div className="space-y-2 py-1">
                                <Input
                                  value={prodSeoTitle}
                                  onChange={(e) => setProdSeoTitle(e.target.value)}
                                  maxLength={60}
                                  placeholder="SEO Title (60 chars)"
                                  className="h-8 text-xs"
                                />
                                <Input
                                  value={prodSeoDesc}
                                  onChange={(e) => setProdSeoDesc(e.target.value)}
                                  maxLength={160}
                                  placeholder="Meta Description (160 chars)"
                                  className="h-8 text-xs"
                                />
                              </div>
                            ) : (
                              <div>
                                <p className="truncate font-medium">{p.seo_title || p.name}</p>
                                <p className="truncate text-muted-foreground">{p.seo_description || p.short_description || "Using product summary"}</p>
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            {Number(p.review_count || 0) > 0 ? (
                              <Badge className="bg-green-100 text-green-800 border-0 text-[10px]">
                                Verified ({p.review_count} reviews)
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-[10px]">Omitted (0 reviews)</Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {canEditSeo && (
                              isEditing ? (
                                <div className="flex justify-end gap-1">
                                  <Button size="sm" className="h-7 text-xs" onClick={() => saveProductSeo(p.id)}>Save</Button>
                                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditingProdId(null)}>Cancel</Button>
                                </div>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-xs"
                                  onClick={() => {
                                    setEditingProdId(p.id);
                                    setProdSeoTitle(p.seo_title || p.name || "");
                                    setProdSeoDesc(p.seo_description || p.short_description || "");
                                  }}
                                >
                                  Edit SEO
                                </Button>
                              )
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

          <Card>
            <CardHeader>
              <CardTitle className="text-base font-heading">Blog SEO Summary ({blogs.length})</CardTitle>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Post</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>SEO Title / Excerpt</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {blogs.length === 0 ? (
                    <TableRow><TableCell colSpan={3} className="text-center py-4 text-xs text-muted-foreground">No blog articles yet.</TableCell></TableRow>
                  ) : (
                    blogs.map((b) => (
                      <TableRow key={b.id}>
                        <TableCell className="text-xs font-medium">{b.title}</TableCell>
                        <TableCell><Badge variant={b.is_published ? "default" : "secondary"} className="text-[10px]">{b.is_published ? "Published" : "Draft"}</Badge></TableCell>
                        <TableCell className="text-xs text-muted-foreground truncate max-w-md">{b.excerpt || b.featured_image_alt || b.title}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      ) : null}

      {canReadFeed ? (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-lg font-heading">Google Merchant Center &amp; Meta Product Feed</CardTitle>
                <CardDescription>
                  Includes active products with prices, INR shipping &amp; return metadata. Only claim a product is listed on Google Shopping after Merchant API confirms approval.
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                {canEditFeed && (
                  <Button size="sm" variant="outline" onClick={runServerFeedSync} disabled={syncingGmc}>
                    <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${syncingGmc ? "animate-spin" : ""}`} /> Sync &amp; Verify GMC
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={downloadGmcXml} disabled={!gmcEnabled}>
                  <Download className="h-3.5 w-3.5 mr-1.5" /> GMC XML
                </Button>
                <Button size="sm" variant="outline" onClick={downloadMetaCsv} disabled={!metaFeedEnabled}>
                  <Download className="h-3.5 w-3.5 mr-1.5" /> Meta CSV
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-3 text-xs">
              <Badge className="bg-green-100 text-green-800 border-0">
                <CheckCircle2 className="h-3 w-3 mr-1" /> {feedDiag.totalValid} Eligible for Feed
              </Badge>
              <Badge variant="outline">
                {feedDiag.totalExcluded} Excluded / Needs Attention
              </Badge>
            </div>

            {syncNote && (
              <div className="p-3 rounded-lg bg-muted border text-xs text-foreground">{syncNote}</div>
            )}

            {feedDiag.errors.length > 0 && (
              <div className="rounded-lg border p-3 space-y-2">
                <p className="text-xs font-semibold flex items-center gap-1.5 text-amber-800">
                  <AlertTriangle className="h-4 w-4" /> Feed Exclusion Diagnostics (Plain Language)
                </p>
                <div className="space-y-1.5 text-xs">
                  {feedDiag.errors.map((e) => (
                    <div key={e.productId} className="p-2 rounded bg-muted/50">
                      <span className="font-semibold">{e.productName}: </span>
                      <span className="text-muted-foreground">{e.issues.join(" ")}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
