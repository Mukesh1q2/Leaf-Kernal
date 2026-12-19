import { useEffect, useState, useCallback } from "react";
import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { filterActiveStorefrontConcerns, resolveConcernIcon } from "@/lib/wellnessConcerns";

interface HealthConcernItem {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: string | null;
  sort_order: number;
  is_active?: boolean | null;
}

const HealthConcerns = () => {
  const [concerns, setConcerns] = useState<HealthConcernItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadConcerns = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data, error: queryError } = await supabase
        .from("health_concerns")
        .select("*")
        .eq("is_active", true)
        .order("sort_order");

      if (queryError) {
        setError("Could not load wellness concerns right now.");
        setConcerns([]);
      } else {
        setConcerns(filterActiveStorefrontConcerns(data || []));
      }
    } catch {
      setError("Could not load wellness concerns right now.");
      setConcerns([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConcerns();
  }, [loadConcerns]);

  if (!loading && !error && concerns.length === 0) {
    return null;
  }

  const itemsToRender = concerns.map((c) => {
    const resolvedIcon = resolveConcernIcon(c.icon, c.slug);
    return {
      id: c.id,
      label: c.name,
      desc: c.description || "Holistic wellness",
      slug: c.slug,
      resolvedIcon,
    };
  });

  return (
    <section id="concerns" className="py-16 md:py-24 bg-muted">
      <div className="container">
        <div className="text-center mb-12">
          <span className="text-secondary text-sm font-semibold uppercase tracking-widest">Targeted Wellness</span>
          <h2 className="text-3xl md:text-4xl font-heading font-bold text-foreground mt-2">
            Shop by Health Concern
          </h2>
          <p className="text-muted-foreground mt-3 max-w-md mx-auto">
            Find the right superfoods tailored to your unique health goals.
          </p>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-36 rounded-xl bg-background/80 animate-pulse" />
            ))}
          </div>
        ) : error ? (
          <div className="text-center py-8">
            <p className="text-sm text-muted-foreground mb-3">{error}</p>
            <button
              type="button"
              onClick={loadConcerns}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-primary text-primary-foreground hover:bg-forest-light transition-colors"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4 max-w-5xl mx-auto">
            {itemsToRender.map((item, i) => {
              const MotionLink = motion(Link);
              return (
                <MotionLink
                  key={item.slug}
                  to={`/shop?concern=${item.slug}`}
                  initial={{ opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ delay: i * 0.04 }}
                  className="group flex flex-col items-center p-4 bg-background rounded-xl hover:shadow-lg transition-all duration-300 hover:-translate-y-1 text-center"
                >
                  <div className="w-14 h-14 rounded-full bg-leaf/10 flex items-center justify-center mb-3 group-hover:bg-secondary group-hover:text-secondary-foreground transition-colors text-xl">
                    {item.resolvedIcon.kind === "emoji" ? (
                      <span aria-hidden="true">{item.resolvedIcon.emoji}</span>
                    ) : (
                      <item.resolvedIcon.Icon
                        size={24}
                        aria-hidden="true"
                        className="text-secondary group-hover:text-secondary-foreground"
                      />
                    )}
                  </div>
                  <span className="text-sm font-semibold text-foreground text-center line-clamp-1">{item.label}</span>
                  <span className="text-xs text-muted-foreground text-center mt-1 line-clamp-2">{item.desc}</span>
                </MotionLink>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};

export default HealthConcerns;
