import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { ChevronDown, ChevronUp } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { SEOHead } from "@/components/SEOHead";
import { generateFAQSchema } from "@/lib/seo";

const FAQ = () => {
  const [faqs, setFaqs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    supabase
      .from("faqs")
      .select("*")
      .eq("is_active", true)
      .order("sort_order")
      .then(({ data }) => {
        setFaqs(data || []);
        setLoading(false);
      });
  }, []);

  return (
    <div className="min-h-screen bg-background">
      <SEOHead
        title="Frequently Asked Questions"
        description="Find answers to common questions about Leaf & Kernel superfoods, shipping, dosage, and quality certifications."
        jsonLd={generateFAQSchema(faqs)}
      />
      <Header />
      <main>
        <div className="bg-primary py-12 text-center">
          <h1 className="text-3xl md:text-4xl font-heading font-bold text-primary-foreground">
            Frequently Asked Questions
          </h1>
        </div>
        <div className="container py-12 max-w-3xl mx-auto">
          {loading ? (
            <div className="text-center text-muted-foreground py-12">Loading FAQs…</div>
          ) : faqs.length === 0 ? (
            <div className="text-center text-muted-foreground py-12">
              No FAQs published yet. Feel free to reach out via our Contact page.
            </div>
          ) : (
            <div className="space-y-3">
              {faqs.map((faq) => {
                const isOpen = openId === faq.id;
                return (
                  <div key={faq.id} className="border border-border rounded-xl overflow-hidden">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenId(isOpen ? null : faq.id)}
                      className="w-full flex items-center justify-between p-5 text-left"
                    >
                      <span className="font-heading font-semibold text-foreground pr-4">{faq.question}</span>
                      {isOpen ? (
                        <ChevronUp size={20} className="text-secondary shrink-0" />
                      ) : (
                        <ChevronDown size={20} className="text-muted-foreground shrink-0" />
                      )}
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-5 text-muted-foreground leading-relaxed whitespace-pre-line">
                        {faq.answer}
                      </div>
                    )}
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
