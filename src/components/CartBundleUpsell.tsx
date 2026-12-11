import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Sparkles, Plus } from "lucide-react";
import { useCart } from "@/contexts/CartContext";
import ProductImage from "@/components/ProductImage";

const CartBundleUpsell = () => {
  const [bundles, setBundles] = useState<any[]>([]);
  const { addBundleToCart } = useCart();

  useEffect(() => {
    let mounted = true;
    (async () => {
      const { data, error } = await supabase
        .from("product_bundles")
        .select(
          "id, name, slug, image_url, bundle_price, original_total, description, bundle_items(quantity, products(slug, image_url, price, is_active, stock_quantity))"
        )
        .eq("is_active", true)
        .order("created_at", { ascending: false })
        .limit(2);

      if (!mounted || error || !data) return;

      const usable = data.filter((b: any) => {
        const items = Array.isArray(b.bundle_items) ? b.bundle_items : [];
        return (
          items.length > 0 &&
          items.every(
            (it: any) =>
              it.products &&
              it.products.is_active !== false &&
              (it.products.stock_quantity === null ||
                it.products.stock_quantity === undefined ||
                it.products.stock_quantity >= (it.quantity || 1))
          )
        );
      });

      setBundles(usable);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  if (bundles.length === 0) return null;

  return (
    <div className="mt-6 p-4 rounded-xl border border-secondary/30 bg-secondary/5">
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Sparkles size={16} className="text-secondary" />
          <h3 className="font-heading font-semibold text-sm">Super Saver Combos</h3>
        </div>
        <Link to="/bundles" className="text-xs font-medium text-primary hover:underline">
          View all combos
        </Link>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        {bundles.map((b) => {
          const items = Array.isArray(b.bundle_items) ? b.bundle_items : [];
          const computedOrig = items.reduce(
            (sum: number, it: any) => sum + Number(it.products?.price || 0) * Number(it.quantity || 1),
            0
          );
          const originalTotal = computedOrig > 0 ? computedOrig : Number(b.original_total || 0);
          const savings = Math.max(0, originalTotal - Number(b.bundle_price || 0));
          const pct = originalTotal > Number(b.bundle_price || 0) && originalTotal > 0 ? Math.round((savings / originalTotal) * 100) : 0;
          const thumb = b.image_url || items[0]?.products?.image_url || null;
          const thumbSlug = items[0]?.products?.slug || b.slug;

          return (
            <div key={b.id} className="flex gap-3 p-3 bg-background rounded-lg border border-border">
              <Link to="/bundles" className="shrink-0 w-16 h-16 rounded-md overflow-hidden bg-cream-dark">
                <ProductImage src={thumb} slug={thumbSlug} name={b.name} className="w-full h-full object-cover" />
              </Link>
              <div className="flex-1 min-w-0">
                <Link to="/bundles" className="text-sm font-semibold line-clamp-1 hover:text-primary">
                  {b.name}
                </Link>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="font-bold text-foreground">₹{Number(b.bundle_price).toFixed(0)}</span>
                  {originalTotal > Number(b.bundle_price) && (
                    <span className="text-xs text-muted-foreground line-through">₹{originalTotal.toFixed(0)}</span>
                  )}
                </div>
                {savings > 0 && <p className="text-xs text-primary font-semibold mt-0.5">Save ₹{savings.toFixed(0)} ({pct}%)</p>}
                <button
                  type="button"
                  onClick={() => addBundleToCart(b.id, 1)}
                  className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded bg-primary text-primary-foreground hover:bg-forest-light transition-colors"
                >
                  <Plus size={12} /> Add Combo
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default CartBundleUpsell;
