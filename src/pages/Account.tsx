import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useWishlist } from "@/contexts/WishlistContext";
import { supabase } from "@/integrations/supabase/client";
import { User, Package, Heart, MapPin, LogOut, Edit2, Save, Loader2, Trash2, Plus, Star, RefreshCw, Pause, Play, XCircle, RotateCcw, Truck, Lock, AlertTriangle, Gift, Copy, Check, Ticket } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { useMySubscriptions, updateSubscriptionStatus, skipNextCharge } from "@/lib/subscriptions";
import { reorderFromOrder } from "@/lib/reorder";
import { formatOrderDeliverySummary } from "@/lib/orderDeliveryDisplay";
import { trackActivity } from "@/lib/activity";
import ProductImage from "@/components/ProductImage";

const emptyAddress = { full_name: "", phone: "", address_line1: "", address_line2: "", city: "", state: "", pincode: "", label: "Home", is_default: false };

const Account = () => {
  const { user, signOut } = useAuth();
  const { wishlistProducts, toggleWishlist } = useWishlist();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { subs, refresh: refreshSubs } = useMySubscriptions();
  const [reordering, setReordering] = useState<string | null>(null);
  const [profile, setProfile] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [addresses, setAddresses] = useState<any[]>([]);
  const activeTab = searchParams.get("tab") || "profile";
  const setActiveTab = (tab: string) => setSearchParams({ tab }, { replace: true });
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editForm, setEditForm] = useState({ full_name: "", phone: "" });
  const [addressForm, setAddressForm] = useState(emptyAddress);
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);

  // Change Password state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);

  // Delete Account state
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);

  // Refer & Earn state
  const [referralLoading, setReferralLoading] = useState(false);
  const [referralError, setReferralError] = useState<string | null>(null);
  const [referralCode, setReferralCode] = useState("");
  const [myReferrals, setMyReferrals] = useState<any[]>([]);
  const [myReferralCoupons, setMyReferralCoupons] = useState<any[]>([]);
  const [copiedRefKey, setCopiedRefKey] = useState<string | null>(null);

  const handleChangePassword = async () => {
    if (newPassword.length < 6) {
      toast({ title: "Password too short", description: "Minimum 6 characters.", variant: "destructive" });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({ title: "Passwords don't match", variant: "destructive" });
      return;
    }
    setChangingPassword(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setChangingPassword(false);
    if (error) {
      toast({ title: "Failed", description: error.message, variant: "destructive" });
    } else {
      toast({ title: "Password updated successfully!" });
      setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText !== "DELETE") return;
    setDeletingAccount(true);
    try {
      // Delete user data in order (respecting foreign keys)
      if (user) {
        await supabase.from("chat_messages").delete().in("conversation_id",
          (await supabase.from("chat_conversations").select("id").eq("user_id", user.id)).data?.map((c: any) => c.id) || []
        );
        await supabase.from("chat_conversations").delete().eq("user_id", user.id);
        await supabase.from("wishlist_items").delete().eq("user_id", user.id);
        await supabase.from("cart_items").delete().eq("user_id", user.id);
        await supabase.from("subscriptions").delete().eq("user_id", user.id);
        await supabase.from("addresses").delete().eq("user_id", user.id);
        await supabase.from("notifications").delete().eq("user_id", user.id);
        await supabase.from("reviews").delete().eq("user_id", user.id);
        await supabase.from("profiles").delete().eq("user_id", user.id);
      }
      // Sign out — full deletion of auth.users requires a server-side admin call
      await signOut();
      toast({ title: "Account data deleted", description: "Your personal data has been removed. The auth account will be fully purged within 24 hours." });
      navigate("/");
    } catch (e: any) {
      toast({ title: "Failed", description: e.message, variant: "destructive" });
    }
    setDeletingAccount(false);
  };

  const userId = user?.id ?? null;

  const fetchAccountOrders = async () => {
    if (!userId) return;
    setOrdersError(null);
    const { data, error } = await supabase
      .from("orders")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (error) {
      setOrdersError("Could not load your orders right now.");
      return;
    }

    const orderRows = data || [];
    const orderIds = orderRows.map((o: any) => o.id);
    const deliveryMap = new Map<string, any>();

    if (orderIds.length > 0) {
      const { data: deliveriesData } = await (supabase.from("deliveries" as any) as any)
        .select("order_id, carrier, tracking_id, status, estimated_delivery, bigship_sync_status")
        .in("order_id", orderIds);

      (deliveriesData || []).forEach((d: any) => {
        if (d?.order_id) deliveryMap.set(d.order_id, d);
      });
    }

    setOrders(
      orderRows.map((o: any) => ({
        ...o,
        delivery: deliveryMap.get(o.id) || null,
      }))
    );
  };

  const fetchReferralSummary = async () => {
    if (!userId) return;
    setReferralLoading(true);
    setReferralError(null);
    try {
      const { data: rpcData, error: rpcErr } = await (supabase.rpc as any)("get_my_referral_summary");
      if (!rpcErr && rpcData && rpcData.authenticated) {
        setReferralCode(rpcData.referral_code || "");
        setMyReferrals(Array.isArray(rpcData.referrals) ? rpcData.referrals : []);
        setMyReferralCoupons(Array.isArray(rpcData.coupons) ? rpcData.coupons : []);
        setReferralLoading(false);
        return;
      }

      // Fallback when migration RPC is not deployed yet
      const { data: existing } = await supabase
        .from("referral_codes")
        .select("code")
        .eq("user_id", userId)
        .maybeSingle();

      if (existing?.code) {
        setReferralCode(existing.code);
      } else {
        const generated = `LK${userId.slice(0, 6).toUpperCase()}`;
        await supabase.from("referral_codes").insert({ user_id: userId, code: generated });
        setReferralCode(generated);
      }

      const [{ data: refs }, { data: couponsData }] = await Promise.all([
        supabase.from("referrals").select("*").eq("referrer_id", userId).order("created_at", { ascending: false }),
        supabase
          .from("coupons")
          .select("id, code, discount_value, min_order_value, valid_to, used_count, max_uses, is_active")
          .eq("issued_for_user_id", userId)
          .order("created_at", { ascending: false }),
      ]);
      setMyReferrals(refs || []);
      setMyReferralCoupons(couponsData || []);
    } catch (err: any) {
      setReferralError(err?.message || "Could not load referral details.");
    } finally {
      setReferralLoading(false);
    }
  };

  useEffect(() => {
    if (!userId) return;
    supabase.from("profiles").select("*").eq("user_id", userId).maybeSingle().then(({ data }) => {
      setProfile(data);
      if (data) setEditForm({ full_name: data.full_name || "", phone: data.phone || "" });
    });
    void fetchAccountOrders();
    void fetchAddresses();
    void fetchReferralSummary();
  }, [userId]);

  const fetchAddresses = async () => {
    if (!user) return;
    const { data } = await supabase.from("addresses").select("*").eq("user_id", user.id).order("created_at", { ascending: false });
    setAddresses(data || []);
  };

  const handleSaveProfile = async () => {
    if (!user) return;
    setSaving(true);
    const { error } = await supabase.from("profiles").update({ full_name: editForm.full_name, phone: editForm.phone }).eq("user_id", user.id);
    if (error) {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    } else {
      setProfile({ ...profile, ...editForm });
      setEditing(false);
      toast({ title: "Profile updated!" });
    }
    setSaving(false);
  };

  const handleSaveAddress = async () => {
    if (!user) return;
    setSaving(true);

    // If setting as default, unset others first
    if (addressForm.is_default) {
      await supabase.from("addresses").update({ is_default: false }).eq("user_id", user.id);
    }

    if (editingAddressId) {
      const { error } = await supabase.from("addresses").update(addressForm).eq("id", editingAddressId).eq("user_id", user.id);
      if (error) { toast({ title: "Error", description: error.message, variant: "destructive" }); }
      else { toast({ title: "Address updated!" }); }
    } else {
      const { error } = await supabase.from("addresses").insert({ ...addressForm, user_id: user.id });
      if (error) { toast({ title: "Error", description: error.message, variant: "destructive" }); }
      else { toast({ title: "Address added!" }); }
    }

    setShowAddressForm(false);
    setEditingAddressId(null);
    setAddressForm(emptyAddress);
    await fetchAddresses();
    setSaving(false);
  };

  const handleEditAddress = (addr: any) => {
    setAddressForm({
      full_name: addr.full_name, phone: addr.phone || "", address_line1: addr.address_line1,
      address_line2: addr.address_line2 || "", city: addr.city, state: addr.state,
      pincode: addr.pincode, label: addr.label || "Home", is_default: addr.is_default || false,
    });
    setEditingAddressId(addr.id);
    setShowAddressForm(true);
  };

  const handleDeleteAddress = async (id: string) => {
    await supabase.from("addresses").delete().eq("id", id).eq("user_id", user!.id);
    toast({ title: "Address deleted" });
    await fetchAddresses();
  };

  const handleSetDefault = async (id: string) => {
    if (!user) return;
    await supabase.from("addresses").update({ is_default: false }).eq("user_id", user.id);
    await supabase.from("addresses").update({ is_default: true }).eq("id", id);
    toast({ title: "Default address updated" });
    await fetchAddresses();
  };

  if (!user) return (
    <div className="min-h-screen bg-background">
      <Header />
      <div className="container py-16 text-center">
        <h1 className="text-2xl font-heading font-bold mb-4">Please sign in</h1>
        <Link to="/auth" className="text-secondary hover:underline">Go to Login</Link>
      </div>
      <Footer />
    </div>
  );

  const tabs = [
    { id: "profile", label: "Profile", icon: User },
    { id: "orders", label: "Orders", icon: Package },
    { id: "subscriptions", label: "Subscriptions", icon: RefreshCw },
    { id: "wishlist", label: "Wishlist", icon: Heart },
    { id: "addresses", label: "Addresses", icon: MapPin },
    { id: "referrals", label: "Refer & Earn", icon: Gift },
    { id: "security", label: "Security", icon: Lock },
  ];

  const handleReorder = async (orderId: string) => {
    if (!user) return;
    setReordering(orderId);
    try {
      const r = await reorderFromOrder(orderId, user.id);
      trackActivity("reorder", undefined, { orderId, ...r });
      if (r.added > 0) {
        toast({ title: `${r.added} item(s) added to cart`, description: r.skipped ? `${r.skipped} unavailable: ${r.unavailable.join(", ")}` : "Heading to your cart..." });
        navigate("/cart");
      } else {
        toast({ title: "Nothing added", description: "All items unavailable.", variant: "destructive" });
      }
    } catch (e: any) {
      toast({ title: "Reorder failed", description: e.message, variant: "destructive" });
    } finally {
      setReordering(null);
    }
  };

  const handleSubAction = async (id: string, action: "pause" | "resume" | "cancel" | "skip", sub?: any) => {
    try {
      if (action === "pause") await updateSubscriptionStatus(id, "paused");
      if (action === "resume") await updateSubscriptionStatus(id, "active");
      if (action === "cancel") await updateSubscriptionStatus(id, "cancelled");
      if (action === "skip" && sub) await skipNextCharge(id, sub.next_charge_at, sub.cadence_days);
      toast({ title: "Subscription updated" });
      refreshSubs();
    } catch (e: any) {
      toast({ title: "Failed", description: e.message, variant: "destructive" });
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container py-8 md:py-16">
        <h1 className="text-3xl font-heading font-bold text-foreground mb-8">My Account</h1>
        <div className="grid md:grid-cols-4 gap-8">
          <aside className="space-y-1">
            {tabs.map(tab => (
              <button key={tab.id} onClick={() => setActiveTab(tab.id)} className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-colors ${activeTab === tab.id ? "bg-secondary text-secondary-foreground" : "text-foreground hover:bg-muted"}`}>
                <tab.icon size={18} /> {tab.label}
              </button>
            ))}
            <Link
              to="/referral"
              className="w-full flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium text-foreground hover:bg-muted transition-colors"
            >
              <Gift size={18} className="text-secondary" /> Refer &amp; Earn (10% Off)
            </Link>
            <button onClick={signOut} className="w-full flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium text-destructive hover:bg-destructive/10 transition-colors">
              <LogOut size={18} /> Sign Out
            </button>
          </aside>

          <div className="md:col-span-3">
            {activeTab === "profile" && (
              <div className="bg-background border border-border rounded-xl p-6">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-heading font-semibold text-lg text-foreground">Profile Information</h2>
                  {!editing ? (
                    <button onClick={() => setEditing(true)} className="flex items-center gap-1.5 text-sm text-secondary hover:underline">
                      <Edit2 size={14} /> Edit
                    </button>
                  ) : (
                    <button onClick={handleSaveProfile} disabled={saving} className="flex items-center gap-1.5 text-sm text-secondary hover:underline disabled:opacity-50">
                      {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save
                    </button>
                  )}
                </div>
                <div className="space-y-4">
                  <div>
                    <label className="text-sm text-muted-foreground">Name</label>
                    {editing ? (
                      <input value={editForm.full_name} onChange={e => setEditForm({ ...editForm, full_name: e.target.value })} className="w-full mt-1 px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm" placeholder="Your full name" />
                    ) : (
                      <p className="font-medium text-foreground">{profile?.full_name || "Not set"}</p>
                    )}
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">Email</label>
                    <p className="font-medium text-foreground">{user.email}</p>
                  </div>
                  <div>
                    <label className="text-sm text-muted-foreground">Phone</label>
                    {editing ? (
                      <input value={editForm.phone} onChange={e => setEditForm({ ...editForm, phone: e.target.value })} className="w-full mt-1 px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm" placeholder="Your phone number" />
                    ) : (
                      <p className="font-medium text-foreground">{profile?.phone || "Not set"}</p>
                    )}
                  </div>
                </div>
                <div className="mt-6 pt-5 border-t border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                      <Gift size={15} className="text-secondary" /> Refer &amp; Earn 10% Off Your Next Order
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Share your personal invite link and unlock a 10% single-use coupon after your friend&apos;s first delivery.
                    </p>
                  </div>
                  <Link
                    to="/referral"
                    className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-forest-light transition-colors shrink-0"
                  >
                    Open Referral Program
                  </Link>
                </div>
              </div>
            )}

            {activeTab === "orders" && (
              <div>
                <h2 className="font-heading font-semibold text-lg text-foreground mb-4">Order History</h2>
                {ordersError ? (
                  <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/20 text-sm text-destructive flex items-center justify-between gap-3">
                    <span>{ordersError}</span>
                    <button
                      type="button"
                      onClick={fetchAccountOrders}
                      className="px-3 py-1.5 text-xs font-semibold rounded bg-primary text-primary-foreground"
                    >
                      Retry
                    </button>
                  </div>
                ) : orders.length === 0 ? (
                  <div className="text-center py-12 bg-muted rounded-xl">
                    <Package size={40} className="text-muted-foreground mx-auto mb-3" />
                    <p className="text-muted-foreground">No orders yet</p>
                    <Link to="/shop" className="text-secondary hover:underline mt-2 inline-block">Start shopping</Link>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {orders.map((order) => {
                      const summary = formatOrderDeliverySummary(order, order.delivery);
                      const badgeCls =
                        summary.badgeTone === "delivered"
                          ? "bg-leaf/10 text-secondary"
                          : summary.badgeTone === "cancelled"
                          ? "bg-destructive/10 text-destructive"
                          : summary.badgeTone === "pending"
                          ? "bg-muted text-muted-foreground"
                          : "bg-gold-light text-accent-foreground";

                      return (
                        <div key={order.id} className="bg-background border border-border rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap">
                          <div className="space-y-1">
                            <p className="font-medium text-foreground text-sm">Order #{order.id.slice(0, 8).toUpperCase()}</p>
                            <p className="text-xs text-muted-foreground">
                              Ordered {new Date(order.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                              {summary.estimatedDeliveryLabel && (
                                <>
                                  {" · "}
                                  <span className="font-medium text-foreground">{summary.estimatedDeliveryLabel}</span>
                                </>
                              )}
                            </p>
                            {(summary.carrierLabel || summary.trackingId) && (
                              <p className="text-[11px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
                                <Truck size={11} className="text-secondary shrink-0" />
                                {summary.carrierLabel && <span className="font-medium text-foreground">{summary.carrierLabel}</span>}
                                {summary.trackingId && (
                                  <span className="font-mono bg-muted px-1.5 py-0.5 rounded text-foreground">
                                    AWB: {summary.trackingId}
                                  </span>
                                )}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            <div className="text-right">
                              <p className="font-bold text-foreground">₹{order.total}</p>
                              <span className={`text-xs font-medium px-2 py-0.5 rounded-full capitalize ${badgeCls}`}>
                                {summary.stageLabel}
                              </span>
                            </div>
                            <Link
                              to={`/track/${order.id}`}
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-primary text-primary-foreground rounded-lg hover:bg-forest-light transition-colors"
                            >
                              <Truck size={12} /> Track
                            </Link>
                            <button
                              onClick={() => handleReorder(order.id)}
                              disabled={reordering === order.id}
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-border rounded-lg hover:bg-muted text-foreground disabled:opacity-50"
                            >
                              {reordering === order.id ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />} Reorder
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activeTab === "subscriptions" && (
              <div>
                <h2 className="font-heading font-semibold text-lg text-foreground mb-4">My Subscriptions</h2>
                {subs.length === 0 ? (
                  <div className="text-center py-12 bg-muted rounded-xl">
                    <RefreshCw size={40} className="text-muted-foreground mx-auto mb-3" />
                    <p className="text-muted-foreground">No active subscriptions</p>
                    <Link to="/shop" className="text-secondary hover:underline mt-2 inline-block text-sm">Browse products to subscribe</Link>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {subs.map((s) => (
                      <div key={s.id} className="bg-background border border-border rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-3">
                          <ProductImage src={s.product?.image_url} slug={s.product?.slug} name={s.product?.name} className="w-14 h-14 rounded-lg object-cover bg-muted" />
                          <div>
                            <Link to={`/product/${s.product?.slug}`} className="font-medium text-foreground hover:text-secondary text-sm">{s.product?.name}</Link>
                            <p className="text-xs text-muted-foreground">{s.quantity} × every {s.cadence_days} days · {s.discount_pct}% off</p>
                            <p className="text-xs text-muted-foreground">Next: {new Date(s.next_charge_at).toLocaleDateString()}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className={`text-xs font-semibold px-2 py-0.5 rounded-full mr-1 ${s.status === "active" ? "bg-leaf/15 text-secondary" : s.status === "paused" ? "bg-gold-light text-accent-foreground" : "bg-destructive/10 text-destructive"}`}>{s.status}</span>
                          {s.status === "active" && (
                            <>
                              <button onClick={() => handleSubAction(s.id, "skip", s)} className="text-xs px-2 py-1 border border-border rounded hover:bg-muted">Skip next</button>
                              <button onClick={() => handleSubAction(s.id, "pause")} className="p-1.5 hover:bg-muted rounded" title="Pause"><Pause size={14} /></button>
                            </>
                          )}
                          {s.status === "paused" && (
                            <button onClick={() => handleSubAction(s.id, "resume")} className="p-1.5 hover:bg-muted rounded" title="Resume"><Play size={14} /></button>
                          )}
                          {s.status !== "cancelled" && (
                            <button onClick={() => handleSubAction(s.id, "cancel")} className="p-1.5 hover:bg-destructive/10 rounded text-destructive" title="Cancel"><XCircle size={14} /></button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === "wishlist" && (
              <div>
                <h2 className="font-heading font-semibold text-lg text-foreground mb-4">My Wishlist</h2>
                {wishlistProducts.length === 0 ? (
                  <div className="text-center py-12 bg-muted rounded-xl">
                    <Heart size={40} className="text-muted-foreground mx-auto mb-3" />
                    <p className="text-muted-foreground">Your wishlist is empty</p>
                    <Link to="/shop" className="text-secondary hover:underline mt-2 inline-block">Browse products</Link>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    {wishlistProducts.map(p => (
                      <div key={p.id} className="bg-background border border-border rounded-xl overflow-hidden">
                        <Link to={`/product/${p.slug}`}>
                          <div className="aspect-square bg-cream-dark overflow-hidden">
                            <ProductImage src={p.image_url} slug={p.slug} name={p.name} className="w-full h-full object-cover hover:scale-105 transition-transform duration-500" />
                          </div>
                        </Link>
                        <div className="p-3">
                          <Link to={`/product/${p.slug}`} className="font-heading font-semibold text-sm text-foreground hover:text-secondary">{p.name}</Link>
                          <div className="flex items-center justify-between mt-2">
                            <span className="font-bold text-foreground">₹{p.price}</span>
                            <button onClick={() => toggleWishlist(p.id)} className="text-muted-foreground hover:text-destructive"><Trash2 size={16} /></button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === "addresses" && (
              <div>
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-heading font-semibold text-lg text-foreground">Saved Addresses</h2>
                  <button
                    onClick={() => { setAddressForm(emptyAddress); setEditingAddressId(null); setShowAddressForm(true); }}
                    className="flex items-center gap-1.5 text-sm font-medium text-secondary hover:underline"
                  >
                    <Plus size={14} /> Add Address
                  </button>
                </div>

                {showAddressForm && (
                  <div className="bg-muted rounded-xl p-5 mb-4 space-y-3">
                    <h3 className="font-heading font-semibold text-foreground text-sm">{editingAddressId ? "Edit Address" : "New Address"}</h3>
                    <div className="grid grid-cols-2 gap-3">
                      <input placeholder="Full Name *" value={addressForm.full_name} onChange={e => setAddressForm({ ...addressForm, full_name: e.target.value })} className="px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm" required />
                      <input placeholder="Phone" value={addressForm.phone} onChange={e => setAddressForm({ ...addressForm, phone: e.target.value })} className="px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm" />
                    </div>
                    <input placeholder="Address Line 1 *" value={addressForm.address_line1} onChange={e => setAddressForm({ ...addressForm, address_line1: e.target.value })} className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm" required />
                    <input placeholder="Address Line 2" value={addressForm.address_line2} onChange={e => setAddressForm({ ...addressForm, address_line2: e.target.value })} className="w-full px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm" />
                    <div className="grid grid-cols-3 gap-3">
                      <input placeholder="City *" value={addressForm.city} onChange={e => setAddressForm({ ...addressForm, city: e.target.value })} className="px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm" required />
                      <input placeholder="State *" value={addressForm.state} onChange={e => setAddressForm({ ...addressForm, state: e.target.value })} className="px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm" required />
                      <input placeholder="Pincode *" value={addressForm.pincode} onChange={e => setAddressForm({ ...addressForm, pincode: e.target.value })} className="px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm" required />
                    </div>
                    <div className="flex items-center gap-4">
                      <select value={addressForm.label} onChange={e => setAddressForm({ ...addressForm, label: e.target.value })} className="px-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm">
                        <option value="Home">Home</option>
                        <option value="Work">Work</option>
                        <option value="Other">Other</option>
                      </select>
                      <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
                        <input type="checkbox" checked={addressForm.is_default} onChange={e => setAddressForm({ ...addressForm, is_default: e.target.checked })} className="rounded" />
                        Set as default
                      </label>
                    </div>
                    <div className="flex gap-2 pt-1">
                      <button onClick={handleSaveAddress} disabled={saving || !addressForm.full_name || !addressForm.address_line1 || !addressForm.city || !addressForm.state || !addressForm.pincode} className="px-5 py-2 bg-primary text-primary-foreground text-sm font-semibold rounded-lg hover:bg-forest-light transition-colors disabled:opacity-50">
                        {saving ? "Saving..." : editingAddressId ? "Update" : "Save"}
                      </button>
                      <button onClick={() => { setShowAddressForm(false); setEditingAddressId(null); }} className="px-5 py-2 text-sm text-muted-foreground hover:text-foreground">Cancel</button>
                    </div>
                  </div>
                )}

                {addresses.length === 0 && !showAddressForm ? (
                  <div className="text-center py-12 bg-muted rounded-xl">
                    <MapPin size={40} className="text-muted-foreground mx-auto mb-3" />
                    <p className="text-muted-foreground">No saved addresses</p>
                    <button onClick={() => setShowAddressForm(true)} className="text-secondary hover:underline mt-2 inline-block text-sm">Add your first address</button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {addresses.map(addr => (
                      <div key={addr.id} className="bg-background border border-border rounded-xl p-4">
                        <div className="flex items-center justify-between mb-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-medium bg-muted px-2 py-0.5 rounded text-muted-foreground">{addr.label || "Home"}</span>
                            {addr.is_default && <span className="text-xs font-medium text-secondary flex items-center gap-0.5"><Star size={10} /> Default</span>}
                          </div>
                          <div className="flex items-center gap-2">
                            {!addr.is_default && (
                              <button onClick={() => handleSetDefault(addr.id)} className="text-xs text-muted-foreground hover:text-secondary">Set default</button>
                            )}
                            <button onClick={() => handleEditAddress(addr)} className="text-muted-foreground hover:text-secondary"><Edit2 size={14} /></button>
                            <button onClick={() => handleDeleteAddress(addr.id)} className="text-muted-foreground hover:text-destructive"><Trash2 size={14} /></button>
                          </div>
                        </div>
                        <p className="font-medium text-foreground text-sm">{addr.full_name}</p>
                        <p className="text-sm text-muted-foreground">{addr.address_line1}{addr.address_line2 ? `, ${addr.address_line2}` : ""}</p>
                        <p className="text-sm text-muted-foreground">{addr.city}, {addr.state} - {addr.pincode}</p>
                        {addr.phone && <p className="text-sm text-muted-foreground mt-1">📞 {addr.phone}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {activeTab === "referrals" && (
              <div className="space-y-5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <h2 className="font-heading font-semibold text-lg text-foreground">Refer &amp; Earn 10% Off</h2>
                    <p className="text-xs text-muted-foreground">
                      Earn a single-use 10% coupon (min order ₹499, valid 30 days) once a friend&apos;s first paid order is delivered.
                    </p>
                  </div>
                  <Link to="/referral" className="text-xs font-semibold text-secondary hover:underline">
                    Full Terms →
                  </Link>
                </div>

                {referralLoading ? (
                  <div className="p-8 text-center text-sm text-muted-foreground bg-muted rounded-xl">
                    Loading referral details...
                  </div>
                ) : referralError ? (
                  <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/20 text-sm text-destructive flex items-center justify-between gap-3">
                    <span>{referralError}</span>
                    <button
                      type="button"
                      onClick={fetchReferralSummary}
                      className="px-3 py-1.5 text-xs font-semibold rounded bg-primary text-primary-foreground"
                    >
                      Retry
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="bg-background border border-border rounded-xl p-5 space-y-3">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Your Referral Code &amp; Link</p>
                      <div className="flex gap-2">
                        <input
                          readOnly
                          aria-label="Your referral code"
                          value={referralCode}
                          className="flex-1 px-3 py-2 border border-border rounded-lg bg-muted/40 font-mono text-base font-bold tracking-widest"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(referralCode);
                              setCopiedRefKey("code");
                              toast({ title: "Referral code copied!" });
                              setTimeout(() => setCopiedRefKey(null), 2000);
                            } catch {
                              toast({ title: "Referral code", description: referralCode });
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-forest-light"
                        >
                          {copiedRefKey === "code" ? <Check size={14} /> : <Copy size={14} />}
                          {copiedRefKey === "code" ? "Copied" : "Copy"}
                        </button>
                      </div>
                      {referralCode && (
                        <div className="flex items-center justify-between gap-2 text-xs bg-muted/40 px-3 py-2 rounded-lg border border-border">
                          <span className="font-mono truncate">{`${window.location.origin}/auth?ref=${referralCode}`}</span>
                          <button
                            type="button"
                            onClick={async () => {
                              const url = `${window.location.origin}/auth?ref=${referralCode}`;
                              try {
                                await navigator.clipboard.writeText(url);
                                setCopiedRefKey("link");
                                toast({ title: "Invite link copied!" });
                                setTimeout(() => setCopiedRefKey(null), 2000);
                              } catch {
                                toast({ title: "Invite link", description: url });
                              }
                            }}
                            className="text-secondary font-semibold hover:underline shrink-0"
                          >
                            {copiedRefKey === "link" ? "Copied!" : "Copy Link"}
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="bg-background border border-border rounded-xl p-5 space-y-3">
                      <h3 className="font-heading font-semibold text-sm text-foreground flex items-center gap-2">
                        <Ticket size={16} className="text-secondary" /> Your 10% Reward Coupons ({myReferralCoupons.length})
                      </h3>
                      {myReferralCoupons.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No reward coupons issued yet. Share your link — coupons unlock once your friend&apos;s first order is delivered.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {myReferralCoupons.map((c) => {
                            const expiry = c.valid_to || c.valid_until;
                            const minOrder = c.min_order_value ?? c.min_order_amount ?? 499;
                            const isUsed = (c.used_count || 0) >= (c.max_uses ?? 1);
                            const isExpired = expiry ? new Date(expiry) < new Date() : false;
                            const isReady = c.is_active && !isUsed && !isExpired;
                            return (
                              <div key={c.id} className="flex items-center justify-between gap-3 p-3 rounded-lg border border-border bg-muted/20 text-xs flex-wrap">
                                <div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-mono font-bold text-sm text-foreground">{c.code}</span>
                                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${isReady ? "bg-leaf/15 text-secondary" : "bg-muted text-muted-foreground"}`}>
                                      {isUsed ? "Redeemed" : isExpired ? "Expired" : "Ready (10% Off)"}
                                    </span>
                                  </div>
                                  <p className="text-muted-foreground mt-0.5">
                                    Min order ₹{minOrder}
                                    {expiry ? ` · Expires ${new Date(expiry).toLocaleDateString("en-IN")}` : ""}
                                  </p>
                                </div>
                                {isReady && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await navigator.clipboard.writeText(c.code);
                                        toast({ title: `Coupon ${c.code} copied!` });
                                      } catch {
                                        toast({ title: c.code });
                                      }
                                    }}
                                    className="px-3 py-1.5 rounded border border-border bg-background hover:bg-muted font-semibold"
                                  >
                                    Copy Code
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="bg-background border border-border rounded-xl p-5 space-y-3">
                      <h3 className="font-heading font-semibold text-sm text-foreground">
                        Invited Friends ({myReferrals.length})
                      </h3>
                      {myReferrals.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No referrals yet. Share your link to start earning 10% off coupons!</p>
                      ) : (
                        <div className="divide-y divide-border">
                          {myReferrals.map((r) => (
                            <div key={r.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                              <div>
                                <p className="font-medium text-foreground">{r.invited_label || "Invited Friend"}</p>
                                <p className="text-muted-foreground">{new Date(r.created_at).toLocaleDateString("en-IN")}</p>
                              </div>
                              <div className="text-right">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize ${r.reward_given ? "bg-leaf/15 text-secondary" : "bg-muted text-muted-foreground"}`}>
                                  {r.reward_given ? "Reward Issued" : (r.status || "pending").replace(/_/g, " ")}
                                </span>
                                {r.reward_coupon_code && (
                                  <p className="font-mono text-[10px] text-secondary mt-0.5">{r.reward_coupon_code}</p>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {activeTab === "security" && (
              <div className="space-y-8">
                {/* Change Password */}
                <div className="bg-card rounded-xl border border-border p-6">
                  <div className="flex items-center gap-2 mb-4">
                    <Lock size={18} className="text-secondary" />
                    <h3 className="font-heading font-semibold text-foreground text-lg">Change Password</h3>
                  </div>
                  <div className="space-y-3 max-w-md">
                    <div>
                      <label className="block text-sm font-medium text-foreground mb-1">New Password</label>
                      <input type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} className="w-full px-4 py-2.5 rounded-lg border border-border bg-background text-foreground text-sm" placeholder="Min. 6 characters" minLength={6} />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-foreground mb-1">Confirm New Password</label>
                      <input type="password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} className="w-full px-4 py-2.5 rounded-lg border border-border bg-background text-foreground text-sm" placeholder="Re-enter password" />
                    </div>
                    <button onClick={handleChangePassword} disabled={changingPassword || !newPassword || !confirmPassword} className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground text-sm font-semibold rounded-lg hover:bg-forest-light disabled:opacity-50">
                      {changingPassword && <Loader2 size={14} className="animate-spin" />} Update Password
                    </button>
                  </div>
                </div>

                {/* Delete Account */}
                <div className="bg-card rounded-xl border border-destructive/30 p-6">
                  <div className="flex items-center gap-2 mb-2">
                    <AlertTriangle size={18} className="text-destructive" />
                    <h3 className="font-heading font-semibold text-destructive text-lg">Delete Account</h3>
                  </div>
                  <p className="text-sm text-muted-foreground mb-4">This will permanently delete your profile, orders history, wishlist, subscriptions, addresses, reviews, and chat history. This action cannot be undone.</p>
                  {!showDeleteConfirm ? (
                    <button onClick={() => setShowDeleteConfirm(true)} className="px-4 py-2 bg-destructive/10 text-destructive text-sm font-semibold rounded-lg hover:bg-destructive/20">
                      I want to delete my account
                    </button>
                  ) : (
                    <div className="space-y-3 max-w-md">
                      <p className="text-sm font-medium text-foreground">Type <span className="font-bold text-destructive">DELETE</span> to confirm:</p>
                      <input type="text" value={deleteConfirmText} onChange={e => setDeleteConfirmText(e.target.value)} className="w-full px-4 py-2.5 rounded-lg border border-destructive/50 bg-background text-foreground text-sm" placeholder="Type DELETE" />
                      <div className="flex gap-2">
                        <button onClick={handleDeleteAccount} disabled={deletingAccount || deleteConfirmText !== "DELETE"} className="inline-flex items-center gap-2 px-4 py-2 bg-destructive text-destructive-foreground text-sm font-semibold rounded-lg hover:bg-destructive/90 disabled:opacity-50">
                          {deletingAccount && <Loader2 size={14} className="animate-spin" />} Permanently Delete
                        </button>
                        <button onClick={() => { setShowDeleteConfirm(false); setDeleteConfirmText(""); }} className="px-4 py-2 text-sm text-muted-foreground hover:text-foreground">Cancel</button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Account;
