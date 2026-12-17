import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Menu, Plus, Pencil, Trash2, ArrowUp, ArrowDown, ExternalLink, Loader2 } from "lucide-react";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { AdminErrorBanner } from "@/components/admin/AdminListStatus";
import {
  clearNavigationCache,
  isValidNavigationUrl,
  type NavigationItemRecord,
  type NavigationLocation,
} from "@/lib/navigation";
import { logAdminActivity } from "@/lib/adminActivityLog";

const LOCATION_LABELS: Record<NavigationLocation, string> = {
  header: "Desktop Header",
  mobile_drawer: "Mobile Drawer",
  footer_company: "Footer Company",
  footer_support: "Footer Support",
};

const emptyForm = {
  location: "header" as NavigationLocation,
  parent_id: "" as string,
  label: "",
  url: "",
  open_in_new_tab: false,
  sort_order: "10",
  is_active: true,
};

const AdminNavigation = () => {
  const [items, setItems] = useState<NavigationItemRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [locationTab, setLocationTab] = useState<NavigationLocation>("header");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<NavigationItemRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const { toast } = useToast();

  const fetchItems = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const { data, error } = await (supabase.from("navigation_items" as any) as any)
      .select("*")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (error) {
      setErrorMsg(error.message);
      toast({ title: "Failed to load navigation items", description: error.message, variant: "destructive" });
    } else {
      setItems((data || []) as NavigationItemRecord[]);
    }
    setLoading(false);
  }, [toast]);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  const locationItems = items.filter((i) => i.location === locationTab);
  const topLevelParents = items.filter(
    (i) => i.location === form.location && !i.parent_id && i.id !== editId
  );

  const openNew = () => {
    const nextOrder = locationItems.length > 0 ? Math.max(...locationItems.map((i) => i.sort_order)) + 10 : 10;
    setEditId(null);
    setForm({
      ...emptyForm,
      location: locationTab,
      sort_order: String(nextOrder),
    });
    setDialogOpen(true);
  };

  const openEdit = (item: NavigationItemRecord) => {
    setEditId(item.id);
    setForm({
      location: item.location,
      parent_id: item.parent_id || "",
      label: item.label,
      url: item.url,
      open_in_new_tab: item.open_in_new_tab,
      sort_order: String(item.sort_order),
      is_active: item.is_active,
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    const cleanLabel = form.label.trim();
    const cleanUrl = form.url.trim();
    if (!cleanLabel) {
      toast({ title: "Label required", description: "Please enter menu item text.", variant: "destructive" });
      return;
    }
    if (!isValidNavigationUrl(cleanUrl)) {
      toast({
        title: "Invalid URL",
        description: "Use a relative path starting with '/' (e.g. /blog) or a full https:// URL.",
        variant: "destructive",
      });
      return;
    }

    setSaving(true);
    const payload = {
      location: form.location,
      parent_id: form.location === "header" && form.parent_id ? form.parent_id : null,
      label: cleanLabel,
      url: cleanUrl,
      is_external: /^https?:\/\//i.test(cleanUrl),
      open_in_new_tab: form.open_in_new_tab,
      sort_order: parseInt(form.sort_order, 10) || 0,
      is_active: form.is_active,
    };

    const { error } = editId
      ? await (supabase.from("navigation_items" as any) as any).update(payload).eq("id", editId)
      : await (supabase.from("navigation_items" as any) as any).insert(payload);

    setSaving(false);
    if (error) {
      toast({ title: "Save failed", description: error.message, variant: "destructive" });
      return;
    }

    clearNavigationCache();
    await logAdminActivity({
      action: editId ? "update" : "create",
      entityType: "navigation_item",
      entityId: editId || null,
      summary: `${editId ? "Updated" : "Created"} menu item "${payload.label}" (${payload.location})`,
      after: { label: payload.label, url: payload.url, location: payload.location, is_active: payload.is_active },
    });
    setDialogOpen(false);
    toast({ title: editId ? "Menu item updated" : "Menu item added" });
    fetchItems();
  };

  const toggleActive = async (item: NavigationItemRecord) => {
    const { error } = await (supabase.from("navigation_items" as any) as any)
      .update({ is_active: !item.is_active })
      .eq("id", item.id);
    if (error) {
      toast({ title: "Update failed", description: error.message, variant: "destructive" });
      return;
    }
    await logAdminActivity({
      action: "status_change",
      entityType: "navigation_item",
      entityId: item.id,
      summary: `${!item.is_active ? "Shown" : "Hidden"} menu item "${item.label}"`,
    });
    clearNavigationCache();
    fetchItems();
  };

  const moveItem = async (idx: number, direction: -1 | 1) => {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= locationItems.length) return;
    const current = locationItems[idx];
    const swapWith = locationItems[targetIdx];

    await Promise.all([
      (supabase.from("navigation_items" as any) as any)
        .update({ sort_order: swapWith.sort_order === current.sort_order ? current.sort_order + direction : swapWith.sort_order })
        .eq("id", current.id),
      (supabase.from("navigation_items" as any) as any)
        .update({ sort_order: current.sort_order })
        .eq("id", swapWith.id),
    ]);

    clearNavigationCache();
    fetchItems();
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    const { error } = await (supabase.from("navigation_items" as any) as any)
      .delete()
      .eq("id", deleteTarget.id);
    setDeleting(false);
    setDeleteTarget(null);
    if (error) {
      toast({ title: "Delete failed", description: error.message, variant: "destructive" });
      return;
    }
    clearNavigationCache();
    await logAdminActivity({
      action: "delete",
      entityType: "navigation_item",
      entityId: deleteTarget.id,
      summary: `Deleted menu item "${deleteTarget.label}" (${deleteTarget.location})`,
    });
    toast({ title: "Menu item removed" });
    fetchItems();
  };

  const parentLabel = (parentId: string | null) => {
    if (!parentId) return null;
    return items.find((i) => i.id === parentId)?.label || "Submenu";
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <Menu className="h-6 w-6 text-primary" />
            <h2 className="text-2xl font-heading font-bold text-foreground">Navigation Menu</h2>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Add, reorder, nest, hide, or remove storefront links for desktop header, mobile drawer, and footer columns.
          </p>
        </div>
        <Button onClick={openNew}>
          <Plus className="mr-2 h-4 w-4" /> Add Menu Item
        </Button>
      </div>

      {errorMsg && <AdminErrorBanner message={errorMsg} onRetry={fetchItems} />}

      <Tabs value={locationTab} onValueChange={(v) => setLocationTab(v as NavigationLocation)}>
        <TabsList className="flex-wrap h-auto">
          {(Object.keys(LOCATION_LABELS) as NavigationLocation[]).map((loc) => (
            <TabsTrigger key={loc} value={loc}>
              {LOCATION_LABELS[loc]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Label</TableHead>
                <TableHead>Target URL</TableHead>
                <TableHead>Visibility</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground py-8">
                    Loading navigation items...
                  </TableCell>
                </TableRow>
              ) : locationItems.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground py-8">
                    No custom items in {LOCATION_LABELS[locationTab]} yet — default storefront links remain active as fallback.
                  </TableCell>
                </TableRow>
              ) : (
                locationItems.map((item, idx) => (
                  <TableRow key={item.id}>
                    <TableCell className="w-24">
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          disabled={idx === 0}
                          onClick={() => moveItem(idx, -1)}
                          aria-label="Move up"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          disabled={idx === locationItems.length - 1}
                          onClick={() => moveItem(idx, 1)}
                          aria-label="Move down"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="font-medium text-sm flex items-center gap-2">
                        {parentLabel(item.parent_id) && (
                          <Badge variant="outline" className="text-[10px]">
                            Under {parentLabel(item.parent_id)}
                          </Badge>
                        )}
                        <span>{item.label}</span>
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        {item.url}
                        {item.open_in_new_tab && <ExternalLink className="h-3 w-3" />}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Switch checked={item.is_active} onCheckedChange={() => toggleActive(item)} />
                        <span className="text-xs text-muted-foreground">{item.is_active ? "Visible" : "Hidden"}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button variant="ghost" size="icon" onClick={() => openEdit(item)} title="Edit">
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setDeleteTarget(item)}
                          title="Delete"
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editId ? "Edit" : "Add"} Menu Item</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Menu Location</Label>
              <Select
                value={form.location}
                onValueChange={(v: NavigationLocation) => setForm({ ...form, location: v, parent_id: "" })}
              >
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(LOCATION_LABELS) as NavigationLocation[]).map((loc) => (
                    <SelectItem key={loc} value={loc}>
                      {LOCATION_LABELS[loc]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {form.location === "header" && topLevelParents.length > 0 && (
              <div>
                <Label>Parent Dropdown (optional)</Label>
                <Select
                  value={form.parent_id || "__top__"}
                  onValueChange={(v) => setForm({ ...form, parent_id: v === "__top__" ? "" : v })}
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__top__">Top-level item</SelectItem>
                    {topLevelParents.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        Inside "{p.label}" dropdown
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div>
              <Label>Label</Label>
              <Input
                value={form.label}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
                placeholder="e.g. Journal & Blog"
                className="mt-1"
              />
            </div>

            <div>
              <Label>Target URL</Label>
              <Input
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
                placeholder="/blog or https://..."
                className="mt-1 font-mono text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Sort Order</Label>
                <Input
                  type="number"
                  value={form.sort_order}
                  onChange={(e) => setForm({ ...form, sort_order: e.target.value })}
                  className="mt-1 font-mono"
                />
              </div>
              <div className="flex flex-col justify-end gap-2 pb-1">
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <Switch
                    checked={form.open_in_new_tab}
                    onCheckedChange={(v) => setForm({ ...form, open_in_new_tab: v })}
                  />
                  Open in new tab
                </label>
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <Switch
                    checked={form.is_active}
                    onCheckedChange={(v) => setForm({ ...form, is_active: v })}
                  />
                  Visible
                </label>
              </div>
            </div>
          </div>
          <DialogFooter className="mt-4">
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : null}
              {editId ? "Update Item" : "Create Item"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Menu Item"
        description={`Remove "${deleteTarget?.label}" from storefront navigation?`}
        confirmText="Delete Item"
        loading={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  );
};

export default AdminNavigation;
