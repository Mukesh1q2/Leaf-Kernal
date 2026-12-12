import { useEffect, useState, useCallback, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Mail, Download, Search, RefreshCw } from "lucide-react";
import { format } from "date-fns";
import { AdminErrorBanner, AdminPaginationBar } from "@/components/admin/AdminListStatus";

const PAGE_SIZE = 25;

const AdminNewsletter = () => {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const fetchSeqRef = useRef(0);
  const { toast } = useToast();

  useEffect(() => {
    const t = window.setTimeout(() => {
      setPage(0);
      setSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const fetchData = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setErrorMsg(null);

    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;

    let query = (supabase.from("newsletter_subscribers" as any) as any)
      .select("id, email, is_active, status, source, subscribed_at, confirmed_at, unsubscribed_at", {
        count: "exact",
      })
      .order("subscribed_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (statusFilter !== "all") {
      query = query.eq("status", statusFilter);
    }

    if (search) {
      const safe = search.replace(/[%_,]/g, "");
      query = query.ilike("email", `%${safe}%`);
    }

    const { data, count, error } = await query;
    if (seq !== fetchSeqRef.current) return;

    if (error) {
      setErrorMsg(error.message);
      toast({ title: "Failed to load subscribers", description: error.message, variant: "destructive" });
    } else {
      setItems(data || []);
      setTotalCount(count || 0);
    }
    setLoading(false);
  }, [page, statusFilter, search, toast]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const toggleStatus = async (sub: any) => {
    const nextActive = !sub.is_active;
    const { error } = await (supabase.from("newsletter_subscribers" as any) as any)
      .update({
        is_active: nextActive,
        status: nextActive ? "subscribed" : "unsubscribed",
        unsubscribed_at: nextActive ? null : new Date().toISOString(),
      })
      .eq("id", sub.id);

    if (error) {
      toast({ title: "Update failed", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: nextActive ? "Subscriber reactivated" : "Subscriber unsubscribed" });
    fetchData();
  };

  const exportCsv = async () => {
    const { data, error } = await (supabase.from("newsletter_subscribers" as any) as any)
      .select("email, status, source, subscribed_at, unsubscribed_at")
      .order("subscribed_at", { ascending: false })
      .limit(2000);

    if (error) {
      toast({ title: "Export failed", description: error.message, variant: "destructive" });
      return;
    }

    const rows = [
      ["Email", "Status", "Source", "Subscribed At", "Unsubscribed At"].join(","),
      ...(data || []).map((r: any) =>
        [
          `"${String(r.email || "").replace(/"/g, '""')}"`,
          r.status || "",
          r.source || "",
          r.subscribed_at || "",
          r.unsubscribed_at || "",
        ].join(",")
      ),
    ].join("\n");

    const blob = new Blob([rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `newsletter-subscribers-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-3">
            <Mail className="h-6 w-6 text-primary" />
            <h2 className="text-2xl font-heading font-bold text-foreground">Newsletter Subscribers</h2>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            View, filter, manage opt-outs, and export newsletter email signups.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={fetchData} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <Download className="h-3.5 w-3.5 mr-1.5" /> Export CSV
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs text-muted-foreground">Total Matching Subscribers</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{totalCount}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs text-muted-foreground">Active on Page</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-secondary">
              {items.filter((i) => i.status === "subscribed" && i.is_active).length}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs text-muted-foreground">Unsubscribed on Page</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-muted-foreground">
              {items.filter((i) => i.status === "unsubscribed" || !i.is_active).length}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="h-4 w-4 absolute left-3 top-2.5 text-muted-foreground" />
          <Input
            placeholder="Search by email..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="pl-9 h-9"
          />
        </div>
        <Select
          value={statusFilter}
          onValueChange={(v) => {
            setPage(0);
            setStatusFilter(v);
          }}
        >
          <SelectTrigger className="w-full sm:w-44 h-9">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Statuses</SelectItem>
            <SelectItem value="subscribed">Subscribed</SelectItem>
            <SelectItem value="unsubscribed">Unsubscribed</SelectItem>
            <SelectItem value="pending">Pending</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {errorMsg && <AdminErrorBanner message={errorMsg} onRetry={fetchData} />}

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Email</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Subscribed Date</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground py-8">
                    Loading subscribers...
                  </TableCell>
                </TableRow>
              ) : items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground py-8">
                    No subscribers found
                  </TableCell>
                </TableRow>
              ) : (
                items.map((sub) => (
                  <TableRow key={sub.id}>
                    <TableCell className="font-medium text-sm">{sub.email}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{sub.source || "website_footer"}</TableCell>
                    <TableCell>
                      <Badge
                        variant={sub.status === "subscribed" && sub.is_active ? "default" : "secondary"}
                        className="capitalize text-xs"
                      >
                        {sub.status || (sub.is_active ? "subscribed" : "unsubscribed")}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap">
                      {sub.subscribed_at ? format(new Date(sub.subscribed_at), "MMM dd, yyyy p") : "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => toggleStatus(sub)}>
                        {sub.is_active ? "Unsubscribe" : "Reactivate"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <AdminPaginationBar
        page={page}
        pageSize={PAGE_SIZE}
        totalCount={totalCount}
        onPageChange={setPage}
        loading={loading}
      />
    </div>
  );
};

export default AdminNewsletter;
