import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Plus, Pencil, Trash2, Loader2 } from "lucide-react";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { AdminErrorBanner } from "@/components/admin/AdminListStatus";
import ImageUpload from "@/components/admin/ImageUpload";
import { validateCategoryInput, generateSlug } from "@/lib/cmsValidation";
import { logAdminActivity } from "@/lib/adminActivityLog";

const emptyForm = {
  name: "",
  slug: "",
  description: "",
  sort_order: "0",
  parent_id: "",
  image_url: "",
  is_active: true,
};

const AdminCategories = () => {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState<{
    open: boolean;
    categoryId: string | null;
    categoryName: string;
    productCount: number;
    subcatCount: number;
  }>({
    open: false,
    categoryId: null,
    categoryName: "",
    productCount: 0,
    subcatCount: 0,
  });
  const { toast } = useToast();

  const loadCategories = async () => {
    setLoading(true);
    setLoadError(null);
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (error) {
      setLoadError(error.message || "Failed to load categories");
      toast({ title: "Failed to load categories", description: error.message, variant: "destructive" });
    } else {
      setItems(data || []);
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadCategories();
  }, []);

  const hasChildCategories = editId ? items.some((c) => c.parent_id === editId) : false;

  const openNew = () => {
    setEditId(null);
    setForm(emptyForm);
    setDialogOpen(true);
  };

  const openEdit = (c: any) => {
    setEditId(c.id);
    setForm({
      name: c.name,
      slug: c.slug,
      description: c.description || "",
      sort_order: String(c.sort_order || 0),
      parent_id: c.parent_id || "",
      image_url: c.image_url || "",
      is_active: c.is_active !== false,
    });
    setDialogOpen(true);
  };

  const toggleActive = async (c: any, nextActive: boolean) => {
    const { error } = await supabase.from("categories").update({ is_active: nextActive }).eq("id", c.id);
    if (error) {
      toast({ title: "Failed to update status", description: error.message, variant: "destructive" });
      return;
    }
    await logAdminActivity({
      action: "status_change",
      entityType: "category",
      entityId: c.id,
      summary: `${nextActive ? "Activated" : "Deactivated"} category "${c.name}"`,
      before: { is_active: c.is_active !== false },
      after: { is_active: nextActive },
    });
    toast({ title: `${c.name} marked ${nextActive ? "Active" : "Inactive"}` });
    void loadCategories();
  };

  const save = async () => {
    const slug = generateSlug(form.slug || form.name);
    const validation = validateCategoryInput(form.name, slug);
    if (!validation.valid) {
      toast({ title: "Validation Error", description: validation.error, variant: "destructive" });
      return;
    }
    if (hasChildCategories && form.parent_id) {
      toast({
        title: "Invalid Parent Category",
        description: "A category that already has subcategories cannot be nested under another parent.",
        variant: "destructive",
      });
      return;
    }

    const sortOrder = parseInt(form.sort_order, 10);
    const prev = editId ? items.find((i) => i.id === editId) : null;

    setSaving(true);
    const payload = {
      name: form.name.trim(),
      slug,
      description: form.description?.trim() || null,
      sort_order: isNaN(sortOrder) ? 0 : sortOrder,
      parent_id: form.parent_id || null,
      image_url: form.image_url?.trim() || null,
      is_active: form.is_active,
    };

    if (editId) {
      const { error } = await supabase.from("categories").update(payload).eq("id", editId);
      if (error) {
        setSaving(false);
        toast({ title: "Failed to update category", description: error.message, variant: "destructive" });
        return;
      }
      await logAdminActivity({
        action: "update",
        entityType: "category",
        entityId: editId,
        summary: `Updated category "${payload.name}"`,
        before: prev ? { name: prev.name, slug: prev.slug, is_active: prev.is_active } : null,
        after: { name: payload.name, slug: payload.slug, is_active: payload.is_active },
      });
      toast({ title: "Category updated successfully" });
    } else {
      const { data: inserted, error } = await supabase.from("categories").insert(payload).select("id").single();
      if (error) {
        setSaving(false);
        toast({ title: "Failed to create category", description: error.message, variant: "destructive" });
        return;
      }
      await logAdminActivity({
        action: "create",
        entityType: "category",
        entityId: inserted?.id || null,
        summary: `Created category "${payload.name}"`,
        after: { name: payload.name, slug: payload.slug, is_active: payload.is_active },
      });
      toast({ title: "Category created successfully" });
    }

    setSaving(false);
    setDialogOpen(false);
    void loadCategories();
  };

  const promptDelete = async (c: any) => {
    const [{ count: productCount }, { count: subcatCount }] = await Promise.all([
      supabase.from("products").select("*", { count: "exact", head: true }).eq("category_id", c.id),
      supabase.from("categories").select("*", { count: "exact", head: true }).eq("parent_id", c.id),
    ]);

    setDeleteDialog({
      open: true,
      categoryId: c.id,
      categoryName: c.name,
      productCount: productCount || 0,
      subcatCount: subcatCount || 0,
    });
  };

  const confirmDelete = async () => {
    if (!deleteDialog.categoryId) return;

    if (deleteDialog.subcatCount > 0) {
      toast({
        title: "Cannot Delete Parent Category",
        description: `This category has ${deleteDialog.subcatCount} subcategory(ies). Please reassign or delete child categories first.`,
        variant: "destructive",
      });
      setDeleteDialog((prev) => ({ ...prev, open: false }));
      return;
    }

    setIsDeleting(true);
    const { error: rpcError } = await (supabase.rpc as any)("delete_category_atomic", {
      p_category_id: deleteDialog.categoryId,
    });

    setIsDeleting(false);
    setDeleteDialog((prev) => ({ ...prev, open: false }));

    if (rpcError) {
      toast({ title: "Failed to delete category", description: rpcError.message, variant: "destructive" });
      return;
    }

    await logAdminActivity({
      action: "delete",
      entityType: "category",
      entityId: deleteDialog.categoryId,
      summary: `Deleted category "${deleteDialog.categoryName}"`,
      details: { unassigned_products: deleteDialog.productCount },
    });

    toast({
      title: "Category deleted",
      description:
        deleteDialog.productCount > 0
          ? `Category removed. ${deleteDialog.productCount} product(s) unassigned to Uncategorized.`
          : "Category deleted successfully.",
    });
    void loadCategories();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-heading font-bold text-foreground">Categories</h2>
          <p className="text-xs text-muted-foreground mt-1">
            Control storefront category tabs and hide categories without deleting linked product history.
          </p>
        </div>
        <Button onClick={openNew}>
          <Plus className="mr-2 h-4 w-4" /> Add Category
        </Button>
      </div>

      {loadError && <AdminErrorBanner message={loadError} onRetry={loadCategories} />}

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Slug</TableHead>
                <TableHead>Order</TableHead>
                <TableHead>Visibility</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                    <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2" />
                    Loading categories...
                  </TableCell>
                </TableRow>
              ) : items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                    No categories yet. Click &ldquo;Add Category&rdquo; to create your first storefront category.
                  </TableCell>
                </TableRow>
              ) : (
                items.map((c) => {
                  const parent = items.find((x) => x.id === c.parent_id);
                  const active = c.is_active !== false;
                  return (
                    <TableRow key={c.id} className={!active ? "opacity-65" : undefined}>
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2">
                          {c.image_url && (
                            <img src={c.image_url} alt={c.name} className="w-8 h-8 rounded object-cover border" />
                          )}
                          <span>
                            {parent && <span className="text-muted-foreground mr-1">{parent.name} ›</span>}
                            {c.name}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm font-mono text-muted-foreground">{c.slug}</TableCell>
                      <TableCell>{c.sort_order}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={active}
                            onCheckedChange={(v) => void toggleActive(c, v)}
                            aria-label={`Toggle ${c.name} visibility`}
                          />
                          <Badge variant={active ? "default" : "secondary"}>
                            {active ? "Active" : "Inactive"}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button variant="ghost" size="icon" onClick={() => openEdit(c)} aria-label={`Edit ${c.name}`}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => promptDelete(c)} aria-label={`Delete ${c.name}`}>
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editId ? "Edit" : "New"} Category</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Name *</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <Label>Slug</Label>
              <Input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="auto-generated if blank" />
            </div>
            <div>
              <Label>Parent Category (optional)</Label>
              <select
                value={form.parent_id}
                disabled={hasChildCategories}
                onChange={(e) => setForm({ ...form, parent_id: e.target.value })}
                className="w-full text-sm border border-border rounded-lg px-3 py-2 bg-background text-foreground disabled:opacity-50"
              >
                <option value="">— Top level —</option>
                {items
                  .filter((c) => c.id !== editId && !c.parent_id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
              {hasChildCategories && (
                <p className="text-xs text-muted-foreground mt-1">
                  Top-level locked because subcategories already point to this category.
                </p>
              )}
            </div>
            <div>
              <Label>Category Image</Label>
              <ImageUpload
                value={form.image_url}
                onChange={(url) => setForm({ ...form, image_url: url })}
                folder="categories"
              />
            </div>
            <div>
              <Label>Description</Label>
              <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} />
            </div>
            <div>
              <Label>Sort Order</Label>
              <Input type="number" value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: e.target.value })} />
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <Label className="text-sm">Active on Storefront</Label>
                <p className="text-xs text-muted-foreground">When off, this category and its products stay hidden from Shop.</p>
              </div>
              <Switch checked={form.is_active} onCheckedChange={(v) => setForm({ ...form, is_active: v })} />
            </div>
            <Button onClick={save} disabled={saving} className="w-full">
              {saving ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...
                </>
              ) : editId ? (
                "Update Category"
              ) : (
                "Create Category"
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteDialog.open}
        onOpenChange={(open) => setDeleteDialog((prev) => ({ ...prev, open }))}
        title={
          deleteDialog.subcatCount > 0
            ? `Cannot Delete Category "${deleteDialog.categoryName}"`
            : `Delete Category "${deleteDialog.categoryName}"`
        }
        description={
          deleteDialog.subcatCount > 0
            ? `This category has ${deleteDialog.subcatCount} child subcategory(ies). Move or remove those child categories before deleting.`
            : deleteDialog.productCount > 0
              ? `This category is currently assigned to ${deleteDialog.productCount} product(s). Deleting it will unassign those products (leaving them uncategorized). Consider marking it Inactive instead.`
              : `Are you sure you want to permanently delete "${deleteDialog.categoryName}"?`
        }
        confirmLabel={deleteDialog.subcatCount > 0 ? "Got It" : "Delete Category"}
        variant={deleteDialog.subcatCount > 0 ? "default" : "destructive"}
        isLoading={isDeleting}
        onConfirm={
          deleteDialog.subcatCount > 0
            ? () => setDeleteDialog((prev) => ({ ...prev, open: false }))
            : confirmDelete
        }
      />
    </div>
  );
};

export default AdminCategories;
