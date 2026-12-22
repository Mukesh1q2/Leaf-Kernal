import { useEffect, useState, useRef, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  Plus,
  Pencil,
  Trash2,
  MapPin,
  Search,
  Upload,
  Download,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { AdminErrorBanner, AdminTableLoadingRows } from "@/components/admin/AdminListStatus";
import { clearPincodeCache } from "@/lib/pincodeService";
import { clearStoreSettingsCache } from "@/hooks/useStoreSettings";
import { logAdminActivity } from "@/lib/adminActivityLog";
import {
  normalizeAndValidatePincodeRows,
  buildPincodeCsvTemplate,
  PINCODE_TEMPLATE_ROWS,
  type PincodeParseSummary,
} from "@/lib/pincodeImport";

const PAGE_SIZE = 50;
const emptyForm = { pincode: "", city: "", state: "", estimated_days: "5", cod_available: true };

const AdminPincodes = () => {
  const [items, setItems] = useState<any[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pincodeCheckEnabled, setPincodeCheckEnabled] = useState(true);
  const [togglingCheck, setTogglingCheck] = useState(false);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  // Import state
  const [importOpen, setImportOpen] = useState(false);
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [parseSummary, setParseSummary] = useState<PincodeParseSummary | null>(null);
  const [importFilename, setImportFilename] = useState("");
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { toast } = useToast();

  useEffect(() => {
    const t = window.setTimeout(() => {
      setPage(1);
      setDebouncedSearch(search.trim());
    }, 250);
    return () => window.clearTimeout(t);
  }, [search]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const from = (page - 1) * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;

    let query = supabase
      .from("serviceable_pincodes")
      .select("*", { count: "exact" })
      .order("pincode", { ascending: true })
      .range(from, to);

    if (debouncedSearch) {
      query = query.or(
        `pincode.ilike.%${debouncedSearch}%,city.ilike.%${debouncedSearch}%,state.ilike.%${debouncedSearch}%`
      );
    }

    const [{ data, count, error }, { data: toggleSetting }] = await Promise.all([
      query,
      supabase.from("site_settings").select("value").eq("key", "pincode_check_enabled").maybeSingle(),
    ]);

    if (error) {
      setLoadError(error.message || "Failed to load serviceable pincodes.");
    } else {
      setItems(data || []);
      setTotalCount(count ?? (data || []).length);
    }
    setPincodeCheckEnabled(toggleSetting?.value !== "false");
    setLoading(false);
  }, [page, debouncedSearch]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const handleToggleGlobalCheck = async (nextEnabled: boolean) => {
    setTogglingCheck(true);
    const nowIso = new Date().toISOString();
    const { error } = await supabase.from("site_settings").upsert(
      { key: "pincode_check_enabled", value: String(nextEnabled), updated_at: nowIso },
      { onConflict: "key" }
    );
    setTogglingCheck(false);
    if (error) {
      toast({
        title: "Failed to update setting",
        description: error.message,
        variant: "destructive",
      });
      return;
    }

    setPincodeCheckEnabled(nextEnabled);
    clearPincodeCache();
    clearStoreSettingsCache();
    await logAdminActivity({
      action: "status_change",
      entityType: "site_settings",
      entityId: "pincode_check_enabled",
      summary: nextEnabled
        ? "Enabled automated delivery PIN code checks"
        : "Paused automated PIN checks (orders flagged for manual verification)",
      after: { pincode_check_enabled: nextEnabled },
    });
    toast({
      title: nextEnabled ? "Automated PIN check enabled" : "Automated PIN check paused",
      description: nextEnabled
        ? "Checkout now verifies serviceability against configured pincodes and postal registry."
        : "Saved pincodes are preserved. Checkout retains shopper addresses and flags orders for manual verification.",
    });
  };

  const openNew = () => {
    setEditId(null);
    setForm(emptyForm);
    setDialogOpen(true);
  };
  const openEdit = (p: any) => {
    setEditId(p.id);
    setForm({
      pincode: p.pincode,
      city: p.city || "",
      state: p.state || "",
      estimated_days: String(p.estimated_days || 5),
      cod_available: p.cod_available ?? true,
    });
    setDialogOpen(true);
  };

  const save = async () => {
    const cleanPincode = form.pincode.trim();
    if (!/^[1-9]\d{5}$/.test(cleanPincode)) {
      toast({
        title: "Invalid Pincode",
        description: "Pincode must be a valid 6-digit Indian PIN code (starting with 1-9).",
        variant: "destructive",
      });
      return;
    }
    const days = parseInt(form.estimated_days, 10);
    if (isNaN(days) || days < 1 || days > 30) {
      toast({
        title: "Invalid Estimated Days",
        description: "Estimated delivery days must be between 1 and 30.",
        variant: "destructive",
      });
      return;
    }

    setSaving(true);
    const payload = {
      pincode: cleanPincode,
      city: form.city.trim() || null,
      state: form.state.trim() || null,
      estimated_days: days,
      cod_available: form.cod_available,
    };

    if (editId) {
      const { error } = await supabase.from("serviceable_pincodes").update(payload).eq("id", editId);
      setSaving(false);
      if (error) {
        toast({ title: "Error updating pincode", description: error.message, variant: "destructive" });
        return;
      }
      await logAdminActivity({
        action: "update",
        entityType: "serviceable_pincode",
        entityId: editId,
        summary: `Updated serviceable PIN ${payload.pincode}`,
        after: payload,
      });
      toast({ title: "Pincode updated" });
    } else {
      const { data: inserted, error } = await supabase
        .from("serviceable_pincodes")
        .insert(payload)
        .select("id")
        .maybeSingle();
      setSaving(false);
      if (error) {
        toast({ title: "Error adding pincode", description: error.message, variant: "destructive" });
        return;
      }
      await logAdminActivity({
        action: "create",
        entityType: "serviceable_pincode",
        entityId: inserted?.id || cleanPincode,
        summary: `Added serviceable PIN ${payload.pincode}`,
        after: payload,
      });
      toast({ title: "Pincode added" });
    }
    clearPincodeCache();
    setDialogOpen(false);
    fetchData();
  };

  const confirmDeletePincode = async () => {
    if (!deleteTargetId) return;
    setIsDeleting(true);
    const targetRow = items.find((i) => i.id === deleteTargetId);
    const { error } = await supabase.from("serviceable_pincodes").delete().eq("id", deleteTargetId);
    setIsDeleting(false);
    setDeleteTargetId(null);
    if (error) {
      toast({ title: "Error removing pincode", description: error.message, variant: "destructive" });
      return;
    }
    clearPincodeCache();
    await logAdminActivity({
      action: "delete",
      entityType: "serviceable_pincode",
      entityId: deleteTargetId,
      summary: `Removed serviceable PIN ${targetRow?.pincode || deleteTargetId}`,
      before: targetRow || null,
    });
    toast({ title: "Pincode removed" });
    fetchData();
  };

  const downloadCsvTemplate = () => {
    const csv = buildPincodeCsvTemplate();
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "leaf-kernel-pincodes-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadXlsxTemplate = async () => {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.json_to_sheet(PINCODE_TEMPLATE_ROWS);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Pincodes");
    XLSX.writeFile(wb, "leaf-kernel-pincodes-template.xlsx");
  };

  const handleFileSelected = async (file: File) => {
    try {
      const XLSX = await import("xlsx");
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: "array" });
      const firstSheet = workbook.SheetNames[0];
      if (!firstSheet) {
        toast({ title: "Empty file", description: "No worksheet found in uploaded file.", variant: "destructive" });
        return;
      }
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheet], {
        defval: "",
      });
      const summary = normalizeAndValidatePincodeRows(rows);
      setImportFilename(file.name);
      setParseSummary(summary);
      setImportOpen(true);
    } catch (err: any) {
      toast({
        title: "Could not read file",
        description: err?.message || "Please upload a valid .csv or .xlsx spreadsheet.",
        variant: "destructive",
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const executeBulkImport = async () => {
    if (!parseSummary || parseSummary.validRows.length === 0) return;
    setImporting(true);
    try {
      const { data, error } = await (supabase.rpc as any)("bulk_import_serviceable_pincodes", {
        p_rows: parseSummary.validRows,
        p_mode: importMode,
      });
      if (error) throw error;
      clearPincodeCache();
      toast({
        title: "Pincode import completed",
        description: `Inserted ${data?.inserted ?? 0}, updated ${data?.updated ?? 0} pincodes (${importMode} mode).`,
      });
      setImportOpen(false);
      setParseSummary(null);
      setPage(1);
      await fetchData();
    } catch (err: any) {
      toast({
        title: "Import rolled back",
        description: err?.message || "Bulk import failed and existing pincodes were preserved.",
        variant: "destructive",
      });
    } finally {
      setImporting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <MapPin className="h-6 w-6 text-primary" />
          <div>
            <h2 className="text-2xl font-heading font-bold text-foreground">Serviceable Pincodes</h2>
            <p className="text-xs text-muted-foreground">
              Showing {totalCount} saved PIN overrides · CSV/XLSX bulk import supported
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleFileSelected(f);
            }}
          />
          <Button type="button" variant="outline" size="sm" onClick={downloadCsvTemplate}>
            <Download className="mr-1.5 h-3.5 w-3.5" /> CSV Template
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={downloadXlsxTemplate}>
            <Download className="mr-1.5 h-3.5 w-3.5" /> Excel Template
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
            <Upload className="mr-1.5 h-3.5 w-3.5" /> Import CSV / XLSX
          </Button>
          <Button onClick={openNew} size="sm">
            <Plus className="mr-1.5 h-4 w-4" /> Add Pincode
          </Button>
        </div>
      </div>

      {/* Reversible Global Serviceability Check Toggle */}
      <Card>
        <CardHeader className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              Automated Pincode Serviceability Check
              <Badge variant={pincodeCheckEnabled ? "default" : "secondary"}>
                {pincodeCheckEnabled ? "Active" : "Paused (Manual Check)"}
              </Badge>
            </CardTitle>
            <CardDescription className="text-xs mt-1">
              {pincodeCheckEnabled
                ? "Customers must enter a valid PIN code verified against your override list or India Post registry."
                : "Paused safely without deleting saved pincodes. Customers can still submit addresses, and orders are flagged for manual serviceability verification."}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Switch
              checked={pincodeCheckEnabled}
              disabled={togglingCheck}
              onCheckedChange={handleToggleGlobalCheck}
              aria-label="Toggle automated pincode check"
            />
          </div>
        </CardHeader>
      </Card>

      {loadError && <AdminErrorBanner message={loadError} onRetry={fetchData} />}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative max-w-xs w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search pincode, city, or state..."
            className="pl-10"
          />
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>
            Page {page} of {totalPages} ({totalCount} total)
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            aria-label="Previous pincodes page"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            aria-label="Next pincodes page"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Pincode</TableHead>
                <TableHead>City</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Est. Days</TableHead>
                <TableHead>COD</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <AdminTableLoadingRows colSpan={6} />
              ) : items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                    No pincodes found
                  </TableCell>
                </TableRow>
              ) : (
                items.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-mono font-medium">{p.pincode}</TableCell>
                    <TableCell>{p.city || "—"}</TableCell>
                    <TableCell>{p.state || "—"}</TableCell>
                    <TableCell>{p.estimated_days} days</TableCell>
                    <TableCell>{p.cod_available ? "✅" : "❌"}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="icon" onClick={() => openEdit(p)}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => setDeleteTargetId(p.id)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Single Pincode Modal */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editId ? "Edit" : "Add"} Pincode</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Pincode</Label>
              <Input
                value={form.pincode}
                onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, "") })}
                maxLength={6}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>City</Label>
                <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
              </div>
              <div>
                <Label>State</Label>
                <Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} />
              </div>
            </div>
            <div>
              <Label>Estimated Delivery Days (1–30)</Label>
              <Input
                type="number"
                min={1}
                max={30}
                value={form.estimated_days}
                onChange={(e) => setForm({ ...form, estimated_days: e.target.value })}
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Switch
                checked={form.cod_available}
                onCheckedChange={(v) => setForm({ ...form, cod_available: v })}
              />{" "}
              COD Available
            </label>
            <Button onClick={save} disabled={saving} className="w-full">
              {saving ? "Saving..." : "Save"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* CSV/XLSX Import Preview Modal */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Review Pincode Import ({importFilename})</DialogTitle>
            <DialogDescription className="text-xs">
              Verify parsed rows before committing. Imports run in a single database transaction with automatic rollback if any row fails.
            </DialogDescription>
          </DialogHeader>

          {parseSummary && (
            <div className="space-y-4 text-xs">
              {parseSummary.missingRequiredColumns.length > 0 && (
                <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-destructive flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    Missing required column(s): {parseSummary.missingRequiredColumns.join(", ")}. Download the CSV or Excel template and re-upload.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div className="p-3 rounded-lg border border-border bg-muted/30">
                  <p className="text-muted-foreground">Valid Ready</p>
                  <p className="text-lg font-bold text-primary">{parseSummary.validRows.length}</p>
                </div>
                <div className="p-3 rounded-lg border border-border bg-muted/30">
                  <p className="text-muted-foreground">Duplicates Skipped</p>
                  <p className="text-lg font-bold">{parseSummary.duplicatePincodes.length}</p>
                </div>
                <div className="p-3 rounded-lg border border-border bg-muted/30">
                  <p className="text-muted-foreground">Invalid Rows</p>
                  <p className="text-lg font-bold text-destructive">{parseSummary.invalidRows.length}</p>
                </div>
              </div>

              {parseSummary.invalidRows.length > 0 && (
                <div className="p-3 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-900 space-y-1">
                  <p className="font-semibold text-amber-900 dark:text-amber-200">
                    Invalid rows (excluded from import):
                  </p>
                  <ul className="list-disc pl-4 space-y-0.5 text-amber-800 dark:text-amber-300">
                    {parseSummary.invalidRows.slice(0, 8).map((inv) => (
                      <li key={inv.rowNumber}>
                        Row {inv.rowNumber} ({inv.rawPincode}): {inv.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {parseSummary.validRows.length > 0 && (
                <>
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold">Import Strategy</Label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setImportMode("merge")}
                        className={`p-2.5 rounded-lg border text-left ${
                          importMode === "merge" ? "border-primary bg-primary/5" : "border-border"
                        }`}
                      >
                        <p className="font-semibold">Merge / Upsert</p>
                        <p className="text-[11px] text-muted-foreground">Add new PINs and update matching PINs.</p>
                      </button>
                      <button
                        type="button"
                        onClick={() => setImportMode("replace")}
                        className={`p-2.5 rounded-lg border text-left ${
                          importMode === "replace" ? "border-destructive bg-destructive/5" : "border-border"
                        }`}
                      >
                        <p className="font-semibold text-destructive">Replace All</p>
                        <p className="text-[11px] text-muted-foreground">Replace entire table with these rows only.</p>
                      </button>
                    </div>
                  </div>

                  <div className="border rounded-lg overflow-hidden max-h-48 overflow-y-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Pincode</TableHead>
                          <TableHead>City</TableHead>
                          <TableHead>State</TableHead>
                          <TableHead>Days</TableHead>
                          <TableHead>COD</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {parseSummary.validRows.slice(0, 10).map((r) => (
                          <TableRow key={r.pincode}>
                            <TableCell className="font-mono">{r.pincode}</TableCell>
                            <TableCell>{r.city || "—"}</TableCell>
                            <TableCell>{r.state || "—"}</TableCell>
                            <TableCell>{r.estimated_days}</TableCell>
                            <TableCell>{r.cod_available ? "Yes" : "No"}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setImportOpen(false)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={importing || parseSummary.validRows.length === 0}
                  onClick={executeBulkImport}
                >
                  {importing ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Importing...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" /> Import {parseSummary.validRows.length} Pincodes
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTargetId)}
        onOpenChange={(open) => !open && setDeleteTargetId(null)}
        title="Delete Pincode"
        description="Are you sure you want to remove this serviceable pincode override?"
        confirmText="Delete Pincode"
        loading={isDeleting}
        onConfirm={confirmDeletePincode}
      />
    </div>
  );
};

export default AdminPincodes;
