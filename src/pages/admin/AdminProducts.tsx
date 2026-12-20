import { useEffect, useState, lazy, Suspense, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import ImageUpload from "@/components/admin/ImageUpload";
import MultiImageUpload from "@/components/admin/MultiImageUpload";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Plus, Pencil, Trash2, ImagePlus, Search, Download, History, Loader2, ExternalLink, AlertTriangle, Archive, ShieldAlert } from "lucide-react";
import { saveRevision } from "@/lib/revisions";
import { RevisionHistoryDialog } from "@/components/admin/RevisionHistoryDialog";
import { validateProductPricing, parseProductStockQuantity, validateSlug, generateSlug } from "@/lib/cmsValidation";
import { generateSafeCsv } from "@/lib/adminReports";
import { logAdminActivity } from "@/lib/adminActivityLog";
import { AdminErrorBanner, AdminTableLoadingRows, AdminPaginationBar } from "@/components/admin/AdminListStatus";
import ProductImage from "@/components/ProductImage";
import { useCmsAuth } from "@/components/admin/AdminLayout";
import { getFeatureFlags, type FeatureFlag, type FeatureKey } from "@/lib/featureFlags";
import { canPerformMarketingAction, type ProductReferenceReport } from "@/lib/marketingAccess";
import { useAuth } from "@/contexts/AuthContext";

const RichTextEditor = lazy(() => import("@/components/RichTextEditor"));
const PRODUCTS_PAGE_SIZE = 25;

interface Product {
  id: string;
  name: string;
  slug: string;
  price: number;
  original_price: number | null;
  image_url: string | null;
  is_active: boolean | null;
  is_featured: boolean | null;
  is_archived?: boolean | null;
  archived_at?: string | null;
  archive_reason?: string | null;
  stock_quantity: number | null;
  short_description: string | null;
  description: string | null;
  badge: string | null;
  ingredients: string | null;
  how_to_use: string | null;
  benefits: string | null;
  category_id: string | null;
  gallery_urls?: string[] | null;
  seo_title?: string | null;
  seo_description?: string | null;
  weight_grams?: number | null;
  length_cm?: number | null;
  width_cm?: number | null;
  height_cm?: number | null;
  return_policy_override?: string | null;
  return_policy_override_effective_date?: string | null;
}

const emptyForm = {
  name: "", slug: "", price: "", original_price: "", short_description: "", description: "",
  stock_quantity: "100", is_active: true, is_featured: false, badge: "",
  ingredients: "", how_to_use: "", benefits: "", category_id: "",
  image_url: "", gallery_urls: [] as string[], seo_title: "", seo_description: "",
  weight_grams: "200", length_cm: "20", width_cm: "10", height_cm: "15",
  return_policy_override: "", return_policy_override_effective_date: "",
};

