import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ClipboardList, ChevronLeft, ChevronRight, RefreshCw, Search } from "lucide-react";
import { format } from "date-fns";
import { AdminErrorBanner, AdminTableLoadingRows } from "@/components/admin/AdminListStatus";

const PAGE_SIZE = 50;

const ACTION_OPTIONS = [
  "all",
  "create",
  "update",
  "delete",
  "publish",
  "unpublish",
  "rollback",
  "status_change",
  "import",
  "refund",
];

const ENTITY_OPTIONS = [
  "all",
  "product",
  "category",
  "bundle",
  "banner",
  "announcement",
  "blog_post",
  "faq",
  "health_concern",
  "navigation_item",
  "coupon",
  "serviceable_pincode",
  "serviceable_pincodes",
  "site_settings",
  "quiz_version",
  "review",
  "testimonial",
  "loyalty_points",
  "media",
  "order",
];

const ACTION_BADGE: Record<string, string> = {
  create: "bg-green-100 text-green-800 dark:bg-green-950/50 dark:text-green-300",
  update: "bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300",
  delete: "bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300",
  publish: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
  unpublish: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
  rollback: "bg-purple-100 text-purple-800 dark:bg-purple-950/50 dark:text-purple-300",
  status_change: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300",
  import: "bg-teal-100 text-teal-800 dark:bg-teal-950/50 dark:text-teal-300",
  refund: "bg-rose-100 text-rose-800 dark:bg-rose-950/50 dark:text-rose-300",
};

function formatSummary(details: any): string {
  if (!details || typeof details !== "object") return "—";
  if (typeof details.summary === "string" && details.summary.trim()) {
    return details.summary.trim();
  }
  const compact: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details)) {
    if (k === "before" || k === "after") continue;
    compact[k] = v;
  }
  if (Object.keys(compact).length > 0) {
    return JSON.stringify(compact).slice(0, 140);
  }
  if (details.after && typeof details.after === "object") {
    return `After: ${JSON.stringify(details.after).slice(0, 120)}`;
  }
  return JSON.stringify(details).slice(0, 120);
}

const AdminActivity = () => {
  const [logs, setLogs] = useState<any[]>([]);
  const [actorNames, setActorNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState("all");
  const [entityFilter, setEntityFilter] = useState("all");
  const [entitySearch, setEntitySearch] = useState("");
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const from = (page - 1) * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;

    let query = supabase
      .from("admin_activity_log")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(from, to);

    if (actionFilter !== "all") {
      query = query.eq("action", actionFilter);
    }
    if (entityFilter !== "all") {
      query = query.eq("entity_type", entityFilter);
    }
    if (entitySearch.trim()) {
      query = query.ilike("entity_id", `%${entitySearch.trim()}%`);
    }

    const { data, count, error } = await query;
    if (error) {
      setLoadError(error.message || "Failed to load activity log.");
      setLoading(false);
      return;
    }

    const rows = data || [];
    setLogs(rows);
    setTotalCount(count ?? rows.length);

    const adminIds = Array.from(new Set(rows.map((r: any) => r.admin_id).filter(Boolean)));
    if (adminIds.length > 0) {
      const { data: profs } = await supabase
        .from("profiles")
        .select("user_id, full_name")
        .in("user_id", adminIds);
      const map: Record<string, string> = {};
      (profs || []).forEach((p: any) => {
        if (p.user_id && p.full_name) map[p.user_id] = p.full_name;
      });
      setActorNames(map);
    } else {
      setActorNames({});
    }
    setLoading(false);
  }, [page, actionFilter, entityFilter, entitySearch]);

  useEffect(() => {
    void load();
  }, [load]);

  const timeAgo = (date: string) => {
    const diff = Date.now() - new Date(date).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <ClipboardList className="h-6 w-6 text-primary" />
          <div>
            <h2 className="text-2xl font-heading font-bold text-foreground">Activity Log</h2>
            <p className="text-xs text-muted-foreground">
              Audit trail across CMS updates, publishing, imports, and order actions ({totalCount} entries)
            </p>
          </div>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Select
          value={actionFilter}
          onValueChange={(v) => {
            setPage(1);
            setActionFilter(v);
          }}
        >
          <SelectTrigger className="w-40 h-9 text-xs">
            <SelectValue placeholder="Filter Action" />
          </SelectTrigger>
          <SelectContent>
            {ACTION_OPTIONS.map((a) => (
              <SelectItem key={a} value={a} className="capitalize">
                {a === "all" ? "All Actions" : a.replace("_", " ")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={entityFilter}
          onValueChange={(v) => {
            setPage(1);
            setEntityFilter(v);
          }}
        >
          <SelectTrigger className="w-48 h-9 text-xs">
            <SelectValue placeholder="Filter Module" />
          </SelectTrigger>
          <SelectContent>
            {ENTITY_OPTIONS.map((ent) => (
              <SelectItem key={ent} value={ent}>
                {ent === "all" ? "All Modules" : ent}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <div className="relative w-52">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={entitySearch}
            onChange={(e) => {
              setPage(1);
              setEntitySearch(e.target.value);
            }}
            placeholder="Filter by entity ID..."
            className="pl-8 h-9 text-xs"
          />
        </div>

        <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <span>
            Page {page} of {totalPages}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="h-8 w-8"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            aria-label="Previous activity page"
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
            aria-label="Next activity page"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {loadError && <AdminErrorBanner message={loadError} onRetry={load} />}

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Actor</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Module / Entity</TableHead>
                <TableHead>Summary</TableHead>
                <TableHead>Time</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <AdminTableLoadingRows colSpan={5} />
              ) : logs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-center text-muted-foreground py-8">
                    No activity recorded matching filters
                  </TableCell>
                </TableRow>
              ) : (
                logs.map((log) => {
                  const actorDisplay =
                    (log.admin_id && actorNames[log.admin_id]) ||
                    (log.admin_id ? `Staff #${log.admin_id.slice(0, 8)}` : "System");
                  return (
                    <TableRow key={log.id}>
                      <TableCell className="text-xs font-medium whitespace-nowrap">
                        {actorDisplay}
                      </TableCell>
                      <TableCell>
                        <span
                          className={`text-xs font-medium px-2 py-0.5 rounded-full capitalize ${
                            ACTION_BADGE[log.action] || "bg-muted text-muted-foreground"
                          }`}
                        >
                          {String(log.action).replace("_", " ")}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        <span className="font-mono">{log.entity_type}</span>{" "}
                        {log.entity_id ? (
                          <span className="text-muted-foreground">#{String(log.entity_id).slice(0, 8)}</span>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground max-w-md truncate" title={formatSummary(log.details)}>
                        {formatSummary(log.details)}
                      </TableCell>
                      <TableCell
                        className="text-xs text-muted-foreground whitespace-nowrap"
                        title={format(new Date(log.created_at), "PPpp")}
                      >
                        {timeAgo(log.created_at)}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
};

export default AdminActivity;
