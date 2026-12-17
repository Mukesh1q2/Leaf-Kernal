import { useState, useEffect, useCallback, useMemo } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Calendar, ArrowRight, BookOpen, AlertCircle, RefreshCw } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { SEOHead } from "@/components/SEOHead";

const Blog = () => {
  const [posts, setPosts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");

  const loadPosts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: queryError } = await supabase
        .from("blog_posts")
        .select("id, title, slug, excerpt, category, image_url, featured_image_alt, published_at, created_at")
        .eq("is_published", true)
        .order("published_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false });

      if (queryError) {
        setError("Could not load journal articles right now. Please try again.");
        setPosts([]);
        return;
      }

      setPosts(data || []);
    } catch {
      setError("Could not load journal articles right now. Please try again.");
      setPosts([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPosts();
  }, [loadPosts]);

  const categories = useMemo(() => {
    const unique = new Set<string>();
    for (const p of posts) {
      if (p.category && String(p.category).trim()) unique.add(String(p.category).trim());
    }
    return Array.from(unique);
  }, [posts]);

  const visiblePosts = useMemo(() => {
    if (selectedCategory === "all") return posts;
    return posts.filter((p) => (p.category || "").trim() === selectedCategory);
  }, [posts, selectedCategory]);

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SEOHead
        title="Ayurvedic Wellness & Nutrition Blog"
        description="Explore Ayurvedic wisdom, superfood recipes, healthy habit guides, and wellness tips from Leaf & Kernel."
        url="https://leafandkernel.com/blog"
      />
      <Header />
      <main className="flex-1">
        <div className="bg-primary py-12 text-center">
          <h1 className="text-3xl md:text-4xl font-heading font-bold text-primary-foreground">Learn &amp; Explore</h1>
          <p className="text-primary-foreground/70 mt-2">Wellness tips, recipes, and Ayurvedic wisdom</p>
        </div>
        <div className="container py-12">
          {!loading && !error && categories.length > 1 && (
            <div className="flex flex-wrap gap-2 mb-8">
              <button
                type="button"
                onClick={() => setSelectedCategory("all")}
                className={`px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                  selectedCategory === "all"
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-background text-foreground border-border hover:bg-muted"
                }`}
              >
                All Articles ({posts.length})
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    selectedCategory === cat
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-background text-foreground border-border hover:bg-muted"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}

          {loading ? (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              {[...Array(3)].map((_, i) => <div key={i} className="h-80 bg-muted rounded-xl animate-pulse" />)}
            </div>
          ) : error ? (
            <div className="text-center py-14 bg-muted/40 rounded-2xl max-w-md mx-auto p-8 border border-border">
              <AlertCircle size={40} className="text-destructive mx-auto mb-3" />
              <h2 className="text-xl font-heading font-bold text-foreground">Unable to Load Blog</h2>
              <p className="text-sm text-muted-foreground mt-2">{error}</p>
              <button
                type="button"
                onClick={loadPosts}
                className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-forest-light transition-colors text-sm"
              >
                <RefreshCw size={15} /> Retry
              </button>
            </div>
          ) : visiblePosts.length === 0 ? (
            <div className="text-center py-16 bg-muted/50 rounded-2xl max-w-lg mx-auto p-8 border border-border">
              <BookOpen size={44} className="text-muted-foreground mx-auto mb-3" />
              <h2 className="text-xl font-heading font-bold text-foreground">No Journal Articles Published Yet</h2>
              <p className="text-sm text-muted-foreground mt-2">
                We are preparing new guides on Ayurvedic nutrition and everyday superfoods. Browse our current range or take the wellness quiz meanwhile.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
                <Link
                  to="/shop"
                  className="px-5 py-2.5 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-forest-light transition-colors text-sm"
                >
                  Shop Superfoods
                </Link>
                <Link
                  to="/quiz"
                  className="px-5 py-2.5 border border-border text-foreground font-semibold rounded-lg hover:bg-muted transition-colors text-sm"
                >
                  Take Wellness Quiz
                </Link>
              </div>
            </div>
          ) : (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
              {visiblePosts.map((post) => {
                const displayDate = post.published_at || post.created_at;
                return (
                  <Link
                    key={post.id}
                    to={`/blog/${encodeURIComponent(post.slug)}`}
                    className="group bg-background border border-border rounded-xl overflow-hidden hover:shadow-lg transition-all flex flex-col"
                  >
                    <div className="aspect-video bg-cream-dark overflow-hidden">
                      <img
                        src={post.image_url || "/logo.png"}
                        alt={post.featured_image_alt || post.title}
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).src = "/logo.png";
                        }}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                    </div>
                    <div className="p-5 flex-1 flex flex-col">
                      {post.category && (
                        <span className="text-xs font-semibold text-secondary uppercase tracking-wide">
                          {post.category}
                        </span>
                      )}
                      <h2 className="font-heading font-semibold text-foreground mt-2 group-hover:text-secondary transition-colors">
                        {post.title}
                      </h2>
                      {post.excerpt && (
                        <p className="text-sm text-muted-foreground mt-2 line-clamp-2">{post.excerpt}</p>
                      )}
                      <div className="flex items-center justify-between mt-auto pt-4">
                        <div className="flex items-center gap-1 text-xs text-muted-foreground">
                          <Calendar size={12} />
                          {displayDate ? new Date(displayDate).toLocaleDateString("en-IN") : ""}
                        </div>
                        <span className="text-secondary text-sm font-medium flex items-center gap-1">
                          Read <ArrowRight size={14} />
                        </span>
                      </div>
                    </div>
                  </Link>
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

export default Blog;