const AdminProducts = () => {
  const { user } = useAuth();
  const { isMaster, marketingAccess } = useCmsAuth();
  const [featureFlags, setFeatureFlags] = useState<Record<FeatureKey, FeatureFlag> | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [healthConcerns, setHealthConcerns] = useState<any[]>([]);
  const [selectedConcernIds, setSelectedConcernIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [saving, setSaving] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [genLoading, setGenLoading] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState<{
    open: boolean;
    loadingRefs: boolean;
    product: Product | null;
    report: ProductReferenceReport | null;
    confirmName: string;
    reason: string;
    approvedRequestId: string | null;
    pendingApproval: boolean;
  }>({
    open: false,
    loadingRefs: false,
    product: null,
    report: null,
    confirmName: "",
    reason: "",
    approvedRequestId: null,
    pendingApproval: false,
  });
  const { toast } = useToast();

  useEffect(() => {
    void getFeatureFlags(true).then(setFeatureFlags);
  }, []);

  const flagRecord = (featureFlags || {}) as Record<string, { is_enabled?: boolean }>;
  const canDeleteProductFeature = canPerformMarketingAction({
    access: marketingAccess,
    capability: "master_product_deletion",
    action: "delete",
    flags: flagRecord,
  });
  const canRequestDeleteApproval = canPerformMarketingAction({
    access: marketingAccess,
    capability: "master_product_deletion",
    action: "submit_for_review",
    flags: flagRecord,
  });

  const toggleSelectAll = (filteredProds: Product[]) => {
    if (selectedIds.size === filteredProds.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredProds.map((p) => p.id)));
    }
  };

  const toggleSelectOne = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const handleBulkStatus = async (isActive: boolean) => {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    const { error } = await supabase.from("products").update({ is_active: isActive }).in("id", ids);
    if (error) {
      toast({ title: "Failed to update status", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: `Updated status for ${ids.length} products` });
    await logAdminActivity({
      action: "status_change",
      entityType: "product",
      summary: `Bulk set ${ids.length} product(s) to ${isActive ? "Active" : "Draft"}`,
      details: { count: ids.length, is_active: isActive },
    });
    setSelectedIds(new Set());
    fetchProducts();
  };

  const fetchProducts = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [{ data: prods, error: pErr }, { data: cats, error: cErr }, { data: concerns }] = await Promise.all([
        supabase
          .from("products")
          .select("id, name, slug, price, original_price, stock_quantity, is_active, is_featured, badge, category_id, image_url, created_at, weight_grams, length_cm, width_cm, height_cm")
          .order("created_at", { ascending: false }),
        supabase.from("categories").select("id, name, slug").order("sort_order"),
        supabase.from("health_concerns").select("id, name, is_active").order("sort_order"),
      ]);
      if (pErr) {
        setLoadError(pErr.message || "Failed to load products");
        toast({ title: "Failed to load products", description: pErr.message, variant: "destructive" });
      }
      if (cErr) toast({ title: "Failed to load categories", description: cErr.message, variant: "destructive" });
      setProducts((prods as Product[]) || []);
      setCategories(cats || []);
      setHealthConcerns(concerns || []);
    } catch (err: any) {
      setLoadError(err?.message || "Failed to load products");
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void fetchProducts();
  }, [fetchProducts]);

  const openNew = () => {
    setEditId(null);
    setForm(emptyForm);
    setSelectedConcernIds([]);
    setDialogOpen(true);
  };

  const openEdit = async (p: Product) => {
    setEditId(p.id);
    setForm({
      name: p.name, slug: p.slug, price: String(p.price),
      original_price: p.original_price ? String(p.original_price) : "",
      short_description: p.short_description || "", description: p.description || "",
      stock_quantity: String(p.stock_quantity ?? 0),
      is_active: p.is_active ?? true, is_featured: p.is_featured ?? false,
      badge: p.badge || "",
      ingredients: p.ingredients || "", how_to_use: p.how_to_use || "",
      benefits: p.benefits || "", category_id: p.category_id || "",
      image_url: p.image_url || "", gallery_urls: p.gallery_urls || [],
      seo_title: p.seo_title || "", seo_description: p.seo_description || "",
      weight_grams: String(p.weight_grams ?? 200),
      length_cm: String(p.length_cm ?? 20),
      width_cm: String(p.width_cm ?? 10),
      height_cm: String(p.height_cm ?? 15),
      return_policy_override: p.return_policy_override || "",
      return_policy_override_effective_date: p.return_policy_override_effective_date || "",
    });
    setDialogOpen(true);

    const [{ data: fullProduct }, { data: phc }] = await Promise.all([
      supabase.from("products").select("*").eq("id", p.id).maybeSingle(),
      supabase.from("product_health_concerns").select("concern_id").eq("product_id", p.id),
    ]);
    if (fullProduct) {
      setForm({
        name: fullProduct.name,
        slug: fullProduct.slug,
        price: String(fullProduct.price),
        original_price: fullProduct.original_price ? String(fullProduct.original_price) : "",
        short_description: fullProduct.short_description || "",
        description: fullProduct.description || "",
        stock_quantity: String(fullProduct.stock_quantity ?? 0),
        is_active: fullProduct.is_active ?? true,
        is_featured: fullProduct.is_featured ?? false,
        badge: fullProduct.badge || "",
        ingredients: fullProduct.ingredients || "",
        how_to_use: fullProduct.how_to_use || "",
        benefits: fullProduct.benefits || "",
        category_id: fullProduct.category_id || "",
        image_url: fullProduct.image_url || "",
        gallery_urls: fullProduct.gallery_urls || [],
        seo_title: fullProduct.seo_title || "",
        seo_description: fullProduct.seo_description || "",
        weight_grams: String((fullProduct as any).weight_grams ?? 200),
        length_cm: String((fullProduct as any).length_cm ?? 20),
        width_cm: String((fullProduct as any).width_cm ?? 10),
        height_cm: String((fullProduct as any).height_cm ?? 15),
        return_policy_override: (fullProduct as any).return_policy_override || "",
        return_policy_override_effective_date: (fullProduct as any).return_policy_override_effective_date || "",
      });
    }
    setSelectedConcernIds((phc || []).map((row: any) => row.concern_id));
  };

  const save = async () => {
    if (!form.name.trim()) {
      toast({ title: "Name required", description: "Please enter a product name.", variant: "destructive" });
      return;
    }
    const priceNum = parseFloat(form.price);
    const origPriceNum = form.original_price ? parseFloat(form.original_price) : null;
    const priceValidation = validateProductPricing(priceNum, origPriceNum);
    if (!priceValidation.valid) {
      toast({ title: "Invalid price", description: priceValidation.error, variant: "destructive" });
      return;
    }
    const stockQty = parseProductStockQuantity(form.stock_quantity);

    const slugToTest = form.slug.trim() ? generateSlug(form.slug) : generateSlug(form.name);
    const slugValidation = validateSlug(slugToTest);
    if (!slugValidation.valid) {
      toast({ title: "Invalid slug", description: slugValidation.error, variant: "destructive" });
      return;
    }
    const slug = slugToTest;

    setSaving(true);
    const payload: any = {
      name: form.name.trim(),
      slug,
      price: priceNum,
      original_price: origPriceNum,
      short_description: form.short_description?.trim() || null,
      description: form.description?.trim() || null,
      stock_quantity: stockQty,
      is_active: form.is_active,
      is_featured: form.is_featured,
      badge: form.badge?.trim() || null,
      ingredients: form.ingredients?.trim() || null,
      how_to_use: form.how_to_use?.trim() || null,
      benefits: form.benefits?.trim() || null,
      category_id: form.category_id || null,
      image_url: form.image_url?.trim() || null,
      gallery_urls: form.gallery_urls || [],
      seo_title: form.seo_title?.trim() || null,
      seo_description: form.seo_description?.trim() || null,
      weight_grams: Math.max(10, Math.round(Number(form.weight_grams) || 200)),
      length_cm: Math.max(1, Number(form.length_cm) || 15),
      width_cm: Math.max(1, Number(form.width_cm) || 12),
      height_cm: Math.max(1, Number(form.height_cm) || 8),
      return_policy_override: form.return_policy_override?.trim() || null,
      return_policy_override_effective_date: form.return_policy_override_effective_date?.trim() || null,
    };

    let targetProductId = editId;
    if (editId) {
      const { error } = await supabase.from("products").update(payload).eq("id", editId);
      if (error) {
        setSaving(false);
        toast({ title: "Failed to update product", description: error.message, variant: "destructive" });
        return;
      }
      saveRevision("product", editId, payload.name, payload);
      await logAdminActivity({
        action: "update",
        entityType: "product",
        entityId: editId,
        summary: `Updated product "${payload.name}"`,
        after: { name: payload.name, price: payload.price, stock_quantity: payload.stock_quantity, is_active: payload.is_active },
      });
      toast({ title: "Product updated successfully" });
    } else {
      const { data, error } = await supabase.from("products").insert(payload).select().single();
      if (error) {
        setSaving(false);
        toast({ title: "Failed to create product", description: error.message, variant: "destructive" });
        return;
      }
      if (data) {
        targetProductId = data.id;
        saveRevision("product", data.id, payload.name, payload);
        await logAdminActivity({
          action: "create",
          entityType: "product",
          entityId: data.id,
          summary: `Created product "${payload.name}"`,
          after: { name: payload.name, price: payload.price, stock_quantity: payload.stock_quantity, is_active: payload.is_active },
        });
      }
      toast({ title: "Product created successfully" });
    }

    if (targetProductId) {
      await supabase.from("product_health_concerns").delete().eq("product_id", targetProductId);
      if (selectedConcernIds.length > 0) {
        await supabase.from("product_health_concerns").insert(
          selectedConcernIds.map((cid) => ({ product_id: targetProductId!, concern_id: cid }))
        );
      }
    }

    setSaving(false);
    setDialogOpen(false);
    fetchProducts();
  };

  const promptDeleteProduct = async (product: Product) => {
    if (!isMaster && !canDeleteProductFeature && !canRequestDeleteApproval) {
      toast({
        title: "Master Admin Only",
        description: "Individual product deletion is disabled in Feature Controls or restricted to Master Admin.",
        variant: "destructive",
      });
      return;
    }

    setDeleteDialog({
      open: true,
      loadingRefs: true,
      product,
      report: null,
      confirmName: "",
      reason: "",
      approvedRequestId: null,
      pendingApproval: false,
    });

    try {
      const [{ data: rpcReport, error: rpcErr }, { data: reqRows }] = await Promise.all([
        (supabase.rpc as any)("check_product_references", { p_product_id: product.id }),
        !isMaster && user?.id
          ? supabase
              .from("marketing_approval_requests" as any)
              .select("id, status, reviewed_by, requested_by")
              .eq("request_type", "product_delete")
              .eq("entity_id", product.id)
              .eq("requested_by", user.id)
              .order("created_at", { ascending: false })
              .limit(5)
          : Promise.resolve({ data: [] }),
      ]);

      let report: ProductReferenceReport;
      if (!rpcErr && rpcReport) {
        const rawRefs = (rpcReport as any).references || {};
        const orderCount = Number(rawRefs.order_items_total ?? rawRefs.order_items ?? 0);
        const reviewCount = Number(rawRefs.reviews ?? rawRefs.product_reviews ?? 0);
        const movementCount = Number(rawRefs.stock_movements ?? rawRefs.inventory_movements ?? 0);
        report = {
          product_id: (rpcReport as any).product?.id || product.id,
          name: (rpcReport as any).product?.name || product.name,
          slug: (rpcReport as any).product?.slug || product.slug,
          is_active: Boolean((rpcReport as any).product?.is_active ?? product.is_active),
          is_archived: Boolean((rpcReport as any).product?.is_archived ?? product.is_archived),
          stock_quantity: Number((rpcReport as any).product?.stock_quantity ?? product.stock_quantity ?? 0),
          references: {
            order_items: orderCount,
            order_items_total: orderCount,
            bundle_items: Number(rawRefs.bundle_items ?? 0),
            product_reviews: reviewCount,
            reviews: reviewCount,
            subscriptions: Number(rawRefs.subscriptions ?? 0),
            marketing_campaigns: Number(rawRefs.marketing_campaigns ?? 0),
            stock_movements: movementCount,
            inventory_movements: movementCount,
          },
          can_permanent_delete: Boolean((rpcReport as any).can_permanent_delete),
          blocking_reason: (rpcReport as any).blocking_reason || null,
        };
      } else {
        // Fallback count using canonical tables (reviews & stock_movements)
        const [{ count: oi }, { count: bi }, { count: pr }, { count: sm }, { count: sub }, { count: mc }] =
          await Promise.all([
            supabase.from("order_items").select("*", { count: "exact", head: true }).eq("product_id", product.id),
            supabase.from("bundle_items").select("*", { count: "exact", head: true }).eq("product_id", product.id),
            supabase.from("reviews").select("*", { count: "exact", head: true }).eq("product_id", product.id),
            supabase.from("stock_movements").select("*", { count: "exact", head: true }).eq("product_id", product.id),
            supabase.from("subscriptions").select("*", { count: "exact", head: true }).eq("product_id", product.id),
            (supabase.from("marketing_campaigns" as any) as any).select("*", { count: "exact", head: true }).eq("product_id", product.id),
          ]);
        const hasRefs = (oi || 0) > 0 || (bi || 0) > 0 || (pr || 0) > 0 || (sm || 0) > 0 || (sub || 0) > 0 || (mc || 0) > 0;
        report = {
          product_id: product.id,
          name: product.name,
          slug: product.slug,
          is_active: Boolean(product.is_active),
          is_archived: Boolean(product.is_archived),
          stock_quantity: Number(product.stock_quantity ?? 0),
          references: {
            order_items: oi || 0,
            order_items_total: oi || 0,
            bundle_items: bi || 0,
            product_reviews: pr || 0,
            reviews: pr || 0,
            subscriptions: sub || 0,
            marketing_campaigns: mc || 0,
            stock_movements: sm || 0,
            inventory_movements: sm || 0,
          },
          can_permanent_delete: !hasRefs,
          blocking_reason: hasRefs
            ? "Referenced by existing orders, bundles, reviews, subscriptions, campaigns, or immutable stock movements. Permanent delete is blocked; use Safe Archive / Deactivate."
            : null,
        };
      }

      const appList = (reqRows as any[]) || [];
      const approved = appList.find(
        (r) => r.status === "approved" && r.reviewed_by && r.reviewed_by !== r.requested_by
      );
      const pending = appList.some((r) => r.status === "pending");

      setDeleteDialog((prev) => ({
        ...prev,
        loadingRefs: false,
        report,
        approvedRequestId: approved?.id || null,
        pendingApproval: pending,
      }));
    } catch (err: any) {
      setDeleteDialog((prev) => ({ ...prev, loadingRefs: false }));
      toast({ title: "Dependency Check Failed", description: err?.message, variant: "destructive" });
    }
  };

  const requestProductDeleteApproval = async () => {
    if (!deleteDialog.product) return;
    setIsDeleting(true);
    try {
      const mode = deleteDialog.report?.can_permanent_delete ? "delete" : "archive";
      const { error } = await (supabase.rpc as any)("submit_marketing_approval", {
        p_request_type: "product_delete",
        p_entity_type: "product",
        p_entity_id: deleteDialog.product.id,
        p_entity_label: deleteDialog.product.name,
        p_payload: {
          mode,
          references: deleteDialog.report?.references || {},
        },
        p_reason: deleteDialog.reason.trim() || `Requested safe ${mode} of "${deleteDialog.product.name}"`,
      });
      if (error) throw error;
      toast({ title: "Submitted for Master Admin Review" });
      setDeleteDialog((prev) => ({ ...prev, pendingApproval: true }));
    } catch (err: any) {
      toast({ title: "Approval Request Failed", description: err?.message, variant: "destructive" });
    } finally {
      setIsDeleting(false);
    }
  };

  const executeProductAction = async (mode: "archive" | "delete") => {
    const product = deleteDialog.product;
    if (!product) return;
    if (deleteDialog.confirmName.trim() !== product.name.trim()) {
      toast({
        title: "Name Confirmation Required",
        description: `Type the exact product name "${product.name}" before proceeding.`,
        variant: "destructive",
      });
      return;
    }

    setIsDeleting(true);
    try {
      const { data, error } = await (supabase.rpc as any)("delete_or_archive_product_atomic", {
        p_product_id: product.id,
        p_mode: mode,
        p_confirm_name: deleteDialog.confirmName.trim(),
        p_reason: deleteDialog.reason.trim() || null,
        p_approval_request_id: isMaster ? null : deleteDialog.approvedRequestId,
      });

      if (error) {
        throw error;
      }

      toast({
        title: data?.mode === "delete" ? "Product Permanently Deleted" : "Product Archived (Moved to Draft)",
        description:
          data?.mode === "delete"
            ? `"${product.name}" was permanently removed and recorded in the Activity Log.`
            : `"${product.name}" has been deactivated so order & bundle history remains intact.`,
      });
      setDeleteDialog((prev) => ({ ...prev, open: false }));
      fetchProducts();
    } catch (err: any) {
      toast({
        title: mode === "delete" ? "Permanent Delete Blocked" : "Archive Failed",
        description: err?.message || "Could not complete action.",
        variant: "destructive",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const generateImage = async (product: Product) => {
    setGenLoading(product.id);
    try {
      const { data, error } = await supabase.functions.invoke("generate-product-image", {
        body: { productId: product.id, productName: product.name, description: product.short_description || product.description || "" },
      });
      if (error) throw error;
      toast({ title: "Image generated!", description: "Product image has been updated." });
      fetchProducts();
    } catch (e: any) {
      toast({ title: "Image generation failed", description: e.message, variant: "destructive" });
    } finally {
      setGenLoading(null);
    }
  };

  const exportCSV = () => {
    const csv = generateSafeCsv(
      ["Name", "Slug", "Price", "Original Price", "Stock", "Status", "Category"],
      products.map((p) => [
        p.name,
        p.slug,
        p.price,
        p.original_price ?? "",
        p.stock_quantity ?? 0,
        p.is_archived ? "Archived" : p.is_active ? "Active" : "Draft",
        categories.find((c) => c.id === p.category_id)?.name || "",
      ])
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "products.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  let filtered = products;
  if (search) filtered = filtered.filter(p => p.name.toLowerCase().includes(search.toLowerCase()) || p.slug.includes(search.toLowerCase()));
  if (statusFilter === "active") filtered = filtered.filter(p => p.is_active && !p.is_archived);
  if (statusFilter === "draft") filtered = filtered.filter(p => !p.is_active && !p.is_archived);
  if (statusFilter === "archived") filtered = filtered.filter(p => Boolean(p.is_archived));
  if (statusFilter === "low") filtered = filtered.filter(p => !p.is_archived && (p.stock_quantity || 0) < 10);

  const pagedProducts = filtered.slice(page * PRODUCTS_PAGE_SIZE, (page + 1) * PRODUCTS_PAGE_SIZE);

  const getStockStatus = (qty: number | null) => {
    const q = qty ?? 0;
    if (q === 0) return { label: "Out of Stock", cls: "bg-red-100 text-red-800" };
    if (q < 10) return { label: "Low Stock", cls: "bg-yellow-100 text-yellow-800" };
    return { label: "In Stock", cls: "bg-green-100 text-green-800" };
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-heading font-bold text-foreground">Individual Products</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Create single-SKU sellable products here. For multi-product combos &amp; value packs, use{" "}
            <a href="/admin/bundles" className="text-secondary underline font-medium">Admin → Bundles</a>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={exportCSV}><Download className="mr-1 h-4 w-4" /> Export</Button>
          <Button onClick={openNew}><Plus className="mr-2 h-4 w-4" /> Add Product</Button>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder="Search products..." className="pl-10" />
        </div>
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(0); }}>
          <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Products</SelectItem>
            <SelectItem value="active">Active</SelectItem>
            <SelectItem value="draft">Draft</SelectItem>
            <SelectItem value="archived">Archived</SelectItem>
            <SelectItem value="low">Low Stock</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loadError && <AdminErrorBanner message={loadError} onRetry={fetchProducts} />}

      {/* Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div className="bg-primary/10 border border-primary/20 rounded-lg p-3 flex items-center justify-between animate-fade-in">
          <span className="text-sm font-medium text-primary">
            {selectedIds.size} product(s) selected
          </span>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => handleBulkStatus(true)}>Bulk Publish</Button>
            <Button size="sm" variant="outline" onClick={() => handleBulkStatus(false)}>Bulk Draft</Button>
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>Clear</Button>
          </div>
        </div>
      )}

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <input
                    type="checkbox"
                    checked={filtered.length > 0 && selectedIds.size === filtered.length}
                    onChange={() => toggleSelectAll(filtered)}
                    className="rounded accent-primary cursor-pointer"
                  />
                </TableHead>
                <TableHead>Image</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Price</TableHead>
                <TableHead>Stock</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Stock Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <AdminTableLoadingRows colSpan={8} />
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    No products found.
                  </TableCell>
                </TableRow>
              ) : pagedProducts.map((p) => {
                const ss = getStockStatus(p.stock_quantity);
                const isSelected = selectedIds.has(p.id);
                return (
                  <TableRow key={p.id} className={isSelected ? "bg-muted/50" : ""}>
                    <TableCell>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectOne(p.id)}
                        className="rounded accent-primary cursor-pointer"
                      />
                    </TableCell>
                    <TableCell>
                      <div className="w-10 h-10 rounded bg-muted overflow-hidden">
                        <ProductImage src={p.image_url} slug={p.slug} name={p.name} className="w-full h-full object-cover" />
                      </div>
                    </TableCell>
                    <TableCell>
                      <div>
                        <span className="font-medium">{p.name}</span>
                        {p.badge && <span className="ml-2 text-xs bg-secondary/20 text-secondary px-1.5 py-0.5 rounded">{p.badge}</span>}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div>
                        <span className="font-semibold">₹{p.price}</span>
                        {p.original_price && <span className="text-xs text-muted-foreground line-through ml-1">₹{p.original_price}</span>}
                      </div>
                    </TableCell>
                    <TableCell>{p.stock_quantity}</TableCell>
                    <TableCell>
                      {p.is_archived ? (
                        <span
                          className="text-xs font-medium px-2 py-1 rounded-full bg-amber-100 text-amber-900"
                          title={p.archive_reason ? `Archived: ${p.archive_reason}` : "Archived (history preserved)"}
                        >
                          Archived
                        </span>
                      ) : (
                        <span className={`text-xs font-medium px-2 py-1 rounded-full ${p.is_active ? "bg-green-100 text-green-800" : "bg-muted text-muted-foreground"}`}>
                          {p.is_active ? "Active" : "Draft"}
                        </span>
                      )}
                    </TableCell>
                    <TableCell><span className={`text-xs font-medium px-2 py-1 rounded-full ${ss.cls}`}>{ss.label}</span></TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <a
                          href={`/product/${p.slug}?preview=true`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Preview product page"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted text-muted-foreground hover:text-foreground"
                        >
                          <ExternalLink className="h-4 w-4" />
                        </a>
                        <Button variant="ghost" size="icon" onClick={() => generateImage(p)} disabled={genLoading === p.id} title="Generate AI Image">
                          <ImagePlus className={`h-4 w-4 ${genLoading === p.id ? "animate-pulse" : ""}`} />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => openEdit(p)}><Pencil className="h-4 w-4" /></Button>
                        {(isMaster || canDeleteProductFeature || canRequestDeleteApproval) && (
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => promptDeleteProduct(p)}
                            title="Safe Archive or Master Admin Delete"
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <AdminPaginationBar
            page={page}
            pageSize={PRODUCTS_PAGE_SIZE}
            totalCount={filtered.length}
            onPageChange={setPage}
            loading={loading}
          />
        </CardContent>
      </Card>

      {/* Multi-tab Product Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader className="flex flex-row items-center justify-between">
            <DialogTitle>{editId ? "Edit Product" : "New Product"}</DialogTitle>
            {editId && (
              <Button type="button" variant="outline" size="sm" onClick={() => setHistoryOpen(true)} className="gap-1 text-xs">
                <History className="h-3.5 w-3.5" /> Revisions
              </Button>
            )}
          </DialogHeader>
          <Tabs defaultValue="basic">
            <TabsList className="w-full grid grid-cols-5">
              <TabsTrigger value="basic">Basic</TabsTrigger>
              <TabsTrigger value="pricing">Pricing</TabsTrigger>
              <TabsTrigger value="details">Details</TabsTrigger>
              <TabsTrigger value="inventory">Inventory</TabsTrigger>
              <TabsTrigger value="seo">SEO</TabsTrigger>
            </TabsList>

            <TabsContent value="basic" className="space-y-4 mt-4">
              <div><Label>Product Name *</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div><Label>Slug</Label><Input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="auto-generated if blank" /></div>
              <div>
                <Label>Category</Label>
                <Select value={form.category_id} onValueChange={(v) => setForm({ ...form, category_id: v })}>
                  <SelectTrigger><SelectValue placeholder="Select category" /></SelectTrigger>
                  <SelectContent>
                    {categories
                      .filter((c) => c.slug !== "bundles")
                      .map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
              {healthConcerns.length > 0 && (
                <div>
                  <Label>Health Concerns</Label>
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    {healthConcerns
                      .filter((hc) => hc.is_active !== false || selectedConcernIds.includes(hc.id))
                      .map((hc) => {
                        const active = selectedConcernIds.includes(hc.id);
                        return (
                          <button
                            key={hc.id}
                            type="button"
                            onClick={() =>
                              setSelectedConcernIds((prev) =>
                                active ? prev.filter((id) => id !== hc.id) : [...prev, hc.id]
                              )
                            }
                            className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                              active
                                ? "bg-primary text-primary-foreground border-primary"
                                : "bg-background text-foreground border-border hover:bg-muted"
                            }`}
                          >
                            {hc.name}
                            {hc.is_active === false ? " (Inactive)" : ""}
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}
              <div>
                <Label>Short Description</Label>
                <Textarea value={form.short_description} onChange={(e) => setForm({ ...form, short_description: e.target.value })} rows={2} maxLength={160} />
                <p className="text-xs text-muted-foreground mt-1">{form.short_description.length}/160</p>
              </div>
              <div>
                <Label>Full Description</Label>
                <Suspense fallback={<div className="h-32 rounded-md border border-border bg-muted/40 animate-pulse" />}>
                  <RichTextEditor content={form.description} onChange={(html) => setForm({ ...form, description: html })} placeholder="Detailed product description..." />
                </Suspense>
              </div>
              <div><Label>Badge</Label><Input value={form.badge} onChange={(e) => setForm({ ...form, badge: e.target.value })} placeholder="e.g. Best Seller, New" /></div>
              <div>
                <Label>Main Product Image (Cover)</Label>
                <ImageUpload value={form.image_url} onChange={(url) => setForm({ ...form, image_url: url })} />
              </div>
              <div>
                <Label>Gallery Images (4–6+ angles, ingredients, packaging)</Label>
                <MultiImageUpload values={form.gallery_urls} onChange={(urls) => setForm({ ...form, gallery_urls: urls })} max={10} />
              </div>
            </TabsContent>

            <TabsContent value="pricing" className="space-y-4 mt-4">
              <div className="grid grid-cols-2 gap-4">
                <div><Label>Price (₹) *</Label><Input type="number" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></div>
                <div><Label>Compare-at Price</Label><Input type="number" value={form.original_price} onChange={(e) => setForm({ ...form, original_price: e.target.value })} /></div>
              </div>
              {form.price && form.original_price && parseFloat(form.original_price) > parseFloat(form.price) && (
                <p className="text-sm text-secondary font-medium">
                  Discount: {Math.round((1 - parseFloat(form.price) / parseFloat(form.original_price)) * 100)}% off
                </p>
              )}
              <div className="flex items-center gap-6">
                <label className="flex items-center gap-2 text-sm"><Switch checked={form.is_featured} onCheckedChange={(v) => setForm({ ...form, is_featured: v })} /> Featured Product</label>
              </div>
            </TabsContent>

            <TabsContent value="details" className="space-y-4 mt-4">
              <div><Label>Ingredients</Label><Textarea value={form.ingredients} onChange={(e) => setForm({ ...form, ingredients: e.target.value })} rows={3} /></div>
              <div><Label>How to Use</Label><Textarea value={form.how_to_use} onChange={(e) => setForm({ ...form, how_to_use: e.target.value })} rows={3} /></div>
            <div>
              <Label>Benefits</Label>
              <Suspense fallback={<div className="h-28 rounded-md border border-border bg-muted/40 animate-pulse" />}>
                <RichTextEditor content={form.benefits} onChange={(html) => setForm({ ...form, benefits: html })} placeholder="List product benefits..." />
              </Suspense>
            </div>
            <div className="pt-3 border-t space-y-3">
              <div>
                <Label>Return Policy Override (Optional)</Label>
                <p className="text-[11px] text-muted-foreground mb-1">
                  Leave blank to use the storewide default return policy configured in Admin → Settings.
                </p>
                <Textarea
                  value={form.return_policy_override}
                  onChange={(e) => setForm({ ...form, return_policy_override: e.target.value })}
                  rows={3}
                  placeholder="Optional product-specific return/replacement note or HTML..."
                />
              </div>
              <div>
                <Label>Override Effective Date (Optional)</Label>
                <Input
                  type="date"
                  value={form.return_policy_override_effective_date}
                  onChange={(e) => setForm({ ...form, return_policy_override_effective_date: e.target.value })}
                />
              </div>
            </div>
            </TabsContent>

            <TabsContent value="inventory" className="space-y-4 mt-4">
              <div><Label>Stock Quantity</Label><Input type="number" value={form.stock_quantity} onChange={(e) => setForm({ ...form, stock_quantity: e.target.value })} /></div>
              <div className="pt-2 border-t space-y-3">
                <div>
                  <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Shipping Dimensions &amp; Weight (Bigship / Ekart)</Label>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <Label>Weight (g)</Label>
                    <Input type="number" min={10} value={form.weight_grams} onChange={(e) => setForm({ ...form, weight_grams: e.target.value })} placeholder="200" />
                  </div>
                  <div>
                    <Label>Length (cm)</Label>
                    <Input type="number" min={1} step="0.5" value={form.length_cm} onChange={(e) => setForm({ ...form, length_cm: e.target.value })} placeholder="20" />
                  </div>
                  <div>
                    <Label>Width (cm)</Label>
                    <Input type="number" min={1} step="0.5" value={form.width_cm} onChange={(e) => setForm({ ...form, width_cm: e.target.value })} placeholder="10" />
                  </div>
                  <div>
                    <Label>Height (cm)</Label>
                    <Input type="number" min={1} step="0.5" value={form.height_cm} onChange={(e) => setForm({ ...form, height_cm: e.target.value })} placeholder="15" />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">Used automatically when booking Bigship shipments so each order gets exact parcel dimensions and weight.</p>
              </div>
              <div className="flex items-center gap-6">
                <label className="flex items-center gap-2 text-sm"><Switch checked={form.is_active} onCheckedChange={(v) => setForm({ ...form, is_active: v })} /> Active (visible to customers)</label>
              </div>
            </TabsContent>

            <TabsContent value="seo" className="space-y-4 mt-4">
              <div>
                <Label>SEO Title</Label>
                <Input value={form.seo_title || form.name} onChange={(e) => setForm({ ...form, seo_title: e.target.value })} maxLength={60} />
                <p className="text-xs text-muted-foreground mt-1">{(form.seo_title || form.name).length}/60</p>
              </div>
              <div>
                <Label>Meta Description</Label>
                <Textarea value={form.seo_description || form.short_description} onChange={(e) => setForm({ ...form, seo_description: e.target.value })} rows={2} maxLength={160} />
                <p className="text-xs text-muted-foreground mt-1">{(form.seo_description || form.short_description).length}/160</p>
              </div>
              {/* Google SERP Preview */}
              <div className="p-3 bg-muted rounded-lg">
                <p className="text-xs text-muted-foreground mb-1">Google Preview</p>
                <p className="text-blue-700 text-sm font-medium truncate">{form.seo_title || form.name || "Product Title"} | Leaf & Kernel</p>
                <p className="text-xs text-green-700">leafandkernel.com/product/{form.slug || "..."}</p>
                <p className="text-xs text-muted-foreground line-clamp-2">{form.seo_description || form.short_description || "Product description..."}</p>
              </div>
            </TabsContent>
          </Tabs>

          <Button onClick={save} disabled={saving} className="w-full mt-4">
            {saving ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Saving...
              </>
            ) : editId ? (
              "Update Product"
            ) : (
              "Create Product"
            )}
          </Button>
        </DialogContent>
      </Dialog>

      <RevisionHistoryDialog
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        entityType="product"
        entityId={editId}
        onRestore={(payload) => {
          setForm({
            name: payload.name || "",
            slug: payload.slug || "",
            price: payload.price ? String(payload.price) : "",
            original_price: payload.original_price ? String(payload.original_price) : "",
            short_description: payload.short_description || "",
            description: payload.description || "",
            stock_quantity: String(payload.stock_quantity ?? 0),
            is_active: payload.is_active ?? true,
            is_featured: payload.is_featured ?? false,
            badge: payload.badge || "",
            ingredients: payload.ingredients || "",
            how_to_use: payload.how_to_use || "",
            benefits: payload.benefits || "",
            category_id: payload.category_id || "",
            image_url: payload.image_url || "",
            gallery_urls: payload.gallery_urls || [],
            seo_title: payload.seo_title || "",
            seo_description: payload.seo_description || "",
            weight_grams: String(payload.weight_grams ?? 200),
            length_cm: String(payload.length_cm ?? 20),
            width_cm: String(payload.width_cm ?? 10),
            height_cm: String(payload.height_cm ?? 15),
            return_policy_override: payload.return_policy_override || "",
            return_policy_override_effective_date: payload.return_policy_override_effective_date || "",
          });
          toast({ title: "Restored product draft from revision" });
        }}
      />

      {/* Safe Individual Product Delete / Archive Dialog */}
      <Dialog
        open={deleteDialog.open}
        onOpenChange={(open) => setDeleteDialog((prev) => ({ ...prev, open }))}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-heading flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-destructive" />
              Manage Product Removal: {deleteDialog.product?.name}
            </DialogTitle>
            <DialogDescription>
              Dependency verification protects historical customer orders, bundle contents, reviews, and subscriptions. Bulk product deletion is disabled by policy.
            </DialogDescription>
          </DialogHeader>

          {deleteDialog.loadingRefs ? (
            <div className="py-8 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> Checking database references...
            </div>
          ) : deleteDialog.product && deleteDialog.report ? (
            <div className="space-y-4 text-xs">
              <div className="p-3 rounded-lg border bg-muted/40 flex items-center justify-between">
                <div>
                  <span className="font-semibold text-sm text-foreground">{deleteDialog.product.name}</span>
                  <span className="block text-muted-foreground">Status: {deleteDialog.product.is_active ? "Active on storefront" : "Draft / Inactive"}</span>
                </div>
                <span className="font-mono text-muted-foreground">Stock: {deleteDialog.product.stock_quantity ?? 0}</span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2 rounded border text-center">
                  <span className="block text-muted-foreground">Orders</span>
                  <span className="text-sm font-bold">{deleteDialog.report.references.order_items}</span>
                </div>
                <div className="p-2 rounded border text-center">
                  <span className="block text-muted-foreground">Bundles</span>
                  <span className="text-sm font-bold">{deleteDialog.report.references.bundle_items}</span>
                </div>
                <div className="p-2 rounded border text-center">
                  <span className="block text-muted-foreground">Stock Ledger</span>
                  <span className="text-sm font-bold">{deleteDialog.report.references.stock_movements ?? deleteDialog.report.references.inventory_movements}</span>
                </div>
                <div className="p-2 rounded border text-center">
                  <span className="block text-muted-foreground">Reviews / Other</span>
                  <span className="text-sm font-bold">
                    {deleteDialog.report.references.product_reviews +
                      deleteDialog.report.references.subscriptions +
                      deleteDialog.report.references.marketing_campaigns}
                  </span>
                </div>
              </div>

              {!deleteDialog.report.can_permanent_delete && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    {deleteDialog.report.blocking_reason ||
                      "Permanent deletion is blocked because historical orders, bundles, or reviews reference this product. Deactivate / Archive to Draft instead."}
                  </span>
                </div>
              )}

              <div>
                <Label>Reason (Recorded in Activity Log)</Label>
                <Input
                  value={deleteDialog.reason}
                  onChange={(e) => setDeleteDialog((prev) => ({ ...prev, reason: e.target.value }))}
                  placeholder="e.g. Discontinued SKU or duplicate draft cleanup"
                />
              </div>

              <div>
                <Label>
                  Type exact product name <strong className="text-foreground">{deleteDialog.product.name}</strong> to confirm *
                </Label>
                <Input
                  value={deleteDialog.confirmName}
                  onChange={(e) => setDeleteDialog((prev) => ({ ...prev, confirmName: e.target.value }))}
                  placeholder={deleteDialog.product.name}
                />
              </div>
            </div>
          ) : null}

          <DialogFooter className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={isDeleting}
              onClick={() => setDeleteDialog((prev) => ({ ...prev, open: false }))}
            >
              Cancel
            </Button>

            {!isMaster && !deleteDialog.approvedRequestId ? (
              deleteDialog.pendingApproval ? (
                <Button disabled variant="secondary">Awaiting Master Admin Approval</Button>
              ) : (
                <Button onClick={requestProductDeleteApproval} disabled={isDeleting || deleteDialog.loadingRefs}>
                  Request Master Admin Approval
                </Button>
              )
            ) : (
              <>
                <Button
                  variant="secondary"
                  disabled={isDeleting || deleteDialog.loadingRefs || !deleteDialog.product}
                  onClick={() => executeProductAction("archive")}
                >
                  <Archive className="h-3.5 w-3.5 mr-1.5" /> Safe Deactivate / Archive
                </Button>
                {deleteDialog.report?.can_permanent_delete && (
                  <Button
                    variant="destructive"
                    disabled={isDeleting || deleteDialog.loadingRefs}
                    onClick={() => executeProductAction("delete")}
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1.5" /> Delete Permanently
                  </Button>
                )}
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default AdminProducts;
