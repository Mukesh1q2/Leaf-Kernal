import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RefreshCw, Shield, Lock, CheckCircle2, AlertTriangle, Unplug, Play } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { formatKolkataDate } from "@/lib/adminReports";

export function MarketingConnectionsTab({ isMaster }: { isMaster: boolean }) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [integrations, setIntegrations] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyProvider, setBusyProvider] = useState<string | null>(null);

  const loadConnections = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: fnErr } = await supabase.functions.invoke("marketing-ops", {
        body: { action: "get_connection_status" },
      });
      if (fnErr) throw fnErr;
      if (data?.error) throw new Error(data.error);
      setIntegrations(data?.integrations || []);
    } catch (err: any) {
      setError(
        err?.message ||
          "Could not reach marketing-ops Edge Function yet. Apply pending migration & deploy marketing-ops to verify live server credentials."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConnections();
  }, [loadConnections]);

  const runDiagnostics = async (provider: string) => {
    setBusyProvider(provider);
    try {
      const { data, error: fnErr } = await supabase.functions.invoke("marketing-ops", {
        body: { action: "test_connection", provider },
      });
      if (fnErr) throw fnErr;
      toast({
        title: data?.success ? "Connection Diagnostic Passed" : "Connection Blocked / Missing Setup",
        description: data?.message || "Diagnostic finished.",
        variant: data?.success ? "default" : "destructive",
      });
      await loadConnections();
    } catch (err: any) {
      toast({ title: "Diagnostic Failed", description: err?.message, variant: "destructive" });
    } finally {
      setBusyProvider(null);
    }
  };

  const disconnect = async (provider: string) => {
    setBusyProvider(provider);
    try {
      const { data, error: fnErr } = await supabase.functions.invoke("marketing-ops", {
        body: { action: "disconnect_provider", provider },
      });
      if (fnErr || data?.error) throw new Error(data?.error || fnErr?.message);
      toast({ title: "Provider Disconnected" });
      await loadConnections();
    } catch (err: any) {
      toast({ title: "Failed", description: err?.message, variant: "destructive" });
    } finally {
      setBusyProvider(null);
    }
  };

  const statusBadge = (status: string) => {
    switch (status) {
      case "connected":
        return <Badge className="bg-green-100 text-green-800 border-green-300">Connected</Badge>;
      case "pending_review":
      case "sandbox":
        return <Badge className="bg-amber-100 text-amber-800 border-amber-300">Pending Review</Badge>;
      case "error":
        return <Badge variant="destructive">Needs Setup</Badge>;
      default:
        return <Badge variant="secondary">Not Connected</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-heading font-semibold">Analytics, Ad &amp; Social Platform Connections</h3>
          <p className="text-xs text-muted-foreground">
            Tokens and OAuth secrets live strictly in Supabase Edge Function secrets — never in browser code or database logs. Ad billing stays in your Meta/Google account.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={loadConnections} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} /> Refresh Status
        </Button>
      </div>

      <div className="rounded-lg border border-primary/20 bg-primary/5 p-3.5 text-xs text-muted-foreground flex items-start gap-2.5">
        <Shield className="h-4 w-4 text-primary shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-foreground">Privacy &amp; External Data Guardrail: </span>
          Wellness quiz answers, concern tags, and customer personal data (email/phone/address) are NEVER sent to advertising pixels, Conversions API, or GA4 by default. Only anonymized commerce events (`view_item`, `add_to_cart`, `begin_checkout`, `purchase`, `refund`) are sent when visitor consent is accepted, deduplicated via transaction ID.
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {loading && integrations.length === 0 ? (
        <div className="py-10 text-center text-xs text-muted-foreground">Checking server integration state...</div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {integrations.map((item) => (
            <Card key={item.provider}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-base font-heading">{item.display_name}</CardTitle>
                    <CardDescription className="text-xs mt-0.5">
                      {item.account_identity ? `Account: ${item.account_identity}` : "No connected account ID yet"}
                    </CardDescription>
                  </div>
                  {statusBadge(item.connection_status)}
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="space-y-1 text-muted-foreground">
                  <p>
                    <strong className="text-foreground">Approval / OAuth Scope:</strong>{" "}
                    {item.blocking_reason || item.platform_approval_status || "Standard OAuth / API access"}
                  </p>
                  <p>
                    <strong className="text-foreground">Last Sync:</strong>{" "}
                    {item.last_sync_at ? formatKolkataDate(item.last_sync_at, true) : "Never synced"}
                  </p>
                </div>

                {Array.isArray(item.missing_secrets) && item.missing_secrets.length > 0 ? (
                  <div className="p-2.5 rounded-md bg-muted border text-[11px] font-mono text-amber-800 space-y-1">
                    <div className="flex items-center gap-1.5 font-sans font-semibold text-foreground">
                      <Lock className="h-3 w-3" /> Missing Server Secrets
                    </div>
                    <div>{item.missing_secrets.join(", ")}</div>
                  </div>
                ) : (
                  <div className="p-2.5 rounded-md bg-green-50 border border-green-200 text-[11px] text-green-900 flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Server secrets present ({(item.configured_secret_names || []).join(", ")})</span>
                  </div>
                )}

                {item.last_sync_error && (
                  <div className="p-2.5 rounded-md bg-destructive/10 border border-destructive/20 text-[11px] text-destructive">
                    {item.last_sync_error}
                  </div>
                )}

                {isMaster && (
                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      disabled={busyProvider === item.provider}
                      onClick={() => runDiagnostics(item.provider)}
                    >
                      <Play className="h-3 w-3 mr-1" />
                      {busyProvider === item.provider ? "Checking..." : "Test / Validate"}
                    </Button>
                    {item.connection_status !== "not_connected" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 text-xs text-destructive"
                        disabled={busyProvider === item.provider}
                        onClick={() => disconnect(item.provider)}
                      >
                        <Unplug className="h-3 w-3 mr-1" /> Disconnect
                      </Button>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
