import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useStoreSettings } from "@/hooks/useStoreSettings";
import ProductCarousel from "./ProductCarousel";

function filterVisibleProducts(rows: any[]): any[] {
  return (rows || []).filter((p) => {
    if (!p || p.is_active === false) return false;
    if (p.category) {
      if (p.category.is_active === false || p.category.slug === "bundles") return false;
    }
    return true;
  });
}

export const TrendingProducts = ({ excludeIds = [] }: { excludeIds?: string[] } = {}) => {
  const { settings, loading: settingsLoading } = useStoreSettings();
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const excludeKey = excludeIds.join(",");

  useEffect(() => {
    if (settingsLoading) return;
    if (!settings.home_trending_enabled) {
      setProducts([]);
      setLoading(false);
      return;
    }

    const excluded = new Set(excludeIds);
    let cancelled = false;
    setLoading(true);

    (async () => {
      try {
        const limit = settings.home_trending_limit || 8;
        const selectedIds = settings.home_trending_product_ids || [];

        if (settings.home_trending_mode === "manual") {
          if (selectedIds.length > 0) {
            const { data } = await supabase
              .from("products")
              .select("*, category:categories(id, slug, is_active)")
              .eq("is_active", true)
              .in("id", selectedIds);
            const byId = new Map(filterVisibleProducts(data || []).map((p) => [p.id, p]));
            const ordered = selectedIds.map((id) => byId.get(id)).filter(Boolean).slice(0, limit);
            if (!cancelled) {
              setProducts(ordered);
              setLoading(false);
            }
            return;
          }
          // Manual mode with zero picked products: only show non-duplicate top-rated items (avoid cloning Best Sellers)
          const { data: fallbackData } = await supabase
            .from("products")
            .select("*, category:categories(id, slug, is_active)")
            .eq("is_active", true)
            .order("rating", { ascending: false })
            .limit(Math.min(limit + excluded.size, 12));
          if (!cancelled) {
            setProducts(
              filterVisibleProducts(fallbackData || [])
                .filter((p: any) => !excluded.has(p.id))
                .slice(0, limit)
            );
            setLoading(false);
          }
          return;
        }

        const { data, error } = await supabase.rpc("get_trending_products" as any, {
          p_limit: limit + excluded.size,
        });
        if (!error && data && data.length > 0) {
          const uniqueTrending = (data as any[]).filter((p: any) => !excluded.has(p.id)).slice(0, limit);
          if (!cancelled) {
            setProducts(uniqueTrending);
            setLoading(false);
          }
          return;
        }

        // Auto-mode fallback when 14-day activity ledger is still empty: only show items not already displayed above
        const { data: fallbackData } = await supabase
          .from("products")
          .select("*, category:categories(id, slug, is_active)")
          .eq("is_active", true)
          .order("rating", { ascending: false })
          .limit(Math.min(limit + excluded.size, 12));
        if (!cancelled) {
          setProducts(
            filterVisibleProducts(fallbackData || [])
              .filter((p: any) => !excluded.has(p.id))
              .slice(0, limit)
          );
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          setProducts([]);
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    settingsLoading,
    settings.home_trending_enabled,
    settings.home_trending_mode,
    settings.home_trending_limit,
    settings.home_trending_product_ids,
    excludeKey,
  ]);

  if (!settingsLoading && !settings.home_trending_enabled) return null;
  if (!loading && products.length === 0) return null;
  return (
    <ProductCarousel
      title={settings.home_trending_title || "Trending Now"}
      subtitle={settings.home_trending_subtitle || "What our community is loving this week"}
      products={products}
      loading={loading}
    />
  );
};

export const RecommendedForYou = ({
  excludeIds = [],
  onLoadedIds,
}: {
  excludeIds?: string[];
  onLoadedIds?: (ids: string[]) => void;
} = {}) => {
  const { user } = useAuth();
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const excludeKey = excludeIds.join(",");

  useEffect(() => {
    if (!user) {
      onLoadedIds?.([]);
      setLoading(false);
      return;
    }
    const excluded = new Set(excludeIds);
    (async () => {
      try {
        const { data, error } = await supabase.rpc("get_recommended_products" as any, {
          p_user_id: user.id,
          p_limit: 8 + excluded.size,
        });
        if (!error && data && data.length > 0) {
          const uniqueRecs = (data as any[]).filter((p: any) => !excluded.has(p.id)).slice(0, 8);
          setProducts(uniqueRecs);
          onLoadedIds?.(uniqueRecs.map((p: any) => p.id));
        } else {
          setProducts([]);
          onLoadedIds?.([]);
        }
      } catch {
        setProducts([]);
        onLoadedIds?.([]);
      } finally {
        setLoading(false);
      }
    })();
  }, [user, excludeKey]);
  if (!user || (!loading && products.length === 0)) return null;
  return (
    <ProductCarousel
      title="✨ Recommended for You"
      subtitle="Curated based on your wellness journey"
      products={products}
      loading={loading}
    />
  );
};

export const FrequentlyBoughtTogether = ({ productId }: { productId: string }) => {
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    (async () => {
      try {
        const { data, error } = await supabase.rpc("get_frequently_bought_together" as any, { p_product_id: productId, p_limit: 4 });
        if (!error && data && data.length > 0) {
          setProducts(data);
        } else {
          const { data: fallbackData } = await supabase
            .from("products")
            .select("*, category:categories(id, slug, is_active)")
            .eq("is_active", true)
            .neq("id", productId)
            .limit(4);
          setProducts(filterVisibleProducts(fallbackData || []));
        }
      } catch {
        setProducts([]);
      } finally {
        setLoading(false);
      }
    })();
  }, [productId]);
  if (!loading && products.length === 0) return null;
  return <ProductCarousel title="Frequently Bought Together" products={products} loading={loading} />;
};
