import { useState } from "react";
import { motion } from "framer-motion";
import { Send, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useStoreSettings } from "@/hooks/useStoreSettings";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const Newsletter = ({ variant = "section" }: { variant?: "section" | "compact" }) => {
  const { settings } = useStoreSettings();
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = email.trim().toLowerCase();
    if (!value) {
      setError("Please enter your email address.");
      return;
    }
    if (!EMAIL_RE.test(value)) {
      setError("Please enter a valid email address.");
      return;
    }
    setError(null);
    setSubmitting(true);

    try {
      const { data, error: invokeErr } = await supabase.functions.invoke("newsletter-action", {
        body: {
          action: "subscribe",
          email: value,
          website,
          source: variant === "compact" ? "website_footer" : "homepage_newsletter",
        },
      });

      if (invokeErr || !data?.ok) {
        throw new Error(data?.error || invokeErr?.message || "Subscription failed.");
      }

      if (data.alreadySubscribed) {
        toast.info("You're already subscribed to our newsletter! 🌿");
      } else if (data.emailSent) {
        toast.success(`You're subscribed! Check your inbox for a welcome note from ${settings.store_name} 🌿`);
      } else {
        toast.success(`You're subscribed to the ${settings.store_name} newsletter! 🌿`);
      }
      setEmail("");
    } catch (err: any) {
      toast.error(err?.message || "Subscription failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (variant === "compact") {
    return (
      <form onSubmit={handleSubmit} noValidate className="space-y-2">
        <label htmlFor="footer-newsletter-email" className="block text-xs font-medium text-primary-foreground/90">
          Subscribe for wellness guides &amp; launches
        </label>
        <div className="sr-only" aria-hidden="true">
          <input
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </div>
        <div className="flex gap-2">
          <input
            id="footer-newsletter-email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="Your email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError(null);
            }}
            aria-invalid={!!error}
            className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg bg-primary-foreground/10 border border-primary-foreground/20 text-primary-foreground placeholder:text-primary-foreground/60 focus:outline-none focus:ring-2 focus:ring-secondary"
          />
          <button
            type="submit"
            disabled={submitting}
            className="px-3 py-2 rounded-lg bg-secondary text-secondary-foreground text-xs font-semibold hover:opacity-90 disabled:opacity-60 shrink-0"
          >
            {submitting ? <Loader2 size={14} className="animate-spin" /> : "Join"}
          </button>
        </div>
        {error && <p className="text-[11px] text-amber-200">{error}</p>}
      </form>
    );
  }

  return (
    <section className="py-16 md:py-24">
      <div className="container">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="max-w-2xl mx-auto text-center"
        >
          <span className="text-secondary text-sm font-semibold uppercase tracking-widest">Stay Connected</span>
          <h2 className="text-3xl md:text-4xl font-heading font-bold text-foreground mt-2 mb-4">
            Join the {settings.store_name} Family
          </h2>
          <p className="text-muted-foreground mb-8">
            Get wellness tips, Ayurvedic recipes, early access to new products, and exclusive offers delivered to your inbox.
          </p>

          <form
            onSubmit={handleSubmit}
            noValidate
            className="flex flex-col sm:flex-row gap-3 max-w-md mx-auto"
          >
            <div className="sr-only" aria-hidden="true">
              <input
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
              />
            </div>
            <div className="flex-1 text-left">
              <label htmlFor="newsletter-email-input" className="sr-only">
                Email address for newsletter
              </label>
              <input
                id="newsletter-email-input"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="Enter your email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError(null);
                }}
                aria-invalid={!!error}
                aria-describedby={error ? "newsletter-email-error" : undefined}
                className={`w-full px-4 py-3 rounded-lg border bg-background text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 ${
                  error ? "border-destructive focus:ring-destructive/40" : "border-border focus:ring-secondary/50"
                }`}
              />
              {error && (
                <p id="newsletter-email-error" className="text-xs text-destructive mt-1.5">
                  {error}
                </p>
              )}
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-forest-light transition-colors disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Subscribing...
                </>
              ) : (
                <>
                  Subscribe <Send size={16} />
                </>
              )}
            </button>
          </form>
          <p className="text-xs text-muted-foreground mt-3">No spam, unsubscribe anytime with one click. 🌿</p>
        </motion.div>
      </div>
    </section>
  );
};

export default Newsletter;
