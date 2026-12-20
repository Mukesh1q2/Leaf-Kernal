import { useEffect, useState, useCallback } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Package,
  RefreshCw,
  ShoppingBag,
} from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import ProductImage from "@/components/ProductImage";
import { SEOHead } from "@/components/SEOHead";
import { supabase } from "@/integrations/supabase/client";
import { useCart } from "@/contexts/CartContext";
import { useToast } from "@/hooks/use-toast";
import { useStoreSettings } from "@/hooks/useStoreSettings";
import { deriveBundleContent } from "@/lib/bundleContent";

interface BundleDetailItem {
  id: string;
  product_id: string;
  quantity: number;
  product: {
    id: string;
    name: string;
    slug: string;
    price: number;
    image_url: string | null;
    stock_quantity: number | null;
    is_active: boolean | null;
  };
}

interface BundleDetailRecord {
  id: string;
  name: string;
  slug: string;
  short_summary?: string | null;
  description: string | null;
  bundle_price: number;
  is_active: boolean;
  is_value_pack?: boolean;
  image_url?: string | null;
  items: BundleDetailItem[];
  original_total: number;
  hasUnavailableItem: boolean;
  outOfStock: boolean;
}

const BundleDetail = () => {
  const { slug } = useParams<{ slug: string }>();
  const { addBundleToCart } = useCart();
  const { toast } = useToast();
  const { settings } = useStoreSettings();

  const [bundle, setBundle] = useState<BundleDetailRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  const loadBundle = useCallback(async () => {
    if (!slug) {
      setBundle(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const { data: bundleRow, error: bundleErr } = await supabase
        .from("product_bundles")
        .select("*")
        .eq("slug", slug)
        .eq("is_active", true)
        .maybeSingle();

      if (bundleErr) {
        setError(bundleErr.message || "Could not load this combo right now.");
        setBundle(null);
        setLoading(false);
        return;
      }

      if (!bundleRow) {
        setBundle(null);
        setLoading(false);
        return;
      }

      const { data: itemRows, error: itemErr } = await supabase
        .from("bundle_items")
        .select("id, bundle_id, product_id, quantity, products(id, name, slug, price, image_url, stock_quantity, is_active)")
        .eq("bundle_id", bundleRow.id);

      if (itemErr) {
        setError(itemErr.message || "Could not load combo items.");
        setBundle(null);
        setLoading(false);
        return;
      }

      const allItems = (itemRows || []).filter((r: any) => r.products);
      const activeItems: BundleDetailItem[] = allItems
        .filter((r: any) => r.products.is_active !== false)
        .map((r: any) => ({
          id: r.id,
          product_id: r.product_id,
          quantity: Math.max(1, Number(r.quantity || 1)),
          product: r.products,
        }));

      const hasUnavailableItem =
        allItems.length === 0 || activeItems.length !== allItems.length;

      const outOfStock = activeItems.some(
        (it) =>
          it.product.stock_quantity !== null &&
          Number(it.product.stock_quantity) < it.quantity
      );

      const original_total = activeItems.reduce(
        (sum, it) => sum + Number(it.product.price || 0) * it.quantity,
        0
      );

      setBundle({
        ...(bundleRow as any),
        items: activeItems,
        original_total,
        hasUnavailableItem,
        outOfStock,
      });
    } catch (err: any) {
      setError(err?.message || "Unexpected error loading combo.");
      setBundle(null);
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void loadBundle();
  }, [loadBundle]);

  const handleAddToCart = async () => {
    if (!bundle) return;
    if (bundle.hasUnavailableItem) {
      toast({
        title: "Combo unavailable",
        description: "One or more products in this combo are no longer active.",
        variant: "destructive",
      });
      return;
    }
    if (bundle.outOfStock) {
      toast({
        title: "Out of stock",
        description: "One or more items in this combo are currently out of stock.",
        variant: "destructive",
      });
      return;
    }

    setAdding(true);
    try {
      await addBundleToCart(
        bundle.id,
        bundle.items.map((it) => ({
          product_id: it.product_id,
          quantity: it.quantity,
        })),
        1
      );
      toast({
        title: "Combo added to cart",
        description: `${bundle.name} (₹${Number(bundle.bundle_price).toFixed(0)}) has been added.`,
      });
    } catch (err: any) {
      toast({
        title: "Could not add combo",
        description: err?.message || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setAdding(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Header />
        <main className="flex-1 container py-12">
          <div className="h-96 bg-muted rounded-2xl animate-pulse" />
        </main>
        <Footer />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Header />
        <main className="flex-1 container py-16 text-center max-w-md mx-auto">
          <AlertCircle size={44} className="text-destructive mx-auto mb-3" />
          <h1 className="text-2xl font-heading font-bold text-foreground">Could Not Load Combo</h1>
          <p className="text-sm text-muted-foreground mt-2">{error}</p>
          <button
            type="button"
            onClick={loadBundle}
            className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground rounded-lg text-sm font-semibold"
          >
            <RefreshCw size={15} /> Retry
          </button>
        </main>
        <Footer />
      </div>
    );
  }

  if (!bundle) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Header />
        <main className="flex-1 container py-16 text-center max-w-md mx-auto">
          <Package size={48} className="text-muted-foreground mx-auto mb-4" />
          <h1 className="text-2xl font-heading font-bold text-foreground">Combo Not Found</h1>
          <p className="text-sm text-muted-foreground mt-2">
            This combo or value pack is no longer active or the link may be incorrect.
          </p>
          <Link
            to="/bundles"
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground rounded-lg text-sm font-semibold hover:bg-forest-light transition-colors"
          >
            <ArrowLeft size={15} /> Browse Active Combos
          </Link>
        </main>
        <Footer />
      </div>
    );
  }

  const savings = Math.max(0, bundle.original_total - Number(bundle.bundle_price));
  const discountPct =
    bundle.original_total > Number(bundle.bundle_price) && bundle.original_total > 0
      ? Math.round((savings / bundle.original_total) * 100)
      : 0;
  const heroImg = bundle.image_url || bundle.items[0]?.product?.image_url || null;
  const heroSlug = bundle.items[0]?.product?.slug || bundle.slug;
  const unpurchasable = bundle.hasUnavailableItem || bundle.outOfStock;
  const contentLayout = deriveBundleContent(bundle);

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SEOHead
        title={`${bundle.name} | Combos & Bundles`}
        description={contentLayout.summary}
        image={heroImg || undefined}
        canonicalUrl={`https://www.leafandkernel.com/bundles/${bundle.slug}`}
      />
      <Header />
      <main className="flex-1 container py-8 md:py-12">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-muted-foreground mb-6">
          <Link to="/" className="hover:text-secondary">Home</Link>
          <ChevronRight size={14} />
          <Link to="/bundles" className="hover:text-secondary">Combos &amp; Bundles</Link>
          <ChevronRight size={14} />
          <span className="text-foreground truncate">{bundle.name}</span>
        </nav>

        <div className="grid md:grid-cols-2 gap-8 lg:gap-12 items-start">
          <div className="relative aspect-square bg-cream-dark rounded-2xl overflow-hidden border border-border">
            <ProductImage
              src={heroImg}
              slug={heroSlug}
              name={bundle.name}
              className="w-full h-full object-cover"
            />
            {discountPct > 0 && (
              <span className="absolute top-4 left-4 bg-secondary text-secondary-foreground text-sm font-bold px-3 py-1.5 rounded-full shadow">
                Save {discountPct}% (₹{savings.toFixed(0)})
              </span>
            )}
            {bundle.is_value_pack && (
              <span className="absolute top-4 right-4 bg-primary text-primary-foreground text-xs font-semibold px-3 py-1 rounded-full">
                Value Pack
              </span>
            )}
          </div>

          <div className="space-y-6">
            <div>
              <span className="text-xs font-semibold uppercase tracking-widest text-secondary">
                {bundle.is_value_pack ? "Value Pack" : "Curated Combo"}
              </span>
              <h1 className="text-3xl md:text-4xl font-heading font-bold text-foreground mt-1">
                {bundle.name}
              </h1>
              <p className="text-muted-foreground mt-3 leading-relaxed">
                {contentLayout.summary}
              </p>
            </div>

            <div className="flex items-baseline gap-3">
              <span className="text-3xl font-bold font-heading text-primary">
                ₹{Number(bundle.bundle_price).toFixed(0)}
              </span>
              {bundle.original_total > bundle.bundle_price && (
                <>
                  <span className="text-lg text-muted-foreground line-through">
                    ₹{bundle.original_total.toFixed(0)}
                  </span>
                  <span className="text-xs font-semibold text-secondary bg-leaf/10 px-2 py-1 rounded">
                    Save ₹{savings.toFixed(0)}
                  </span>
                </>
              )}
            </div>

            <div className="border border-border rounded-xl p-5 bg-card space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                Included Active Products ({bundle.items.length})
              </h2>
              {bundle.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">No active products currently available in this combo.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {bundle.items.map((item) => {
                    const itemInStock =
                      item.product.stock_quantity === null ||
                      Number(item.product.stock_quantity) >= item.quantity;
                    return (
                      <li key={item.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Check size={16} className="text-secondary shrink-0" />
                          <div className="min-w-0">
                            <Link
                              to={`/product/${item.product.slug}`}
                              className="font-medium text-sm text-foreground hover:text-secondary transition-colors block truncate"
                            >
                              {item.product.name}
                            </Link>
                            <span className="text-xs text-muted-foreground">
                              Qty: {item.quantity} · ₹{Number(item.product.price).toFixed(0)} each
                              {!itemInStock && " · Out of stock"}
                            </span>
                          </div>
                        </div>
                        <span className="text-sm font-semibold text-foreground shrink-0">
                          ₹{(Number(item.product.price) * item.quantity).toFixed(0)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <button
              type="button"
              onClick={handleAddToCart}
              disabled={adding || unpurchasable}
              className="w-full py-3.5 bg-secondary text-secondary-foreground font-semibold rounded-lg hover:bg-leaf transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-50"
            >
              {adding ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  Adding Combo...
                </>
              ) : bundle.outOfStock ? (
                "Currently Out of Stock"
              ) : bundle.hasUnavailableItem ? (
                "Currently Unavailable"
              ) : (
                <>
                  <ShoppingBag size={18} />
                  Add Combo to Cart — ₹{Number(bundle.bundle_price).toFixed(0)}
                </>
              )}
            </button>

            <p className="text-xs text-muted-foreground">
              {settings.return_policy_summary}{" "}
              <Link to="/return-policy" className="underline text-secondary hover:opacity-80">
                View Return Policy
              </Link>
            </p>
          </div>
        </div>

        {contentLayout.hasLongDescription && contentLayout.longDescription && (
          <section className="mt-10 border border-border rounded-2xl bg-card overflow-hidden">
            <button
              type="button"
              aria-expanded={detailsExpanded}
              aria-controls="bundle-more-details-panel"
              onClick={() => setDetailsExpanded((prev) => !prev)}
              className="w-full px-6 py-4 flex items-center justify-between text-left hover:bg-muted/40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary focus-visible:ring-inset"
            >
              <span className="font-heading font-semibold text-base text-foreground">
                More about this combo
              </span>
              <ChevronDown
                size={18}
                aria-hidden="true"
                className={`text-muted-foreground transition-transform ${detailsExpanded ? "rotate-180" : ""}`}
              />
            </button>
            {detailsExpanded && (
              <div
                id="bundle-more-details-panel"
                className="px-6 pb-6 pt-2 border-t border-border/60 text-sm text-muted-foreground leading-relaxed whitespace-pre-line max-w-3xl"
              >
                {contentLayout.longDescription}
              </div>
            )}
          </section>
        )}
      </main>
      <Footer />
    </div>
  );
};

export default BundleDetail;
