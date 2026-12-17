import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { RefreshCw, Info, AlertCircle, ShoppingBag, Users, IndianRupee, TrendingUp } from "lucide-react";

interface OverviewMetrics {
  period_days: number;
  data_source: string;
  traffic_views: number;
  estimated_unique_sessions: number;
  sessions_note: string;
  add_to_cart_events: number;
  checkout_start_events: number;
  paid_orders: number;
  paid_revenue: number;
  average_order_value: number;
  session_conversion_rate_pct: number;
  total_discounts: number;
  pending_test_orders: number;
  pending_other_orders: number;
  cancelled_orders: number;
  refunded_orders: number;
  refunded_amount: number;
  external_ad_spend_inr: number;
  top_products: Array<{
    product_id: string;
    product_name: string;
    units_sold: number;
    revenue: number;
    orders_count: number;
  }>;
  sources: Array<{
    source: string;
    medium: string;
    campaign: string;
    sessions: number;
    add_to_cart: number;
    purchases: number;
  }>;
  landing_pages: Array<{
    landing_path: string;
    sessions: number;
    purchases: number;
  }>;
  devices: Array<{
    device_type: string;
    sessions: number;
  }>;
}

export function MarketingOverviewTab({ canRead }: { canRead: boolean }) {
  const [days, setDays] = useState("30");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [perfRows, setPerfRows] = useState<any[]>([]);

  const loadData = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [{ data, error: rpcErr }, { data: dailyData }] = await Promise.all([
        (supabase.rpc as any)("get_marketing_overview_metrics", { p_days: Number(days) }),
        supabase
          .from("marketing_performance_daily" as any)
          .select("*")
          .order("report_date", { ascending: false })
          .limit(30),
      ]);
      if (rpcErr) throw rpcErr;
      setMetrics(data as OverviewMetrics);
      setPerfRows(dailyData || []);
    } catch (err: any) {
      setError(err?.message || "Failed to load marketing metrics.");
    } finally {
      setLoading(false);
    }
  }, [days, canRead]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!canRead) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          Marketing Overview is disabled in Feature Controls or not delegated to your account.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-heading font-semibold text-foreground">Marketing Overview &amp; Attribution</h3>
          <p className="text-xs text-muted-foreground">
            Source of truth for orders and revenue: server-confirmed orders in Supabase. External ad platforms (Meta, Google Ads, GA4) may report different attribution windows.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={days} onValueChange={setDays}>
            <SelectTrigger className="w-36 h-9 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7">Last 7 days</SelectItem>
              <SelectItem value="30">Last 30 days</SelectItem>
              <SelectItem value="90">Last 90 days</SelectItem>
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" onClick={loadData} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 flex items-center gap-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && !metrics ? (
        <div className="py-12 text-center text-sm text-muted-foreground">Loading marketing overview...</div>
      ) : metrics ? (
        <>
          <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs text-muted-foreground flex items-start gap-2.5">
            <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-foreground">Data Source &amp; Period ({metrics.period_days}d): </span>
              {metrics.data_source}. <span className="font-medium">{metrics.sessions_note}</span>
            </div>
          </div>

          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="text-xs flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5" /> Est. Unique Sessions
                </CardDescription>
                <CardTitle className="text-2xl font-heading">
                  {Number(metrics.estimated_unique_sessions || 0).toLocaleString("en-IN")}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {metrics.traffic_views} product views · {metrics.add_to_cart_events} ATC · {metrics.checkout_start_events} checkout starts
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="text-xs flex items-center gap-1.5">
                  <ShoppingBag className="h-3.5 w-3.5" /> Verified Paid Orders
                </CardDescription>
                <CardTitle className="text-2xl font-heading">
                  {Number(metrics.paid_orders || 0).toLocaleString("en-IN")}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Session conv. rate: {Number(metrics.session_conversion_rate_pct || 0).toFixed(2)}%
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="text-xs flex items-center gap-1.5">
                  <IndianRupee className="h-3.5 w-3.5" /> Paid Revenue (Net)
                </CardDescription>
                <CardTitle className="text-2xl font-heading">
                  ₹{Number(metrics.paid_revenue || 0).toLocaleString("en-IN")}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                AOV: ₹{Number(metrics.average_order_value || 0).toFixed(0)} · Discounts: ₹{Number(metrics.total_discounts || 0).toFixed(0)}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="text-xs flex items-center gap-1.5">
                  <TrendingUp className="h-3.5 w-3.5" /> Connected Ad Spend
                </CardDescription>
                <CardTitle className="text-2xl font-heading">
                  ₹{Number(metrics.external_ad_spend_inr || 0).toLocaleString("en-IN")}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Synced from Meta/Google Ads (₹0 until live ad accounts are connected)
              </CardContent>
            </Card>
          </div>

          {/* Non-Paid / Test Order Separation */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-heading">Order Integrity Breakdown (Excluded from Paid Revenue)</CardTitle>
              <CardDescription className="text-xs">
                Pending, test, cancelled, and refunded orders are separated so revenue reports stay accurate.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-muted/40 border">
                <span className="text-muted-foreground block">Pending Test Orders</span>
                <span className="text-lg font-bold text-foreground">{metrics.pending_test_orders}</span>
              </div>
              <div className="p-3 rounded-lg bg-muted/40 border">
                <span className="text-muted-foreground block">Pending (Unpaid Checkout)</span>
                <span className="text-lg font-bold text-foreground">{metrics.pending_other_orders}</span>
              </div>
              <div className="p-3 rounded-lg bg-muted/40 border">
                <span className="text-muted-foreground block">Cancelled Orders</span>
                <span className="text-lg font-bold text-foreground">{metrics.cancelled_orders}</span>
              </div>
              <div className="p-3 rounded-lg bg-muted/40 border">
                <span className="text-muted-foreground block">Refunded Orders</span>
                <span className="text-lg font-bold text-destructive">
                  {metrics.refunded_orders} (₹{Number(metrics.refunded_amount || 0).toFixed(0)})
                </span>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Top Products */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-heading">Top Performing Products</CardTitle>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Product</TableHead>
                      <TableHead className="text-right">Units</TableHead>
                      <TableHead className="text-right">Orders</TableHead>
                      <TableHead className="text-right">Revenue</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {metrics.top_products.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={4} className="text-center text-xs text-muted-foreground py-6">
                          No paid product orders in the selected {metrics.period_days}-day window.
                        </TableCell>
                      </TableRow>
                    ) : (
                      metrics.top_products.map((p) => (
                        <TableRow key={p.product_id}>
                          <TableCell className="font-medium text-xs">{p.product_name}</TableCell>
                          <TableCell className="text-right text-xs">{p.units_sold}</TableCell>
                          <TableCell className="text-right text-xs">{p.orders_count}</TableCell>
                          <TableCell className="text-right text-xs font-medium">₹{Number(p.revenue).toFixed(0)}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            {/* UTM / Channel Attribution */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-heading">Campaign &amp; UTM Attribution</CardTitle>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Source / Medium</TableHead>
                      <TableHead>Campaign</TableHead>
                      <TableHead className="text-right">Sessions</TableHead>
                      <TableHead className="text-right">ATC</TableHead>
                      <TableHead className="text-right">Purchases</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {metrics.sources.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center text-xs text-muted-foreground py-6">
                          No consented session activity recorded yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      metrics.sources.map((s, idx) => (
                        <TableRow key={`${s.source}-${s.campaign}-${idx}`}>
                          <TableCell className="text-xs font-medium">{s.source} / {s.medium}</TableCell>
                          <TableCell className="text-xs">{s.campaign}</TableCell>
                          <TableCell className="text-right text-xs">{s.sessions}</TableCell>
                          <TableCell className="text-right text-xs">{s.add_to_cart}</TableCell>
                          <TableCell className="text-right text-xs">{s.purchases}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Landing Pages */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-heading">Top Landing Pages</CardTitle>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Landing Path</TableHead>
                      <TableHead className="text-right">Est. Sessions</TableHead>
                      <TableHead className="text-right">Purchases</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {metrics.landing_pages.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={3} className="text-center text-xs text-muted-foreground py-6">
                          No landing page attribution recorded yet.
                        </TableCell>
                      </TableRow>
                    ) : (
                      metrics.landing_pages.map((l) => (
                        <TableRow key={l.landing_path}>
                          <TableCell className="font-mono text-xs">{l.landing_path}</TableCell>
                          <TableCell className="text-right text-xs">{l.sessions}</TableCell>
                          <TableCell className="text-right text-xs">{l.purchases}</TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            {/* Devices */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-heading">Device Breakdown</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {metrics.devices.length === 0 ? (
                  <p className="text-muted-foreground py-4 text-center">No device telemetry recorded yet.</p>
                ) : (
                  metrics.devices.map((d) => (
                    <div key={d.device_type} className="flex items-center justify-between p-2.5 rounded-lg bg-muted/40 border">
                      <span className="capitalize font-medium">{d.device_type}</span>
                      <Badge variant="secondary">{d.sessions} sessions</Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {perfRows.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-heading">Synced Platform Daily Performance</CardTitle>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Channel</TableHead>
                      <TableHead className="text-right">Spend</TableHead>
                      <TableHead className="text-right">Impressions</TableHead>
                      <TableHead className="text-right">Clicks</TableHead>
                      <TableHead className="text-right">Platform Conv.</TableHead>
                      <TableHead>Type</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {perfRows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="text-xs">{r.report_date}</TableCell>
                        <TableCell className="text-xs capitalize">{r.channel}</TableCell>
                        <TableCell className="text-right text-xs">₹{Number(r.spend_inr).toFixed(0)}</TableCell>
                        <TableCell className="text-right text-xs">{r.impressions}</TableCell>
                        <TableCell className="text-right text-xs">{r.clicks}</TableCell>
                        <TableCell className="text-right text-xs">{r.platform_purchases}</TableCell>
                        <TableCell>
                          <Badge variant={r.is_sample ? "outline" : "default"} className="text-[10px]">
                            {r.is_sample ? "Sample" : "Live Sync"}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </>
      ) : null}
    </div>
  );
}
