import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Search, Download } from "lucide-react";
import { generateSafeCsv } from "@/lib/adminReports";
import { useCmsAuth } from "@/components/admin/AdminLayout";
import { AdminErrorBanner, AdminTableLoadingRows, AdminPaginationBar } from "@/components/admin/AdminListStatus";

const CUSTOMERS_PAGE_SIZE = 25;

interface CustomerData {
  user_id: string;
  full_name: string | null;
  phone: string | null;
  order_count: number;
  total_spent: number;
  last_order: string | null;
}

const AdminCustomers = () => {
  const { isAdmin } = useCmsAuth();
  const [customers, setCustomers] = useState<CustomerData[]>([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const fetchProfiles = async () => {
        if (isAdmin) {
          const { data, error } = await supabase
            .from("profiles")
            .select("user_id, full_name, phone")
            .limit(2000);
          if (!error && data) return data;
        }
        const { data: supportProfiles, error: supportErr } = await (supabase
          .from("customer_support_profiles" as any) as any)
          .select("user_id, full_name, phone")
          .limit(2000);
        if (!supportErr && supportProfiles) return supportProfiles;

        const { data: rpcProfiles, error: rpcErr } = await (supabase.rpc as any)("get_customer_support_profiles");
        if (!rpcErr && rpcProfiles) return rpcProfiles;
        throw new Error(rpcErr?.message || supportErr?.message || "Failed to load customer profiles");
      };

      const [finalProfiles, { data: orders, error: ordersErr }] = await Promise.all([
        fetchProfiles(),
        supabase
          .from("orders")
          .select("user_id, total, created_at")
          .order("created_at", { ascending: false })
          .limit(5000),
      ]);

      if (ordersErr) throw ordersErr;

      const orderMap: Record<string, { count: number; spent: number; lastOrder: string | null }> = {};
      (orders || []).forEach((o) => {
        if (!o.user_id) return;
        if (!orderMap[o.user_id]) orderMap[o.user_id] = { count: 0, spent: 0, lastOrder: null };
        orderMap[o.user_id].count++;
        orderMap[o.user_id].spent += Number(o.total) || 0;
        if (!orderMap[o.user_id].lastOrder) orderMap[o.user_id].lastOrder = o.created_at;
      });

      const customerList: CustomerData[] = (finalProfiles || []).map((p: any) => ({
        user_id: p.user_id,
        full_name: p.full_name || null,
        phone: p.phone || null,
        order_count: orderMap[p.user_id]?.count || 0,
        total_spent: orderMap[p.user_id]?.spent || 0,
        last_order: orderMap[p.user_id]?.lastOrder || null,
      }));

      customerList.sort((a, b) => b.total_spent - a.total_spent);
      setCustomers(customerList);
    } catch (err: any) {
      setLoadError(err?.message || "Failed to load customers.");
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = search
    ? customers.filter(
        (c) =>
          (c.full_name || "").toLowerCase().includes(search.toLowerCase()) ||
          (c.phone || "").includes(search)
      )
    : customers;
  const pagedCustomers = filtered.slice(page * CUSTOMERS_PAGE_SIZE, (page + 1) * CUSTOMERS_PAGE_SIZE);

  const exportCSV = () => {
    const headers = ["Name", "Phone", "Orders", "Total Spent", "Last Order"];
    const rows = filtered.map((c) => [
      c.full_name || "Customer",
      c.phone || "Not provided",
      c.order_count,
      Number(c.total_spent.toFixed(2)),
      c.last_order ? new Date(c.last_order).toLocaleDateString() : "Never",
    ]);
    const csvContent = generateSafeCsv(headers, rows);
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `customers_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getSegment = (c: CustomerData) => {
    if (c.order_count === 0) return { label: "No Orders", cls: "bg-muted text-muted-foreground" };
    if (c.total_spent > 5000) return { label: "High Value", cls: "bg-green-100 text-green-800" };
    if (c.order_count > 3) return { label: "Repeat", cls: "bg-blue-100 text-blue-800" };
    if (c.order_count === 1) return { label: "First-Time", cls: "bg-yellow-100 text-yellow-800" };
    return { label: "Regular", cls: "bg-purple-100 text-purple-800" };
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-heading font-bold text-foreground">Customers</h2>
        <Button variant="outline" size="sm" onClick={exportCSV}><Download className="mr-2 h-4 w-4" /> Export CSV</Button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Total Customers</CardTitle></CardHeader>
          <CardContent><div className="text-xl font-bold">{customers.length}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">With Orders</CardTitle></CardHeader>
          <CardContent><div className="text-xl font-bold">{customers.filter(c => c.order_count > 0).length}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">High Value</CardTitle></CardHeader>
          <CardContent><div className="text-xl font-bold">{customers.filter(c => c.total_spent > 5000).length}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Repeat Buyers</CardTitle></CardHeader>
          <CardContent><div className="text-xl font-bold">{customers.filter(c => c.order_count > 1).length}</div></CardContent>
        </Card>
      </div>

      {/* Search */}
      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder="Search by name or phone..." className="pl-10" />
      </div>

      {loadError && <AdminErrorBanner message={loadError} onRetry={load} />}

      {/* Table */}
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Orders</TableHead>
                <TableHead>Total Spent</TableHead>
                <TableHead>Last Order</TableHead>
                <TableHead>Segment</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <AdminTableLoadingRows colSpan={6} />
              ) : filtered.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-8">No customers found</TableCell></TableRow>
              ) : pagedCustomers.map((c) => {
                const seg = getSegment(c);
                return (
                  <TableRow key={c.user_id}>
                    <TableCell className="font-medium">{c.full_name || "—"}</TableCell>
                    <TableCell className="text-sm">{c.phone || "—"}</TableCell>
                    <TableCell>{c.order_count}</TableCell>
                    <TableCell className="font-semibold">₹{c.total_spent.toLocaleString("en-IN")}</TableCell>
                    <TableCell className="text-sm">{c.last_order ? new Date(c.last_order).toLocaleDateString() : "—"}</TableCell>
                    <TableCell><span className={`text-xs font-medium px-2 py-1 rounded-full ${seg.cls}`}>{seg.label}</span></TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <AdminPaginationBar
            page={page}
            pageSize={CUSTOMERS_PAGE_SIZE}
            totalCount={filtered.length}
            onPageChange={setPage}
            loading={loading}
          />
        </CardContent>
      </Card>
    </div>
  );
};

export default AdminCustomers;
