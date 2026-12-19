import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Star, Loader2, ShieldCheck, AlertCircle, Clock } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

interface Props {
  productId: string;
}

interface ReviewItem {
  id: string;
  rating: number;
  title: string | null;
  content: string | null;
  created_at: string;
  user_id?: string;
  is_approved?: boolean;
  reviewer_name?: string | null;
}

interface MyReviewSummary {
  id: string;
  is_approved: boolean;
  moderation_status?: "pending" | "approved" | "rejected" | string;
  rejection_reason?: string | null;
  rating: number;
  title: string | null;
  content: string | null;
  created_at: string;
}

const ProductReviews = ({ productId }: Props) => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [checkingEligibility, setCheckingEligibility] = useState(false);
  const [canReview, setCanReview] = useState(false);
  const [alreadyReviewed, setAlreadyReviewed] = useState(false);
  const [myReview, setMyReview] = useState<MyReviewSummary | null>(null);
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const { data: rpcData, error: rpcError } = await (supabase.rpc as any)(
      "get_product_approved_reviews",
      { p_product_id: productId }
    );

    if (!rpcError && Array.isArray(rpcData)) {
      setReviews(rpcData);
      setLoading(false);
      return;
    }

    // Fallback without broken PostgREST profiles:user_id embedding if RPC not deployed yet
    const { data, error } = await supabase
      .from("reviews")
      .select("id, rating, title, content, created_at, user_id, is_approved")
      .eq("product_id", productId)
      .eq("is_approved", true)
      .order("created_at", { ascending: false });

    if (error) {
      setLoadError(error.message || "Could not load reviews right now.");
      setReviews([]);
    } else {
      setReviews(
        (data || []).map((r: any) => ({
          ...r,
          reviewer_name: "Verified Buyer",
        }))
      );
    }
    setLoading(false);
  }, [productId]);

  useEffect(() => {
    load();
  }, [load]);

  const checkEligibility = useCallback(async () => {
    if (!user) {
      setCanReview(false);
      setAlreadyReviewed(false);
      setMyReview(null);
      return;
    }
    setCheckingEligibility(true);
    try {
      const { data: rpcData, error: rpcError } = await (supabase.rpc as any)(
        "can_user_review_product",
        { p_product_id: productId }
      );

      if (!rpcError && rpcData) {
        setAlreadyReviewed(Boolean(rpcData.alreadyReviewed));
        setMyReview(rpcData.myReview || null);
        setCanReview(Boolean(rpcData.canReview));
        return;
      }

      const { data: mine } = await supabase
        .from("reviews")
        .select("id, is_approved, rating, title, content, created_at")
        .eq("user_id", user.id)
        .eq("product_id", productId)
        .maybeSingle();

      setAlreadyReviewed(Boolean(mine));
      setMyReview((mine as MyReviewSummary | null) || null);

      const { data: purchased } = await supabase
        .from("order_items")
        .select("order_id, orders!inner(id, user_id, status)")
        .eq("product_id", productId)
        .eq("orders.user_id", user.id)
        .eq("orders.status", "delivered")
        .limit(1);

      setCanReview((purchased || []).length > 0 && !mine);
    } finally {
      setCheckingEligibility(false);
    }
  }, [user, productId]);

  useEffect(() => {
    checkEligibility();
  }, [checkEligibility]);

  const submit = async () => {
    if (!user) return;
    if (rating < 1 || rating > 5) return;
    if (content.trim().length < 10) {
      toast({
        title: "Review too short",
        description: "Please write at least 10 characters.",
        variant: "destructive",
      });
      return;
    }
    setSubmitting(true);
    const { data, error } = await supabase
      .from("reviews")
      .insert({
        product_id: productId,
        user_id: user.id,
        rating,
        title: title.trim() || null,
        content: content.trim(),
      })
      .select("id, is_approved, rating, title, content, created_at")
      .maybeSingle();
    setSubmitting(false);

    if (error) {
      toast({
        title: "Could not submit review",
        description: error.message || "Only delivered verified purchases can be reviewed once.",
        variant: "destructive",
      });
      return;
    }

    toast({
      title: "Review submitted",
      description: "Pending admin approval. You'll earn loyalty points once approved.",
    });
    setTitle("");
    setContent("");
    setRating(5);
    setAlreadyReviewed(true);
    setCanReview(false);
    if (data) {
      setMyReview(data as MyReviewSummary);
    }
  };

  return (
    <section className="mt-12" aria-labelledby="verified-reviews-heading">
      <h2 id="verified-reviews-heading" className="text-2xl font-heading font-bold text-foreground mb-6">
        Verified Reviews
      </h2>

      {user && checkingEligibility && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground mb-6">
          <Loader2 size={14} className="animate-spin" /> Checking verified purchase eligibility...
        </div>
      )}

      {user && !checkingEligibility && canReview && (
        <div className="border border-border rounded-xl p-4 mb-6 bg-muted/30">
          <div className="flex items-center gap-2 text-sm font-semibold text-secondary mb-3">
            <ShieldCheck size={16} /> You bought this — share your experience
          </div>
          <div className="flex gap-1 mb-3">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setRating(n)}
                aria-label={`${n} stars`}
              >
                <Star size={22} className={n <= rating ? "fill-gold text-gold" : "text-border"} />
              </button>
            ))}
          </div>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={100}
            placeholder="Title (optional)"
            className="w-full mb-2 px-3 py-2 border border-border rounded-lg bg-background text-sm"
          />
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            maxLength={1000}
            rows={3}
            placeholder="What did you love? How did it help?"
            className="w-full mb-3 px-3 py-2 border border-border rounded-lg bg-background text-sm"
          />
          <button
            type="button"
            onClick={submit}
            disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground text-sm font-semibold rounded-lg hover:bg-forest-light disabled:opacity-50"
          >
            {submitting && <Loader2 size={14} className="animate-spin" />} Submit review
          </button>
        </div>
      )}

      {user && !checkingEligibility && !canReview && !alreadyReviewed && (
        <p className="text-sm text-muted-foreground mb-6">
          Only verified purchasers can review. Once your order is delivered, come back to share your experience.
        </p>
      )}

      {user && !checkingEligibility && alreadyReviewed && (
        <div className="border border-border rounded-xl p-4 mb-6 bg-muted/20">
          {(() => {
            const status =
              myReview?.moderation_status ||
              (myReview?.is_approved ? "approved" : "pending");
            return (
              <>
                <p className="text-sm font-medium text-foreground flex items-center gap-2">
                  {status === "rejected" ? (
                    <>
                      <AlertCircle size={15} className="text-destructive shrink-0" />
                      <span>Your review was not approved for publication.</span>
                    </>
                  ) : status === "pending" ? (
                    <>
                      <Clock size={15} className="text-amber-600 shrink-0" />
                      <span>Your review has been submitted and is awaiting moderation approval.</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck size={15} className="text-secondary shrink-0" />
                      <span>Thanks — your verified review is published.</span>
                    </>
                  )}
                </p>
                {status === "rejected" && myReview?.rejection_reason && (
                  <p className="text-xs text-destructive mt-1.5">
                    Reason: {myReview.rejection_reason}
                  </p>
                )}
                {myReview && status !== "approved" && myReview.content && (
                  <div className="mt-2 pt-2 border-t border-border/60 text-xs text-muted-foreground">
                    {myReview.title && <p className="font-semibold text-foreground">{myReview.title}</p>}
                    <p className="mt-0.5">{myReview.content}</p>
                  </div>
                )}
              </>
            );
          })()}
        </div>
      )}

      {!user && (
        <p className="text-sm text-muted-foreground mb-6">Sign in to leave a verified review.</p>
      )}

      {loading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="animate-spin text-muted-foreground" />
        </div>
      ) : loadError ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
          <span className="flex items-center gap-2">
            <AlertCircle size={15} /> {loadError}
          </span>
          <button type="button" onClick={load} className="underline font-semibold">
            Retry
          </button>
        </div>
      ) : reviews.length === 0 ? (
        <p className="text-muted-foreground text-sm">No reviews yet — be the first!</p>
      ) : (
        <div className="space-y-4">
          {reviews.map((r) => (
            <div key={r.id} className="border border-border rounded-xl p-4">
              <div className="flex items-center gap-2 mb-1">
                <div className="flex gap-0.5">
                  {[...Array(5)].map((_, i) => (
                    <Star key={i} size={14} className={i < r.rating ? "fill-gold text-gold" : "text-border"} />
                  ))}
                </div>
                <span className="text-sm font-semibold text-foreground">
                  {r.reviewer_name || "Verified Buyer"}
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-secondary bg-leaf/10 px-1.5 py-0.5 rounded">
                  <ShieldCheck size={10} /> Verified
                </span>
                <span className="text-xs text-muted-foreground ml-auto">
                  {new Date(r.created_at).toLocaleDateString("en-IN")}
                </span>
              </div>
              {r.title && <p className="font-semibold text-foreground text-sm mt-1">{r.title}</p>}
              {r.content && <p className="text-sm text-muted-foreground mt-1 whitespace-pre-line">{r.content}</p>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

export default ProductReviews;
