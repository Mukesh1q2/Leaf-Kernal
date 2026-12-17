import { createContext, useContext, useState, useEffect, ReactNode, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./AuthContext";
import { toast } from "sonner";
import { emitCommerceEvent } from "@/lib/commerceEvents";
import { trackActivity } from "@/lib/activity";

export interface CartItem {
  id: string;
  product_id: string;
  quantity: number;
  product: {
    id: string;
    name: string;
    price: number;
    original_price: number | null;
    image_url: string | null;
    slug: string;
    category_id?: string | null;
    stock_quantity?: number | null;
  };
}

export interface CartBundleComponentItem {
  product_id: string;
  quantity: number;
  product_name?: string;
  category_id?: string | null;
  unit_price?: number;
  stock_quantity?: number | null;
}

export interface CartBundleItem {
  id: string;
  bundle_id: string;
  quantity: number;
  bundle: {
    id: string;
    name: string;
    slug: string;
    image_url: string | null;
    bundle_price: number;
    original_total: number;
    items: CartBundleComponentItem[];
  };
}

interface CartContextType {
  items: CartItem[];
  bundleItems: CartBundleItem[];
  loading: boolean;
  itemCount: number;
  subtotal: number;
  addToCart: (productId: string, quantity?: number) => Promise<void>;
  removeFromCart: (productId: string) => Promise<void>;
  updateQuantity: (productId: string, quantity: number) => Promise<void>;
  addBundleToCart: (bundleId: string, quantity?: number) => Promise<void>;
  removeBundleFromCart: (bundleId: string) => Promise<void>;
  updateBundleQuantity: (bundleId: string, quantity: number) => Promise<void>;
  clearCart: () => Promise<void>;
  refreshCart: () => Promise<void>;
}

const GUEST_CART_KEY = "leaf_kernel_guest_cart";
const GUEST_BUNDLES_KEY = "leaf_kernel_guest_bundles";

interface GuestCartItem {
  product_id: string;
  quantity: number;
}

interface GuestBundleItem {
  bundle_id: string;
  quantity: number;
}

function readJsonStorage<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeJsonStorage<T>(key: string, value: T[]) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

const getGuestCart = (): GuestCartItem[] => readJsonStorage<GuestCartItem>(GUEST_CART_KEY);
const saveGuestCart = (cart: GuestCartItem[]) => writeJsonStorage(GUEST_CART_KEY, cart);

const getGuestBundles = (): GuestBundleItem[] => readJsonStorage<GuestBundleItem>(GUEST_BUNDLES_KEY);
const saveGuestBundles = (bundles: GuestBundleItem[]) => writeJsonStorage(GUEST_BUNDLES_KEY, bundles);

const CartContext = createContext<CartContextType>({
  items: [],
  bundleItems: [],
  loading: false,
  itemCount: 0,
  subtotal: 0,
  addToCart: async () => {},
  removeFromCart: async () => {},
  updateQuantity: async () => {},
  addBundleToCart: async () => {},
  removeBundleFromCart: async () => {},
  updateBundleQuantity: async () => {},
  clearCart: async () => {},
  refreshCart: async () => {},
});

export const useCart = () => useContext(CartContext);

async function hydrateBundleDetails(
  rawBundles: { id: string; bundle_id: string; quantity: number }[]
): Promise<CartBundleItem[]> {
  if (rawBundles.length === 0) return [];
  const bundleIds = Array.from(new Set(rawBundles.map((b) => b.bundle_id)));

  const { data: bundlesData } = await supabase
    .from("product_bundles")
    .select("id, name, slug, image_url, bundle_price, original_total, is_active")
    .in("id", bundleIds)
    .eq("is_active", true);

  if (!bundlesData || bundlesData.length === 0) return [];

  const { data: componentData } = await supabase
    .from("bundle_items")
    .select("bundle_id, product_id, quantity, products(name, price, category_id, stock_quantity, is_active)")
    .in("bundle_id", bundleIds);

  const itemsByBundle = new Map<string, CartBundleComponentItem[]>();
  const rawCounts = new Map<string, number>();
  (componentData || []).forEach((row: any) => {
    rawCounts.set(row.bundle_id, (rawCounts.get(row.bundle_id) || 0) + 1);
    if (!row.products || row.products.is_active === false) return;
    const list = itemsByBundle.get(row.bundle_id) || [];
    list.push({
      product_id: row.product_id,
      quantity: Math.max(1, Number(row.quantity || 1)),
      product_name: row.products?.name,
      category_id: row.products?.category_id ?? null,
      unit_price: Number(row.products?.price ?? 0),
      stock_quantity: row.products?.stock_quantity ?? null,
    });
    itemsByBundle.set(row.bundle_id, list);
  });

  const bundleMap = new Map(bundlesData.map((b: any) => [b.id, b]));
  return rawBundles
    .filter((rb) => bundleMap.has(rb.bundle_id))
    .filter((rb) => {
      const activeItems = itemsByBundle.get(rb.bundle_id) || [];
      const expectedCount = rawCounts.get(rb.bundle_id) || 0;
      return activeItems.length > 0 && activeItems.length >= expectedCount;
    })
    .map((rb) => {
      const b = bundleMap.get(rb.bundle_id)!;
      const items = itemsByBundle.get(b.id) || [];
      return {
        id: rb.id,
        bundle_id: rb.bundle_id,
        quantity: rb.quantity,
        bundle: {
          id: b.id,
          name: b.name,
          slug: b.slug,
          image_url: b.image_url,
          bundle_price: Number(b.bundle_price),
          original_total: Number(b.original_total),
          items,
        },
      };
    });
}

export const CartProvider = ({ children }: { children: ReactNode }) => {
  const { user } = useAuth();
  const [items, setItems] = useState<CartItem[]>([]);
  const [bundleItems, setBundleItems] = useState<CartBundleItem[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchGuestCart = useCallback(async () => {
    const localItems = getGuestCart();
    const localBundles = getGuestBundles();

    if (localItems.length === 0 && localBundles.length === 0) {
      setItems([]);
      setBundleItems([]);
      return;
    }
    setLoading(true);

    if (localItems.length > 0) {
      const productIds = localItems.map((i) => i.product_id);
      const { data: products } = await supabase
        .from("products")
        .select("id, name, price, original_price, image_url, slug, category_id, stock_quantity")
        .in("id", productIds);

      const prodMap = new Map((products || []).map((p) => [p.id, p]));
      const cartItems: CartItem[] = localItems
        .filter((i) => prodMap.has(i.product_id))
        .map((i) => ({
          id: `guest-${i.product_id}`,
          product_id: i.product_id,
          quantity: i.quantity,
          product: prodMap.get(i.product_id)!,
        }));
      setItems(cartItems);
    } else {
      setItems([]);
    }

    if (localBundles.length > 0) {
      const hydrated = await hydrateBundleDetails(
        localBundles.map((b) => ({
          id: `guest-bundle-${b.bundle_id}`,
          bundle_id: b.bundle_id,
          quantity: b.quantity,
        }))
      );
      setBundleItems(hydrated);
    } else {
      setBundleItems([]);
    }

    setLoading(false);
  }, []);

  const syncGuestCartToUser = useCallback(async (userId: string): Promise<{ failedCount: number }> => {
    let failedCount = 0;

    const localItems = getGuestCart();
    if (localItems.length > 0) {
      const failedItems: typeof localItems = [];
      for (const item of localItems) {
        const { data: existing, error: selErr } = await supabase
          .from("cart_items")
          .select("id, quantity")
          .eq("user_id", userId)
          .eq("product_id", item.product_id)
          .maybeSingle();

        if (selErr) {
          failedItems.push(item);
          continue;
        }

        const { error: writeErr } = existing
          ? await supabase
              .from("cart_items")
              .update({ quantity: existing.quantity + item.quantity })
              .eq("id", existing.id)
          : await supabase
              .from("cart_items")
              .insert({ user_id: userId, product_id: item.product_id, quantity: item.quantity });

        if (writeErr) {
          failedItems.push(item);
        }
      }

      if (failedItems.length > 0) {
        saveGuestCart(failedItems);
        failedCount += failedItems.length;
      } else {
        localStorage.removeItem(GUEST_CART_KEY);
      }
    }

    const localBundles = getGuestBundles();
    if (localBundles.length > 0) {
      const failedBundles: typeof localBundles = [];
      for (const b of localBundles) {
        const { data: existingBundle, error: selErr } = await (supabase as any)
          .from("cart_bundles")
          .select("id, quantity")
          .eq("user_id", userId)
          .eq("bundle_id", b.bundle_id)
          .maybeSingle();

        if (selErr) {
          failedBundles.push(b);
          continue;
        }

        const { error: writeErr } = existingBundle
          ? await (supabase as any)
              .from("cart_bundles")
              .update({ quantity: existingBundle.quantity + b.quantity })
              .eq("id", existingBundle.id)
          : await (supabase as any)
              .from("cart_bundles")
              .insert({ user_id: userId, bundle_id: b.bundle_id, quantity: b.quantity });

        if (writeErr) {
          failedBundles.push(b);
        }
      }

      if (failedBundles.length > 0) {
        saveGuestBundles(failedBundles);
        failedCount += failedBundles.length;
      } else {
        localStorage.removeItem(GUEST_BUNDLES_KEY);
      }
    }

    return { failedCount };
  }, []);

  const fetchCart = useCallback(async () => {
    if (!user) {
      await fetchGuestCart();
      return;
    }
    setLoading(true);
    try {
      const { failedCount } = await syncGuestCartToUser(user.id);
      if (failedCount > 0) {
        toast.error("Some guest cart items could not be synced to your account and remain saved locally.");
      }

      const [
        { data: itemsData, error: itemsErr },
        { data: bundlesRaw, error: bundlesErr },
      ] = await Promise.all([
        supabase
          .from("cart_items")
          .select("id, product_id, quantity, products:product_id(id, name, price, original_price, image_url, slug, category_id, stock_quantity)")
          .eq("user_id", user.id),
        (supabase as any)
          .from("cart_bundles")
          .select("id, bundle_id, quantity")
          .eq("user_id", user.id),
      ]);

      if (itemsErr || bundlesErr) {
        toast.error("Could not load all cart items. Please refresh the page.");
      }

      if (itemsData) {
        setItems(
          itemsData
            .map((item: any) => ({ ...item, product: item.products }))
            .filter((item: any) => item.product)
        );
      }

      if (bundlesRaw) {
        const hydratedBundles = await hydrateBundleDetails(bundlesRaw);
        if (hydratedBundles.length < bundlesRaw.length) {
          toast.info("Some unavailable combo items were removed from your cart.");
        }
        setBundleItems(hydratedBundles);
      }
    } finally {
      setLoading(false);
    }
  }, [user, fetchGuestCart, syncGuestCartToUser]);

  useEffect(() => {
    fetchCart();
  }, [fetchCart]);

  const itemCount =
    items.reduce((sum, i) => sum + i.quantity, 0) +
    bundleItems.reduce((sum, b) => sum + b.quantity, 0);

  const subtotal =
    items.reduce((sum, i) => sum + (i.product?.price ?? 0) * i.quantity, 0) +
    bundleItems.reduce((sum, b) => sum + (b.bundle?.bundle_price ?? 0) * b.quantity, 0);

  // Sync abandoned cart snapshot for authenticated users
  useEffect(() => {
    if (!user || (items.length === 0 && bundleItems.length === 0)) return;
    const timer = setTimeout(async () => {
      try {
        const snapshot = [
          ...items.map((i) => ({
            product_id: i.product_id,
            name: i.product.name,
            price: i.product.price,
            quantity: i.quantity,
            image_url: i.product.image_url,
          })),
          ...bundleItems.map((b) => ({
            bundle_id: b.bundle_id,
            name: b.bundle.name,
            price: b.bundle.bundle_price,
            quantity: b.quantity,
            image_url: b.bundle.image_url,
          })),
        ];
        await supabase.rpc("sync_abandoned_cart", {
          p_snapshot: snapshot,
          p_total: subtotal,
        });
      } catch {
        // Silently handle background abandoned cart sync
      }
    }, 2500);

    return () => clearTimeout(timer);
  }, [user, items, bundleItems, subtotal]);

  const getReservedInBundlesForProduct = (productId: string, excludeBundleId?: string) =>
    bundleItems
      .filter((b) => b.bundle_id !== excludeBundleId)
      .reduce((sum, b) => {
        const compUnits = (b.bundle.items || []).reduce(
          (inner, ci) => inner + (ci.product_id === productId ? ci.quantity : 0),
          0
        );
        return sum + compUnits * b.quantity;
      }, 0);

  const checkProductStock = async (productId: string, desiredQty: number): Promise<{ ok: boolean; price?: number }> => {
    const existingProduct = items.find((i) => i.product_id === productId)?.product;
    let stockQty = existingProduct?.stock_quantity;
    let prodName = existingProduct?.name || "This product";
    let price = existingProduct?.price;

    if (stockQty === undefined) {
      const { data } = await supabase
        .from("products")
        .select("id, name, price, stock_quantity")
        .eq("id", productId)
        .maybeSingle();
      if (data) {
        stockQty = data.stock_quantity;
        prodName = data.name;
        price = data.price;
      }
    }

    if (stockQty !== null && stockQty !== undefined) {
      const reservedInBundles = getReservedInBundlesForProduct(productId);
      const totalNeeded = desiredQty + reservedInBundles;
      if (stockQty <= 0) {
        toast.error(`${prodName} is currently out of stock.`);
        return { ok: false };
      }
      if (totalNeeded > stockQty) {
        const availableForStandalone = Math.max(0, stockQty - reservedInBundles);
        toast.error(
          reservedInBundles > 0
            ? `Only ${availableForStandalone} more unit${availableForStandalone === 1 ? "" : "s"} of ${prodName} available (${reservedInBundles} reserved in cart combos).`
            : `Only ${stockQty} unit${stockQty === 1 ? "" : "s"} of ${prodName} available.`
        );
        return { ok: false };
      }
    }
    return { ok: true, price };
  };

  const addToCart = async (productId: string, quantity = 1) => {
    const existing = items.find((i) => i.product_id === productId);
    const desiredQty = (existing?.quantity || 0) + quantity;
    const stockCheck = await checkProductStock(productId, desiredQty);
    if (!stockCheck.ok) return;

    if (!user) {
      const local = getGuestCart();
      const localExisting = local.find((i) => i.product_id === productId);
      if (localExisting) {
        localExisting.quantity += quantity;
      } else {
        local.push({ product_id: productId, quantity });
      }
      saveGuestCart(local);
      toast.success("Added to cart!");
      await fetchGuestCart();
      trackActivity("add_to_cart", productId, { quantity, guest: true });
      return;
    }

    const { error } = existing
      ? await supabase.from("cart_items").update({ quantity: existing.quantity + quantity }).eq("id", existing.id)
      : await supabase.from("cart_items").insert({ user_id: user.id, product_id: productId, quantity });

    if (error) {
      toast.error("Could not add item to cart. Please try again.");
      return;
    }
    emitCommerceEvent({
      eventName: "add_to_cart",
      itemId: productId,
      price: stockCheck.price || 0,
      quantity,
      totalValue: (stockCheck.price || 0) * quantity,
    });
    toast.success("Added to cart!");
    await fetchCart();
  };

  const removeFromCart = async (productId: string) => {
    const existingItem = items.find((i) => i.product_id === productId);
    if (!user) {
      const local = getGuestCart().filter((i) => i.product_id !== productId);
      saveGuestCart(local);
      emitCommerceEvent({
        eventName: "remove_from_cart",
        itemId: productId,
        quantity: existingItem?.quantity || 1,
        price: existingItem?.product.price || 0,
      });
      await fetchGuestCart();
      return;
    }
    const { error } = await supabase.from("cart_items").delete().eq("user_id", user.id).eq("product_id", productId);
    if (error) {
      toast.error("Could not remove item from cart. Please try again.");
      return;
    }
    emitCommerceEvent({
      eventName: "remove_from_cart",
      itemId: productId,
      quantity: existingItem?.quantity || 1,
      price: existingItem?.product.price || 0,
    });
    await fetchCart();
  };

  const updateQuantity = async (productId: string, quantity: number) => {
    if (quantity <= 0) {
      await removeFromCart(productId);
      return;
    }
    const stockCheck = await checkProductStock(productId, quantity);
    if (!stockCheck.ok) return;

    if (!user) {
      const local = getGuestCart();
      const existing = local.find((i) => i.product_id === productId);
      if (existing) {
        existing.quantity = quantity;
        saveGuestCart(local);
      }
      await fetchGuestCart();
      return;
    }
    const { error } = await supabase.from("cart_items").update({ quantity }).eq("user_id", user.id).eq("product_id", productId);
    if (error) {
      toast.error("Could not update item quantity. Please try again.");
      return;
    }
    await fetchCart();
  };

  const checkBundleStock = async (bundleId: string, desiredQty: number): Promise<boolean> => {
    const existingBundle = bundleItems.find((b) => b.bundle_id === bundleId)?.bundle;
    let components = existingBundle?.items;
    let bundlePrice = existingBundle?.bundle_price;

    if (!components) {
      const hydrated = await hydrateBundleDetails([{ id: bundleId, bundle_id: bundleId, quantity: desiredQty }]);
      if (hydrated.length === 0) {
        toast.error("This combo is currently unavailable.");
        return false;
      }
      components = hydrated[0].bundle.items;
      bundlePrice = hydrated[0].bundle.bundle_price;
    }

    if (!components || components.length === 0) {
      toast.error("This combo contains no active products.");
      return false;
    }

    for (const comp of components) {
      if (comp.stock_quantity !== null && comp.stock_quantity !== undefined) {
        const standaloneQty = items.find((i) => i.product_id === comp.product_id)?.quantity || 0;
        const otherBundlesQty = getReservedInBundlesForProduct(comp.product_id, bundleId);
        const needed = comp.quantity * desiredQty + standaloneQty + otherBundlesQty;
        if (comp.stock_quantity <= 0 || needed > comp.stock_quantity) {
          toast.error(
            `Not enough stock for ${comp.product_name || "combo item"} (only ${Math.max(0, comp.stock_quantity)} left including items already in your cart).`
          );
          return false;
        }
      }
    }
    void bundlePrice;
    return true;
  };

  const addBundleToCart = async (bundleId: string, quantity = 1) => {
    const existing = bundleItems.find((b) => b.bundle_id === bundleId);
    const desiredQty = (existing?.quantity || 0) + quantity;
    const ok = await checkBundleStock(bundleId, desiredQty);
    if (!ok) return;

    if (!user) {
      const local = getGuestBundles();
      const localExisting = local.find((b) => b.bundle_id === bundleId);
      if (localExisting) {
        localExisting.quantity += quantity;
      } else {
        local.push({ bundle_id: bundleId, quantity });
      }
      saveGuestBundles(local);
      toast.success("Bundle added to cart!");
      await fetchGuestCart();
      return;
    }

    const { error } = existing
      ? await (supabase as any)
          .from("cart_bundles")
          .update({ quantity: existing.quantity + quantity })
          .eq("id", existing.id)
      : await (supabase as any)
          .from("cart_bundles")
          .insert({ user_id: user.id, bundle_id: bundleId, quantity });

    if (error) {
      toast.error("Could not add bundle to cart. Please try again.");
      return;
    }
    toast.success("Bundle added to cart!");
    await fetchCart();
  };

  const removeBundleFromCart = async (bundleId: string) => {
    if (!user) {
      const local = getGuestBundles().filter((b) => b.bundle_id !== bundleId);
      saveGuestBundles(local);
      await fetchGuestCart();
      return;
    }
    const { error } = await (supabase as any)
      .from("cart_bundles")
      .delete()
      .eq("user_id", user.id)
      .eq("bundle_id", bundleId);
    if (error) {
      toast.error("Could not remove bundle from cart. Please try again.");
      return;
    }
    await fetchCart();
  };

  const updateBundleQuantity = async (bundleId: string, quantity: number) => {
    if (quantity <= 0) {
      await removeBundleFromCart(bundleId);
      return;
    }
    const ok = await checkBundleStock(bundleId, quantity);
    if (!ok) return;

    if (!user) {
      const local = getGuestBundles();
      const existing = local.find((b) => b.bundle_id === bundleId);
      if (existing) {
        existing.quantity = quantity;
        saveGuestBundles(local);
      }
      await fetchGuestCart();
      return;
    }
    const { error } = await (supabase as any)
      .from("cart_bundles")
      .update({ quantity })
      .eq("user_id", user.id)
      .eq("bundle_id", bundleId);
    if (error) {
      toast.error("Could not update bundle quantity. Please try again.");
      return;
    }
    await fetchCart();
  };

  const clearCart = async () => {
    if (!user) {
      localStorage.removeItem(GUEST_CART_KEY);
      localStorage.removeItem(GUEST_BUNDLES_KEY);
      setItems([]);
      setBundleItems([]);
      return;
    }
    const [{ error: itemsErr }, { error: bundlesErr }] = await Promise.all([
      supabase.from("cart_items").delete().eq("user_id", user.id),
      (supabase as any).from("cart_bundles").delete().eq("user_id", user.id),
    ]);
    if (itemsErr || bundlesErr) {
      toast.error("Could not clear your cart. Please refresh.");
      return;
    }
    setItems([]);
    setBundleItems([]);
  };

  return (
    <CartContext.Provider
      value={{
        items,
        bundleItems,
        loading,
        itemCount,
        subtotal,
        addToCart,
        removeFromCart,
        updateQuantity,
        addBundleToCart,
        removeBundleFromCart,
        updateBundleQuantity,
        clearCart,
        refreshCart: fetchCart,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};
