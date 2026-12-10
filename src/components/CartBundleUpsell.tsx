import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Sparkles, Plus } from "lucide-react";
import { useCart } from "@/contexts/CartContext";

const CartBundleUpsell = () => {
  const [bundles, setBundles] = useState<any[]>([]);
  const { addBundleToCart } = useCart();

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("product_bundles")
        .select("id,name,slug,image_url,bundle_price,original_total,description")
        .eq("is_active", true)
        .order("created_at", { ascending: false })
        .limit(2);
      setBundles(data || []);
    })();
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
          const savings = Number(b.original_total || 0) - Number(b.bundle_price || 0);
          const pct = b.original_total ? Math.round((savings / Number(b.original_total)) * 100) : 0;
          return (
            <div key={b.id} className="flex gap-3 p-3 bg-background rounded-lg border border-border">
              <Link to="/bundles" className="shrink-0">
                <img src={b.image_url || "/placeholder.svg"} alt={b.name} className="w-16 h-16 object-cover rounded-md" />
              </Link>
              <div className="flex-1 min-w-0">
                <Link to="/bundles" className="text-sm font-semibold line-clamp-1 hover:text-primary">
                  {b.name}
                </Link>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="font-bold text-foreground">₹{Number(b.bundle_price).toFixed(0)}</span>
                  <span className="text-xs text-muted-foreground line-through">₹{Number(b.original_total).toFixed(0)}</span>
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
