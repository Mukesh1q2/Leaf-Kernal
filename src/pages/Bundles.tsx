import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useCart } from "@/contexts/CartContext";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { SEOHead } from "@/components/SEOHead";
import ProductImage from "@/components/ProductImage";
import { Package, ShoppingBag, Sparkles, Check, ChevronRight, Loader2, AlertCircle, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { motion } from "framer-motion";

interface BundleItemWithProduct {
  id: string;
  quantity: number;
  product: {
    id: string;
    name: string;
    price: number;
    image_url: string | null;
    slug: string;
    is_active?: boolean | null;
    stock_quantity?: number | null;
  };
}

interface BundleWithItems {
  id: string;
  kind: "bundle" | "combo_product";
  name: string;
  slug: string;
  description: string | null;
  image_url: string | null;
  bundle_price: number;
  original_total: number;
  is_active: boolean;
  items: BundleItemWithProduct[];
  hasUnavailableItem?: boolean;
  outOfStock?: boolean;
  fallbackLines?: string[];
}

const Bundles = () => {
  const [bundles, setBundles] = useState<BundleWithItems[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
  const { addBundleToCart, addToCart } = useCart();

  const loadBundles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [{ data: bData, error: bError }, { data: comboProducts, error: cpError }] = await Promise.all([
        supabase
          .from("product_bundles")
          .select("*")
          .eq("is_active", true)
          .order("created_at", { ascending: false }),
        supabase
          .from("products")
          .select("id, name, slug, short_description, ingredients, price, original_price, image_url, stock_quantity, is_active, category:categories!inner(slug)")
          .eq("is_active", true)
          .eq("categories.slug", "bundles"),
      ]);

      if (bError && cpError) {
        setError("Unable to load curated combos right now. Please try again.");
        setBundles([]);
        return;
      }

      const activeBundles = bData || [];
      const itemsByBundle = new Map<string, BundleItemWithProduct[]>();
      const rawCountsByBundle = new Map<string, number>();

      if (activeBundles.length > 0) {
        const bundleIds = activeBundles.map((b) => b.id);
        const { data: itemsData, error: iError } = await supabase
          .from("bundle_items")
          .select("id, bundle_id, quantity, products(id, name, price, image_url, slug, is_active, stock_quantity)")
          .in("bundle_id", bundleIds);

        if (iError) {
          setError("Unable to load included products for combos. Please retry.");
          setBundles([]);
          return;
        }

        (itemsData || []).forEach((row: any) => {
          rawCountsByBundle.set(row.bundle_id, (rawCountsByBundle.get(row.bundle_id) || 0) + 1);
          if (row.products && row.products.is_active !== false) {
            const list = itemsByBundle.get(row.bundle_id) || [];
            list.push({
              id: row.id,
              quantity: Math.max(1, Number(row.quantity || 1)),
              product: row.products,
            });
            itemsByBundle.set(row.bundle_id, list);
          }
        });
      }

      const combinedBundles: BundleWithItems[] = activeBundles.map((b) => {
        const activeItems = itemsByBundle.get(b.id) || [];
        const rawCount = rawCountsByBundle.get(b.id) || 0;
        const hasUnavailableItem = activeItems.length === 0 || activeItems.length < rawCount;
        const outOfStock = activeItems.some(
          (it) =>
            it.product.stock_quantity !== null &&
            it.product.stock_quantity !== undefined &&
            it.product.stock_quantity < it.quantity
        );
        const computedItemTotal = activeItems.reduce(
          (sum, it) => sum + Number(it.product.price || 0) * it.quantity,
          0
        );
        const accurateOriginalTotal =
          computedItemTotal > 0 ? computedItemTotal : Number(b.original_total || 0);

        return {
          ...b,
          kind: "bundle",
          original_total: accurateOriginalTotal,
          items: activeItems,
          hasUnavailableItem,
          outOfStock,
        };
      });

      const bundleSlugs = new Set(combinedBundles.map((b) => b.slug));
      const standaloneCombos: BundleWithItems[] = (comboProducts || [])
        .filter((cp: any) => !bundleSlugs.has(cp.slug))
        .map((cp: any) => {
          const outOfStock =
            cp.stock_quantity !== null && cp.stock_quantity !== undefined && Number(cp.stock_quantity) <= 0;
          const ingredientLines = (cp.ingredients || "")
            .split(/\r?\n|,/)
            .map((s: string) => s.trim())
            .filter(Boolean);

          return {
            id: cp.id,
            kind: "combo_product",
            name: cp.name,
            slug: cp.slug,
            description: cp.short_description || null,
            image_url: cp.image_url || null,
            bundle_price: Number(cp.price || 0),
            original_total: Number(cp.original_price || cp.price || 0),
            is_active: true,
            items: [],
            outOfStock,
            fallbackLines: ingredientLines,
          };
        });

      setBundles([...combinedBundles, ...standaloneCombos]);
    } catch (e) {
      console.warn("Error loading bundles:", e);
      setError("Unable to load curated combos right now. Please try again.");
      setBundles([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBundles();
  }, [loadBundles]);

  const handleAddBundleToCart = async (bundle: BundleWithItems) => {
    if (bundle.kind === "bundle" && (bundle.hasUnavailableItem || bundle.items.length === 0)) {
      toast.error("One or more products in this combo are currently unavailable.");
      return;
    }
    if (bundle.outOfStock) {
      toast.error("This combo is currently out of stock.");
      return;
    }

    setAddingId(bundle.id);
    try {
      if (bundle.kind === "combo_product") {
        await addToCart(bundle.id, 1);
      } else {
        await addBundleToCart(bundle.id, 1);
      }
    } catch {
      toast.error("Could not add combo to cart. Please try again.");
    } finally {
      setAddingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <SEOHead
        title="Super Saver Bundles & Combos"
        description="Discover curated Ayurvedic superfood combos and daily wellness bundles. Save more with plant-powered nutrition sets."
        url="https://leafandkernel.com/bundles"
      />
      <Header />

      <main>
        <div className="bg-primary py-12 text-center text-primary-foreground">
          <div className="container">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wider uppercase text-leaf-light bg-leaf-light/10 px-3 py-1 rounded-full mb-3">
              <Sparkles size={14} /> Value Packs &amp; Wellness Routines
            </span>
            <h1 className="text-3xl md:text-4xl font-heading font-bold">
              Curated Superfood Combos
            </h1>
            <p className="text-primary-foreground/80 mt-2 max-w-lg mx-auto text-sm md:text-base">
              Synergistic Ayurvedic combinations crafted for daily health routines — with built-in bundle savings.
            </p>
          </div>
        </div>

        <div className="container py-8 md:py-12">
          <nav className="flex items-center gap-2 text-xs md:text-sm text-muted-foreground mb-8">
            <Link to="/" className="hover:text-secondary">Home</Link>
            <ChevronRight size={14} />
            <Link to="/shop" className="hover:text-secondary">Shop</Link>
            <ChevronRight size={14} />
            <span className="text-foreground font-medium">Bundles &amp; Combos</span>
          </nav>

          {loading ? (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              {[...Array(3)].map((_, i) => (
                <div key={i} className="h-96 bg-muted rounded-2xl animate-pulse" />
              ))}
            </div>
          ) : error ? (
            <div className="text-center py-14 bg-muted/40 rounded-2xl max-w-md mx-auto p-8 border border-border">
              <AlertCircle size={44} className="text-destructive mx-auto mb-3" />
              <h2 className="text-xl font-heading font-bold text-foreground">Could Not Load Combos</h2>
              <p className="text-muted-foreground text-sm mt-2">{error}</p>
              <button
                type="button"
                onClick={loadBundles}
                className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-forest-light transition-colors text-sm"
              >
                <RefreshCw size={15} /> Try Again
              </button>
            </div>
          ) : bundles.length === 0 ? (
            <div className="text-center py-16 bg-muted/50 rounded-2xl max-w-md mx-auto p-8 border border-border">
              <Package size={48} className="text-muted-foreground mx-auto mb-4" />
              <h2 className="text-xl font-heading font-bold text-foreground">No Active Combos Currently</h2>
              <p className="text-muted-foreground text-sm mt-2">
                Our seasonal bundles are being updated. Explore our full catalog of single-origin superfoods in the shop.
              </p>
              <Link
                to="/shop"
                className="mt-6 inline-flex items-center gap-2 px-6 py-2.5 bg-secondary text-secondary-foreground font-semibold rounded-lg hover:bg-leaf transition-colors text-sm"
              >
                Explore Single Superfoods
              </Link>
            </div>
          ) : (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">
              {bundles.map((bundle, i) => {
                const savings = Math.max(0, Number(bundle.original_total) - Number(bundle.bundle_price));
                const discountPct =
                  bundle.original_total > Number(bundle.bundle_price) && bundle.original_total > 0
                    ? Math.round((savings / Number(bundle.original_total)) * 100)
                    : 0;
                const isAdding = addingId === bundle.id;
                const heroImg = bundle.image_url || bundle.items[0]?.product?.image_url || null;
                const heroSlug = bundle.kind === "combo_product" ? bundle.slug : bundle.items[0]?.product?.slug || bundle.slug;
                const unpurchasable = Boolean(bundle.hasUnavailableItem || bundle.outOfStock);

                return (
                  <motion.div
                    key={bundle.id}
                    id={bundle.slug}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.08 }}
                    className="bg-card border border-border rounded-2xl overflow-hidden shadow-sm hover:shadow-md transition-all flex flex-col justify-between"
                  >
                    <div>
                      <div className="relative aspect-video bg-cream-dark overflow-hidden">
                        <ProductImage
                          src={heroImg}
                          slug={heroSlug}
                          name={bundle.name}
                          className="w-full h-full object-cover"
                        />
                        {discountPct > 0 && (
                          <span className="absolute top-3 left-3 bg-secondary text-secondary-foreground text-xs font-bold px-3 py-1 rounded-full shadow-md">
                            Save {discountPct}% (₹{savings.toFixed(0)})
                          </span>
                        )}
                      </div>

                      <div className="p-6">
                        {bundle.kind === "combo_product" ? (
                          <Link to={`/product/${bundle.slug}`}>
                            <h2 className="text-xl font-heading font-bold text-foreground mb-2 hover:text-secondary transition-colors">
                              {bundle.name}
                            </h2>
                          </Link>
                        ) : (
                          <h2 className="text-xl font-heading font-bold text-foreground mb-2">
                            {bundle.name}
                          </h2>
                        )}
                        {bundle.description && (
                          <p className="text-muted-foreground text-xs md:text-sm line-clamp-2 mb-4">
                            {bundle.description}
                          </p>
                        )}

                        {bundle.items.length > 0 && (
                          <div className="border-t border-border pt-4 mb-4">
                            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2.5">
                              Included in this Combo:
                            </p>
                            <ul className="space-y-2">
                              {bundle.items.map((item) => (
                                <li key={item.id} className="flex items-center justify-between text-xs text-foreground gap-2">
                                  <Link
                                    to={`/product/${item.product.slug}`}
                                    className="flex items-center gap-2 truncate hover:text-secondary transition-colors"
                                  >
                                    <Check size={14} className="text-secondary shrink-0" />
                                    <span className="truncate">{item.product.name}</span>
                                  </Link>
                                  <span className="text-muted-foreground font-medium shrink-0">
                                    Qty: {item.quantity} · ₹{Number(item.product.price).toFixed(0)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {bundle.kind === "combo_product" && bundle.fallbackLines && bundle.fallbackLines.length > 0 && (
                          <div className="border-t border-border pt-4 mb-4">
                            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2.5">
                              Included in this Pack:
                            </p>
                            <ul className="space-y-1.5">
                              {bundle.fallbackLines.map((line) => (
                                <li key={line} className="flex items-center gap-2 text-xs text-foreground">
                                  <Check size={14} className="text-secondary shrink-0" />
                                  <span>{line}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="p-6 pt-0 border-t border-border mt-auto">
                      <div className="flex items-baseline justify-between py-4">
                        <div>
                          <span className="text-xs text-muted-foreground block">Combo Price</span>
                          <span className="text-2xl font-bold font-heading text-primary">
                            ₹{Number(bundle.bundle_price).toFixed(0)}
                          </span>
                        </div>
                        {bundle.original_total > bundle.bundle_price && (
                          <div className="text-right">
                            <span className="text-xs text-muted-foreground block">Standard Price</span>
                            <span className="text-sm text-muted-foreground line-through">
                              ₹{Number(bundle.original_total).toFixed(0)}
                            </span>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleAddBundleToCart(bundle)}
                        disabled={isAdding || unpurchasable}
                        className="w-full py-3 bg-secondary text-secondary-foreground font-semibold rounded-lg hover:bg-leaf transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 text-sm"
                      >
                        {isAdding ? (
                          <>
                            <Loader2 size={16} className="animate-spin" />
                            Adding to Cart...
                          </>
                        ) : bundle.outOfStock ? (
                          "Currently Out of Stock"
                        ) : bundle.hasUnavailableItem ? (
                          "Currently Unavailable"
                        ) : (
                          <>
                            <ShoppingBag size={16} />
                            Add Combo to Cart
                          </>
                        )}
                      </button>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default Bundles;
