import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ShieldAlert, SlidersHorizontal, Target } from "lucide-react";
import { useCmsAuth } from "@/components/admin/AdminLayout";
import { getFeatureFlags, type FeatureFlag, type FeatureKey } from "@/lib/featureFlags";
import {
  canPerformMarketingAction,
  hasAnyMarketingCenterAccess,
} from "@/lib/marketingAccess";
import { MarketingOverviewTab } from "@/components/admin/marketing/MarketingOverviewTab";
import { MarketingCampaignsTab } from "@/components/admin/marketing/MarketingCampaignsTab";
import { MarketingUtmTab } from "@/components/admin/marketing/MarketingUtmTab";
import { MarketingCreativesTab } from "@/components/admin/marketing/MarketingCreativesTab";
import { MarketingSeoFeedTab } from "@/components/admin/marketing/MarketingSeoFeedTab";
import { MarketingConnectionsTab } from "@/components/admin/marketing/MarketingConnectionsTab";
import { MarketingAccessTab } from "@/components/admin/marketing/MarketingAccessTab";

export default function AdminMarketing() {
  const { isMaster, marketingAccess, refreshMarketingAccess } = useCmsAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [flags, setFlags] = useState<Record<FeatureKey, FeatureFlag> | null>(null);

  const initialTab = searchParams.get("tab") || "overview";
  const [tab, setTab] = useState(initialTab);

  useEffect(() => {
    void getFeatureFlags(true).then(setFlags);
  }, []);

  const flagRecord = (flags || {}) as Record<string, { is_enabled?: boolean }>;
  const canAccessCenter = isMaster || hasAnyMarketingCenterAccess(marketingAccess, flagRecord);

  if (!canAccessCenter) {
    return (
      <div className="max-w-3xl mx-auto py-12">
        <Card className="border-destructive/40 bg-destructive/5">
          <CardHeader className="text-center">
            <div className="mx-auto w-12 h-12 rounded-full bg-destructive/10 flex items-center justify-center mb-2">
              <ShieldAlert className="w-6 h-6 text-destructive" />
            </div>
            <CardTitle className="font-heading text-destructive">
              Marketing Center Restricted to Master Admin
            </CardTitle>
            <CardDescription>
              Ask the Master Administrator to enable the relevant Marketing Feature Controls and grant a scoped delegation for your role.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const canOverview = canPerformMarketingAction({ access: marketingAccess, capability: "marketing_overview", action: "read", flags: flagRecord });
  const canUtmRead = canPerformMarketingAction({ access: marketingAccess, capability: "marketing_utm_builder", action: "read", flags: flagRecord });
  const canUtmEdit = canPerformMarketingAction({ access: marketingAccess, capability: "marketing_utm_builder", action: "edit", flags: flagRecord });
  const canCreativesRead = canPerformMarketingAction({ access: marketingAccess, capability: "marketing_creatives", action: "read", flags: flagRecord });
  const canCreativesEdit = canPerformMarketingAction({ access: marketingAccess, capability: "marketing_creatives", action: "edit", flags: flagRecord });
  const canSeoRead = canPerformMarketingAction({ access: marketingAccess, capability: "marketing_seo", action: "read", flags: flagRecord });
  const canSeoEdit = canPerformMarketingAction({ access: marketingAccess, capability: "marketing_seo", action: "edit", flags: flagRecord });
  const canFeedRead = canPerformMarketingAction({ access: marketingAccess, capability: "marketing_product_feed", action: "read", flags: flagRecord });
  const canFeedEdit = canPerformMarketingAction({ access: marketingAccess, capability: "marketing_product_feed", action: "edit", flags: flagRecord });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-heading font-bold text-foreground flex items-center gap-2">
            <Target className="h-6 w-6 text-primary" /> Marketing Center
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            First-party performance reports, guided campaign approval workflow, UTM builder, creative library, SEO/GMC feeds, and platform connections.
          </p>
        </div>
        {isMaster && (
          <Link to="/admin/settings/features">
            <Button size="sm" variant="outline">
              <SlidersHorizontal className="h-4 w-4 mr-1.5" /> Feature Controls
            </Button>
          </Link>
        )}
      </div>

      <Tabs
        value={tab}
        onValueChange={(next) => {
          setTab(next);
          setSearchParams({ tab: next }, { replace: true });
        }}
      >
        <TabsList className="flex flex-wrap h-auto gap-1 justify-start bg-muted/60 p-1">
          <TabsTrigger value="overview" className="text-xs">Overview &amp; Reports</TabsTrigger>
          <TabsTrigger value="campaigns" className="text-xs">Campaigns &amp; Approval</TabsTrigger>
          <TabsTrigger value="utm" className="text-xs">UTM Builder</TabsTrigger>
          <TabsTrigger value="creatives" className="text-xs">Creative Library</TabsTrigger>
          <TabsTrigger value="seo-feed" className="text-xs">SEO &amp; Product Feed</TabsTrigger>
          <TabsTrigger value="connections" className="text-xs">Connections</TabsTrigger>
          <TabsTrigger value="access" className="text-xs">Access &amp; Approvals</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-6">
          <MarketingOverviewTab canRead={canOverview} />
        </TabsContent>

        <TabsContent value="campaigns" className="mt-6">
          <MarketingCampaignsTab access={marketingAccess} flags={flagRecord} />
        </TabsContent>

        <TabsContent value="utm" className="mt-6">
          <MarketingUtmTab canRead={canUtmRead} canEdit={canUtmEdit} />
        </TabsContent>

        <TabsContent value="creatives" className="mt-6">
          <MarketingCreativesTab canRead={canCreativesRead} canEdit={canCreativesEdit} />
        </TabsContent>

        <TabsContent value="seo-feed" className="mt-6">
          <MarketingSeoFeedTab
            canReadSeo={canSeoRead}
            canEditSeo={canSeoEdit}
            canReadFeed={canFeedRead}
            canEditFeed={canFeedEdit}
            gmcEnabled={flags?.gmc_feed?.is_enabled !== false}
            metaFeedEnabled={flags?.meta_feed?.is_enabled !== false}
          />
        </TabsContent>

        <TabsContent value="connections" className="mt-6">
          <MarketingConnectionsTab isMaster={isMaster} />
        </TabsContent>

        <TabsContent value="access" className="mt-6">
          <MarketingAccessTab isMaster={isMaster} onAccessChanged={refreshMarketingAccess} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
