import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Star, ShoppingBag } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useCart } from "@/contexts/CartContext";
import { useStoreSettings } from "@/hooks/useStoreSettings";
import ProductImage from "@/components/ProductImage";

function filterVisibleCatalogProducts(rows: any[]): any[] {
  return (rows || []).filter((p) => {
    if (!p || p.is_active === false) return false;
    if (p.category) {
      if (p.category.is_active === false || p.category.slug === "bundles") return false;
    }
    return true;
  });
}

const BestSellers = ({ onLoadedIds }: { onLoadedIds?: (ids: string[]) => void } = {}) => {
  const { settings, loading: settingsLoading } = useStoreSettings();
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const { addToCart } = useCart();

  useEffect(() => {
    if (settingsLoading) return;
    if (!settings.home_best_sellers_enabled) {
      setProducts([]);
      onLoadedIds?.([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    (async () => {
      try {
        const limit = settings.home_best_sellers_limit || 8;
        const selectedIds = settings.home_best_sellers_product_ids || [];

        if (settings.home_best_sellers_mode === "manual") {
          if (selectedIds.length > 0) {
            const { data } = await supabase
              .from("products")
              .select("*, category:categories(id, slug, is_active)")
              .eq("is_active", true)
              .in("id", selectedIds);

            const byId = new Map(filterVisibleCatalogProducts(data || []).map((p) => [p.id, p]));
            const ordered = selectedIds.map((id) => byId.get(id)).filter(Boolean).slice(0, limit);
            if (!cancelled) {
              setProducts(ordered);
              onLoadedIds?.(ordered.map((p: any) => p.id));
              setLoading(false);
            }
            return;
          }
          // Predictable fallback when manual mode has no products picked yet: featured items only
          const { data: featuredFallback } = await supabase
            .from("products")
            .select("*, category:categories(id, slug, is_active)")
            .eq("is_active", true)
            .eq("is_featured", true)
            .order("review_count", { ascending: false })
            .limit(Math.min(limit, 4));
          if (!cancelled) {
            const visible = filterVisibleCatalogProducts(featuredFallback || []);
            setProducts(visible);
            onLoadedIds?.(visible.map((p: any) => p.id));
            setLoading(false);
          }
          return;
        }

        // Auto mode: prioritize featured products sorted by review_count, never silently dumping inactive categories
        const { data } = await supabase
          .from("products")
          .select("*, category:categories(id, slug, is_active)")
          .eq("is_active", true)
          .eq("is_featured", true)
          .order("review_count", { ascending: false })
          .limit(limit);

        if (!cancelled) {
          const visible = filterVisibleCatalogProducts(data || []);
          setProducts(visible);
          onLoadedIds?.(visible.map((p: any) => p.id));
          setLoading(false);
        }
      } catch {
        if (!cancelled) {
          setProducts([]);
          onLoadedIds?.([]);
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    settingsLoading,
    settings.home_best_sellers_enabled,
    settings.home_best_sellers_mode,
    settings.home_best_sellers_limit,
    settings.home_best_sellers_product_ids,
  ]);

  if (!settingsLoading && !settings.home_best_sellers_enabled) return null;
  if (!loading && products.length === 0) return null;

  return (
    <section id="bestsellers" className="py-16 md:py-24">
      <div className="container">
        <div className="text-center mb-12">
          {settings.home_best_sellers_eyebrow && (
            <span className="text-secondary text-sm font-semibold uppercase tracking-widest">
              {settings.home_best_sellers_eyebrow}
            </span>
          )}
          <h2 className="text-3xl md:text-4xl font-heading font-bold text-foreground mt-2">
            {settings.home_best_sellers_title}
          </h2>
          {settings.home_best_sellers_subtitle && (
            <p className="text-sm text-muted-foreground mt-2 max-w-2xl mx-auto">
              {settings.home_best_sellers_subtitle}
            </p>
          )}
        </div>

        {loading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6">
            {Array.from({ length: Math.min(4, settings.home_best_sellers_limit || 4) }).map((_, idx) => (
              <div key={idx} className="bg-background rounded-xl border border-border overflow-hidden animate-pulse">
                <div className="aspect-square bg-muted" />
                <div className="p-4 space-y-2">
                  <div className="h-4 bg-muted rounded w-3/4" />
                  <div className="h-4 bg-muted rounded w-1/3" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6">
            {products.map((product, i) => {
              const outOfStock =
                product.stock_quantity !== null &&
                product.stock_quantity !== undefined &&
                product.stock_quantity <= 0;
              return (
                <motion.div
                  key={product.id}
                  initial={{ opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ delay: i * 0.08 }}
                  className="group bg-background rounded-xl border border-border overflow-hidden hover:shadow-xl transition-all duration-300"
                >
                  <Link to={`/product/${product.slug}`}>
                    <div className="relative aspect-square bg-cream-dark overflow-hidden">
                      <ProductImage
                        src={product.image_url}
                        slug={product.slug}
                        name={product.name}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      {outOfStock ? (
                        <span className="absolute top-3 left-3 bg-destructive text-destructive-foreground text-xs font-bold px-2.5 py-1 rounded-full">
                          Out of Stock
                        </span>
                      ) : product.badge ? (
                        <span className="absolute top-3 left-3 bg-secondary text-secondary-foreground text-xs font-bold px-2.5 py-1 rounded-full">
                          {product.badge}
                        </span>
                      ) : null}
                    </div>
                  </Link>
                  <div className="p-4">
                    <Link to={`/product/${product.slug}`}>
                      <h3 className="font-heading font-semibold text-foreground mt-1 text-sm md:text-base hover:text-secondary transition-colors">
                        {product.name}
                      </h3>
                    </Link>
                    {product.review_count && product.review_count > 0 ? (
                      <div className="flex items-center gap-1 mt-2">
                        <Star size={14} className="fill-gold text-gold" />
                        <span className="text-sm font-medium text-foreground">{product.rating}</span>
                        <span className="text-xs text-muted-foreground">({product.review_count})</span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1 mt-2">
                        <span className="text-xs font-semibold text-secondary bg-secondary/10 px-2 py-0.5 rounded-full">
                          ✨ New Launch
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between mt-3">
                      <div className="flex items-center gap-2">
                        <span className="text-lg font-bold text-foreground">₹{product.price}</span>
                        {product.original_price && (
                          <span className="text-sm text-muted-foreground line-through">₹{product.original_price}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={outOfStock}
                        onClick={() => addToCart(product.id)}
                        className="w-11 h-11 md:w-10 md:h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center hover:bg-forest-light transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        aria-label={outOfStock ? `${product.name} out of stock` : `Add ${product.name} to cart`}
                      >
                        <ShoppingBag size={16} />
                      </button>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>
        )}

        <div className="text-center mt-8">
          <Link
            to="/shop"
            className="inline-flex items-center px-8 py-3 border-2 border-primary text-primary font-semibold rounded-lg hover:bg-primary hover:text-primary-foreground transition-colors"
          >
            View All Products
          </Link>
        </div>
      </div>
    </section>
  );
};

export default BestSellers;
