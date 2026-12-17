import { useState, useEffect, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { ChevronRight, Calendar, AlertCircle, RefreshCw } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { DraftPreviewBanner, useCmsPreviewAccess } from "@/components/DraftPreviewBanner";
import { SEOHead } from "@/components/SEOHead";
import { generateArticleSchema } from "@/lib/seo";
import { sanitizeHtml } from "@/lib/sanitizeHtml";

const BlogPost = () => {
  const { slug } = useParams();
  const { user } = useAuth();
  const { isPreviewRequested, isAuthorizedPreview, checked } = useCmsPreviewAccess();
  const [post, setPost] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPost = useCallback(async () => {
    if (!slug) {
      setPost(null);
      setLoading(false);
      return;
    }
    if (!checked) return;

    setLoading(true);
    setError(null);
    try {
      const { data, error: queryError } = await supabase
        .from("blog_posts")
        .select("*")
        .eq("slug", slug)
        .maybeSingle();

      if (queryError) {
        setError("Unable to load this article right now. Please try again.");
        setPost(null);
        return;
      }

      if (!data) {
        setPost(null);
        return;
      }

      if (data.is_published) {
        setPost(data);
        return;
      }

      // Draft posts only render for authenticated CMS staff with ?preview=true
      if (user && isPreviewRequested && isAuthorizedPreview) {
        setPost(data);
        return;
      }

      setPost(null);
    } catch {
      setError("Unable to load this article right now. Please try again.");
      setPost(null);
    } finally {
      setLoading(false);
    }
  }, [slug, user?.id, isPreviewRequested, isAuthorizedPreview, checked]);

  useEffect(() => {
    loadPost();
  }, [loadPost]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <div className="container py-16">
          <div className="h-96 bg-muted rounded-xl animate-pulse" />
        </div>
        <Footer />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Header />
        <main className="flex-1 container py-16 text-center max-w-md mx-auto">
          <AlertCircle size={40} className="text-destructive mx-auto mb-3" />
          <h1 className="text-2xl font-heading font-bold">Could not load article</h1>
          <p className="text-muted-foreground text-sm mt-2">{error}</p>
          <div className="flex items-center justify-center gap-3 mt-5">
            <button
              type="button"
              onClick={loadPost}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground font-semibold rounded-lg text-sm hover:bg-forest-light transition-colors"
            >
              <RefreshCw size={15} /> Retry
            </button>
            <Link to="/blog" className="text-secondary hover:underline text-sm font-medium">
              Back to Blog
            </Link>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  if (!post) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Header />
        <main className="flex-1 container py-16 text-center">
          <h1 className="text-2xl font-heading font-bold">Post not found</h1>
          <p className="text-muted-foreground mt-2">
            The article you are looking for does not exist or is not currently published.
          </p>
          <Link to="/blog" className="text-secondary hover:underline mt-4 inline-block font-medium">
            Back to Blog
          </Link>
        </main>
        <Footer />
      </div>
    );
  }

  const rawContent = post.content || "";
  const hasHtmlMarkup = /<[a-z][\s\S]*>/i.test(rawContent);
  const displayDate = post.published_at || post.created_at;

  return (
    <div className="min-h-screen bg-background">
      <SEOHead
        title={post.seo_title || post.title}
        description={post.seo_description || post.excerpt || post.title}
        image={post.image_url}
        type="article"
        jsonLd={generateArticleSchema(post)}
      />
      {!post.is_published && <DraftPreviewBanner />}
      <Header />
      <main className="container py-8">
        <nav className="flex items-center gap-2 text-sm text-muted-foreground mb-6">
          <Link to="/" className="hover:text-secondary">
            Home
          </Link>
          <ChevronRight size={14} />
          <Link to="/blog" className="hover:text-secondary">
            Blog
          </Link>
          <ChevronRight size={14} />
          <span className="text-foreground line-clamp-1">{post.title}</span>
        </nav>
        <article className="max-w-3xl mx-auto">
          {post.image_url && (
            <img
              src={post.image_url}
              alt={post.featured_image_alt || post.title}
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = "none";
              }}
              className="w-full rounded-2xl mb-8 aspect-video object-cover"
            />
          )}
          <div className="flex items-center gap-3 mb-4">
            {post.category && (
              <span className="text-xs font-semibold text-secondary uppercase tracking-wide bg-leaf/10 px-2 py-1 rounded">
                {post.category}
              </span>
            )}
            {displayDate && (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Calendar size={12} />
                {new Date(displayDate).toLocaleDateString("en-IN")}
              </span>
            )}
          </div>
          <h1 className="text-3xl md:text-4xl font-heading font-bold text-foreground mb-6">{post.title}</h1>
          {hasHtmlMarkup ? (
            <div
              className="prose prose-neutral max-w-none text-foreground leading-relaxed [&_a]:text-secondary [&_a]:underline"
              dangerouslySetInnerHTML={{ __html: sanitizeHtml(rawContent) }}
            />
          ) : (
            <div className="prose prose-neutral max-w-none text-foreground leading-relaxed whitespace-pre-line">
              {rawContent}
            </div>
          )}
          {Array.isArray(post.tags) && post.tags.length > 0 && (
            <div className="flex flex-wrap gap-2 mt-8 pt-6 border-t border-border">
              {post.tags.map((tag: string) => (
                <span key={tag} className="text-xs bg-muted text-muted-foreground px-3 py-1 rounded-full">
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </article>
      </main>
      <Footer />
    </div>
  );
};

export default BlogPost;
