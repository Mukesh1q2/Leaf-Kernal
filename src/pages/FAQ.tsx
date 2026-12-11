import { useState, useEffect, useCallback, useMemo } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { ChevronDown, ChevronUp, Search, AlertCircle, RefreshCw, HelpCircle } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { SEOHead } from "@/components/SEOHead";
import { generateFAQSchema } from "@/lib/seo";
import { sanitizeHtml } from "@/lib/sanitizeHtml";

const FAQ = () => {
  const [faqs, setFaqs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [search, setSearch] = useState("");

  const loadFaqs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: queryError } = await supabase
        .from("faqs")
        .select("id, question, answer, category, sort_order, is_active")
        .eq("is_active", true)
        .order("sort_order", { ascending: true });

      if (queryError) {
        setError("Could not load FAQs right now. Please try again.");
        setFaqs([]);
        return;
      }

      setFaqs(data || []);
    } catch {
      setError("Could not load FAQs right now. Please try again.");
      setFaqs([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFaqs();
  }, [loadFaqs]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const f of faqs) {
      if (f.category && String(f.category).trim()) set.add(String(f.category).trim());
    }
    return Array.from(set);
  }, [faqs]);

  const filteredFaqs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return faqs.filter((f) => {
      if (selectedCategory !== "all" && (f.category || "General").trim() !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      return (
        String(f.question || "").toLowerCase().includes(q) ||
        String(f.answer || "").toLowerCase().includes(q)
      );
    });
  }, [faqs, selectedCategory, search]);

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SEOHead
        title="Frequently Asked Questions"
        description="Find answers to common questions about Leaf & Kernel superfoods, shipping, dosage, and quality certifications."
        jsonLd={generateFAQSchema(faqs)}
      />
      <Header />
      <main className="flex-1">
        <div className="bg-primary py-12 text-center">
          <h1 className="text-3xl md:text-4xl font-heading font-bold text-primary-foreground">
            Frequently Asked Questions
          </h1>
          <p className="text-primary-foreground/75 mt-2 text-sm">
            Answers on ingredients, quality checks, shipping, and orders
          </p>
        </div>
        <div className="container py-12 max-w-3xl mx-auto">
          {!loading && !error && faqs.length > 0 && (
            <div className="space-y-4 mb-8">
              <div className="relative">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Search frequently asked questions"
                  placeholder="Search questions..."
                  className="w-full pl-10 pr-4 py-2.5 text-sm border border-border rounded-xl bg-background focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>

              {categories.length > 1 && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory("all")}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                      selectedCategory === "all"
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-background text-foreground border-border hover:bg-muted"
                    }`}
                  >
                    All ({faqs.length})
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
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
            </div>
          )}

          {loading ? (
            <div className="space-y-3">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="h-16 bg-muted rounded-xl animate-pulse" />
              ))}
            </div>
          ) : error ? (
            <div className="text-center py-12 bg-muted/40 rounded-2xl border border-border p-8">
              <AlertCircle size={38} className="text-destructive mx-auto mb-3" />
              <p className="text-sm text-muted-foreground mb-4">{error}</p>
              <button
                type="button"
                onClick={loadFaqs}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-primary text-primary-foreground font-semibold rounded-lg text-sm hover:bg-forest-light transition-colors"
              >
                <RefreshCw size={15} /> Retry
              </button>
            </div>
          ) : faqs.length === 0 ? (
            <div className="text-center py-12 bg-muted/40 rounded-2xl border border-border p-8">
              <HelpCircle size={38} className="text-muted-foreground mx-auto mb-3" />
              <p className="text-muted-foreground text-sm mb-4">
                No FAQs published yet. Reach out to our team if you have any questions.
              </p>
              <Link
                to="/contact"
                className="inline-flex items-center px-5 py-2.5 bg-primary text-primary-foreground font-semibold rounded-lg text-sm hover:bg-forest-light transition-colors"
              >
                Contact Customer Care
              </Link>
            </div>
          ) : filteredFaqs.length === 0 ? (
            <div className="text-center py-10 text-muted-foreground text-sm">
              No questions match your search or selected category.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredFaqs.map((faq) => {
                const isOpen = openId === faq.id;
                const rawAnswer = String(faq.answer || "");
                const hasHtmlMarkup = /<[a-z][\s\S]*>/i.test(rawAnswer);
                return (
                  <div key={faq.id} className="border border-border rounded-xl overflow-hidden bg-card">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenId(isOpen ? null : faq.id)}
                      className="w-full flex items-center justify-between p-5 text-left gap-3"
                    >
                      <div>
                        {faq.category && (
                          <span className="block text-[11px] font-semibold uppercase tracking-wider text-secondary mb-1">
                            {faq.category}
                          </span>
                        )}
                        <span className="font-heading font-semibold text-foreground">{faq.question}</span>
                      </div>
                      {isOpen ? (
                        <ChevronUp size={20} className="text-secondary shrink-0" />
                      ) : (
                        <ChevronDown size={20} className="text-muted-foreground shrink-0" />
                      )}
                    </button>
                    {isOpen &&
                      (hasHtmlMarkup ? (
                        <div
                          className="px-5 pb-5 text-muted-foreground leading-relaxed prose prose-sm max-w-none [&_a]:text-secondary [&_a]:underline"
                          dangerouslySetInnerHTML={{ __html: sanitizeHtml(rawAnswer) }}
                        />
                      ) : (
                        <div className="px-5 pb-5 text-muted-foreground leading-relaxed whitespace-pre-line">
                          {rawAnswer}
                        </div>
                      ))}
                  </div>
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

export default FAQ;
