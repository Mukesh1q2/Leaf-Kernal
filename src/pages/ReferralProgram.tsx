import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Copy, Gift, Users, Check, Ticket, AlertCircle, Clock } from "lucide-react";

interface ReferralCouponRow {
  id: string;
  code: string;
  discount_value: number;
  min_order_amount: number | null;
  valid_until: string | null;
  used_count: number;
  max_uses: number | null;
  is_active: boolean;
}

const ReferralProgram = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [referralCode, setReferralCode] = useState("");
  const [referrals, setReferrals] = useState<any[]>([]);
  const [rewardCoupons, setRewardCoupons] = useState<ReferralCouponRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const { data: existing, error: codeErr } = await supabase
        .from("referral_codes")
        .select("code")
        .eq("user_id", user.id)
        .maybeSingle();

      if (codeErr) throw codeErr;

      if (existing?.code) {
        setReferralCode(existing.code);
      } else {
        const generated = `LK${user.id.slice(0, 6).toUpperCase()}`;
        const { error: insErr } = await supabase
          .from("referral_codes")
          .insert({ user_id: user.id, code: generated });
        if (insErr) throw insErr;
        setReferralCode(generated);
      }

      const [{ data: refs, error: refsErr }, { data: couponsData }] = await Promise.all([
        supabase
          .from("referrals")
          .select("*")
          .eq("referrer_id", user.id)
          .order("created_at", { ascending: false }),
        supabase
          .from("coupons")
          .select("id, code, discount_value, min_order_amount, valid_until, used_count, max_uses, is_active")
          .eq("issued_for_user_id", user.id)
          .order("created_at", { ascending: false }),
      ]);

      if (refsErr) throw refsErr;
      setReferrals(refs || []);
      setRewardCoupons((couponsData || []) as ReferralCouponRow[]);
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not load referral details right now.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  const copyValue = async (text: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast({ title: "Copied!", description: `${label} copied to clipboard.` });
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      toast({ title: label, description: text });
    }
  };

  const shareUrl = referralCode ? `${window.location.origin}/auth?ref=${referralCode}` : "";
  const completedCount = referrals.filter((r) => r.status === "completed" || r.reward_given).length;
  const pendingCount = referrals.filter((r) => !r.reward_given && !["rejected", "ineligible"].includes(r.status)).length;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Header />
      <main className="flex-1 container py-12 max-w-3xl">
        <div className="text-center mb-10">
          <Gift className="h-12 w-12 text-primary mx-auto mb-4" />
          <h1 className="text-3xl font-heading font-bold text-foreground mb-2">Refer &amp; Earn 10% Off</h1>
          <p className="text-muted-foreground">
            Invite friends to Leaf &amp; Kernel and receive a 10% single-use next-purchase coupon when their first order is delivered.
          </p>
        </div>

        {!user ? (
          <Card>
            <CardContent className="text-center py-12">
              <p className="text-muted-foreground mb-4">Please sign in to access your referral code and 10% reward coupons.</p>
              <Button asChild>
                <Link to="/auth?next=/referral">Sign In</Link>
              </Button>
            </CardContent>
          </Card>
        ) : loading ? (
          <p className="text-center text-muted-foreground py-12">Loading referral program...</p>
        ) : errorMsg ? (
          <Card>
            <CardContent className="py-8 text-center space-y-3">
              <AlertCircle className="h-8 w-8 text-destructive mx-auto" />
              <p className="text-sm text-destructive">{errorMsg}</p>
              <Button variant="outline" size="sm" onClick={load}>
                Retry
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
            {/* How it works */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                { step: "1", title: "Share Your Link", desc: "Send your unique referral link or code to a friend" },
                { step: "2", title: "Friend Places First Order", desc: "They sign up with your link and receive their first order" },
                { step: "3", title: "Unlock 10% Off Next Order", desc: "Receive a single-use 10% coupon (valid 30 days on ₹499+)" },
              ].map((s) => (
                <Card key={s.step}>
                  <CardContent className="pt-6 text-center">
                    <div className="w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center mx-auto mb-3 font-bold">
                      {s.step}
                    </div>
                    <h3 className="font-heading font-semibold mb-1">{s.title}</h3>
                    <p className="text-sm text-muted-foreground">{s.desc}</p>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Referral code */}
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Your Referral Code &amp; Invite Link</CardTitle>
                <CardDescription className="text-xs">
                  Single-use 10% coupons are generated automatically once a referred friend&apos;s first paid order is delivered.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex gap-2">
                  <Input
                    aria-label="Your referral code"
                    value={referralCode}
                    readOnly
                    className="font-mono text-lg font-bold text-center tracking-widest"
                  />
                  <Button
                    type="button"
                    aria-label={copiedKey === "code" ? "Referral code copied" : "Copy referral code"}
                    onClick={() => copyValue(referralCode, "code", "Referral code")}
                    variant="secondary"
                  >
                    {copiedKey === "code" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  </Button>
                </div>
                <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
                  <span className="font-mono truncate">{shareUrl}</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 shrink-0"
                    onClick={() => copyValue(shareUrl, "url", "Invite link")}
                  >
                    {copiedKey === "url" ? "Copied" : "Copy Link"}
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Referral stats */}
            <div className="grid grid-cols-3 gap-4">
              <Card>
                <CardContent className="pt-6 text-center">
                  <Users className="h-6 w-6 text-primary mx-auto mb-2" />
                  <div className="text-2xl font-bold">{referrals.length}</div>
                  <p className="text-xs text-muted-foreground">Total Invited</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-6 text-center">
                  <Clock className="h-6 w-6 text-primary mx-auto mb-2" />
                  <div className="text-2xl font-bold">{pendingCount}</div>
                  <p className="text-xs text-muted-foreground">Awaiting Delivery</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="pt-6 text-center">
                  <Ticket className="h-6 w-6 text-primary mx-auto mb-2" />
                  <div className="text-2xl font-bold">{completedCount}</div>
                  <p className="text-xs text-muted-foreground">10% Coupons Issued</p>
                </CardContent>
              </Card>
            </div>

            {/* Issued 10% Reward Coupons */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Your 10% Referral Coupons</CardTitle>
                <CardDescription className="text-xs">
                  Each reward coupon is single-use, expires 30 days after issue, requires ₹499 minimum spend, and cannot stack with other promo codes.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {rewardCoupons.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No 10% referral coupons issued yet. Share your link to earn your first reward coupon!
                  </p>
                ) : (
                  rewardCoupons.map((c) => {
                    const isUsed = (c.used_count || 0) >= (c.max_uses ?? 1);
                    const isExpired = c.valid_until ? new Date(c.valid_until) < new Date() : false;
                    const isReady = c.is_active && !isUsed && !isExpired;
                    return (
                      <div
                        key={c.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg border border-border bg-muted/20 text-xs"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-sm text-foreground">{c.code}</span>
                            <Badge variant={isReady ? "default" : "secondary"} className="text-[10px]">
                              {isUsed ? "Redeemed" : isExpired ? "Expired" : "Ready (10% Off)"}
                            </Badge>
                          </div>
                          <p className="text-muted-foreground">
                            Min spend ₹{c.min_order_amount ?? 499}
                            {c.valid_until ? ` · Expires ${new Date(c.valid_until).toLocaleDateString("en-IN")}` : ""}
                          </p>
                        </div>
                        {isReady && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => copyValue(c.code, c.id, `Coupon ${c.code}`)}
                          >
                            {copiedKey === c.id ? "Copied" : "Copy Code"}
                          </Button>
                        )}
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>

            {/* Policy Notes */}
            <div className="rounded-xl border border-border bg-muted/30 p-4 text-xs text-muted-foreground space-y-1">
              <p className="font-semibold text-foreground">Referral Terms</p>
              <ul className="list-disc pl-4 space-y-0.5">
                <li>Self-referrals and repeat purchases by existing customers are not eligible.</li>
                <li>Reward coupons are issued once the referred friend&apos;s first paid order reaches &quot;Delivered&quot; status.</li>
                <li>Each 10% coupon is valid for 30 days on orders of ₹499 or more and is single-use (non-stackable).</li>
              </ul>
            </div>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
};

export default ReferralProgram;
