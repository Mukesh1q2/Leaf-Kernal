import { useEffect, useState, useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, ArrowLeft, Sparkles, ShoppingBag, RefreshCw, Loader2, Check, AlertCircle } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { SEOHead } from "@/components/SEOHead";
import { useAuth } from "@/contexts/AuthContext";
import { useCart } from "@/contexts/CartContext";
import { useStoreSettings } from "@/hooks/useStoreSettings";
import { supabase } from "@/integrations/supabase/client";
import { hasAnyCmsRole } from "@/lib/cmsRoles";
import {
  DEFAULT_QUIZ_CONFIG,
  fetchQuizSetupData,
  recommendProducts,
  type QuizAnswers,
  type QuizConcernOption,
  type QuizConfig,
  type QuizFormatOption,
  type ScoredProduct,
} from "@/lib/quiz";
import { trackActivity } from "@/lib/activity";
import ProductImage from "@/components/ProductImage";

const Quiz = () => {
  const { user } = useAuth();
  const { addToCart } = useCart();
  const { settings, loading: settingsLoading } = useStoreSettings();
  const [searchParams] = useSearchParams();
  const previewParam = searchParams.get("preview") === "draft";

  const [isStaffPreviewAllowed, setIsStaffPreviewAllowed] = useState(false);
  const [roleChecked, setRoleChecked] = useState(!previewParam);
  const [step, setStep] = useState(0);
  const [quizConfig, setQuizConfig] = useState<QuizConfig>(DEFAULT_QUIZ_CONFIG);
  const [isDraftPreview, setIsDraftPreview] = useState(false);
  const [concerns, setConcerns] = useState<QuizConcernOption[]>([]);
  const [formats, setFormats] = useState<QuizFormatOption[]>([{ id: "any", label: "No preference" }]);
  const [catalogProducts, setCatalogProducts] = useState<any[] | null>(null);
  const [loadingSetup, setLoadingSetup] = useState(true);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<QuizAnswers>({ concerns: [], lifestyle: "", ageBand: "", format: "any" });
  const [results, setResults] = useState<ScoredProduct[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!previewParam || !user?.id) {
      setIsStaffPreviewAllowed(false);
      setRoleChecked(true);
      return;
    }
    let active = true;
    setRoleChecked(false);
    supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .then(({ data }) => {
        if (!active) return;
        const roles = (data || []).map((r: any) => r.role);
        setIsStaffPreviewAllowed(hasAnyCmsRole(roles));
        setRoleChecked(true);
      });
    return () => {
      active = false;
    };
  }, [previewParam, user?.id]);

  const loadQuizSetup = useCallback(async () => {
    if (previewParam && !roleChecked) return;
    setLoadingSetup(true);
    setSetupError(null);
    try {
      const setup = await fetchQuizSetupData(previewParam && isStaffPreviewAllowed);
      setConcerns(setup.concerns);
      setFormats(setup.formats);
      setCatalogProducts(setup.products);
      setQuizConfig(setup.config || DEFAULT_QUIZ_CONFIG);
      setIsDraftPreview(setup.isDraftPreview);
    } catch (err: any) {
      console.error("Failed to load quiz setup:", err);
      setSetupError("Unable to load wellness goals and current products right now. Please try again.");
    } finally {
      setLoadingSetup(false);
    }
  }, [previewParam, roleChecked, isStaffPreviewAllowed]);

  useEffect(() => {
    loadQuizSetup();
  }, [loadQuizSetup]);

  const configuredSteps = quizConfig.steps && quizConfig.steps.length > 0 ? quizConfig.steps : DEFAULT_QUIZ_CONFIG.steps;
  const enabledSteps = configuredSteps.filter((s) => s.enabled !== false);
  const steps = enabledSteps.length > 0 ? enabledSteps : configuredSteps;
  const totalSteps = steps.length;
  const activeStep = steps[Math.min(step, totalSteps - 1)];

  const canNext = (() => {
    if (!activeStep) return false;
    if (!activeStep.required) return true;
    if (activeStep.type === "concerns") {
      return concerns.length === 0 || (answers.concerns || []).length > 0;
    }
    if (activeStep.type === "format") {
      return Boolean(answers.format);
    }
    const val = answers[activeStep.key];
    return typeof val === "string" && val.length > 0;
  })();

  const submit = async () => {
    setLoading(true);
    setSubmitError(null);
    try {
      const concernNameMap = Object.fromEntries(concerns.map((c) => [c.slug, c.name]));
      const r = await recommendProducts(
        answers,
        quizConfig.resultLimit || 6,
        catalogProducts || undefined,
        concernNameMap,
        quizConfig
      );
      setResults(r);
      if (!isDraftPreview) {
        trackActivity("quiz_complete", undefined, { answers, count: r.length });
      }
    } catch (err: any) {
      console.error("Failed to generate recommendations:", err);
      setSubmitError("Could not calculate recommendations right now. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const reset = () => {
    setResults(null);
    setSubmitError(null);
    setStep(0);
    setAnswers({ concerns: [], lifestyle: "", ageBand: "", format: "any" });
  };

  const exactResults = (results || []).filter((r) => r.matchType === "exact");
  const catalogExtras = (results || []).filter((r) => r.matchType === "catalog");

  const isQuizPaused = !settingsLoading && !settings.quiz_enabled && !(previewParam && isStaffPreviewAllowed);

  if (isQuizPaused) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <SEOHead
          title="Wellness Quiz Temporarily Paused"
          description="Our personalized wellness quiz is temporarily paused. Explore our superfoods catalog in the meantime."
          url="https://leafandkernel.com/quiz"
        />
        <Header />
        <main className="flex-1 flex items-center justify-center px-6 py-20 text-center">
          <div className="max-w-md w-full rounded-2xl border border-border bg-card p-8 shadow-sm space-y-5">
            <div className="w-12 h-12 rounded-full bg-primary/10 text-primary mx-auto flex items-center justify-center">
              <Sparkles size={24} />
            </div>
            <h1 className="text-2xl font-heading font-bold text-foreground">
              Wellness Quiz Is Temporarily Paused
            </h1>
            <p className="text-sm text-muted-foreground leading-relaxed">
              We are updating our quiz recommendations to serve you better. Browse our full collection of plant-powered superfoods in the meantime.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Link
                to="/shop"
                className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium rounded-lg bg-primary text-primary-foreground hover:bg-forest-light transition-colors"
              >
                Explore Shop
                <ArrowRight size={15} />
              </Link>
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium rounded-lg border border-border text-foreground hover:bg-muted transition-colors"
              >
                Back to Home
              </Link>
            </div>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <SEOHead
        title="Personalized Ayurvedic Wellness Quiz"
        description="Take our 60-second Ayurvedic superfood assessment to find the perfect plant-powered routine for your health goals."
        url="https://leafandkernel.com/quiz"
      />
      <Header />
      {isDraftPreview && (
        <div className="bg-amber-600 text-white text-xs text-center py-1.5 px-4 font-medium">
          Quiz Draft Preview Mode (Visible to authorized CMS staff only)
        </div>
      )}
      <main className="flex-1">
        <section className="bg-gradient-to-br from-primary to-forest-light text-primary-foreground py-12">
          <div className="container">
            <div className="flex items-center gap-2 mb-3 opacity-90">
              <Sparkles size={18} />
              <span className="text-sm font-medium">{quizConfig.badgeLabel}</span>
            </div>
            <h1 className="text-3xl md:text-4xl font-heading font-bold">{quizConfig.heroTitle}</h1>
            <p className="opacity-80 mt-2 max-w-xl">{quizConfig.heroSubtitle}</p>
          </div>
        </section>

        <section className="container py-12">
          {!results ? (
            <div className="max-w-2xl mx-auto">
              <div className="flex items-center gap-2 mb-6">
                {Array.from({ length: totalSteps }).map((_, i) => (
                  <div
                    key={i}
                    className={`h-1.5 flex-1 rounded-full transition-colors ${i <= step ? "bg-secondary" : "bg-muted"}`}
                  />
                ))}
              </div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground mb-2">
                Step {step + 1} of {totalSteps}
              </p>

              <AnimatePresence mode="wait">
                <motion.div
                  key={activeStep?.id || step}
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  transition={{ duration: 0.25 }}
                >
                  {activeStep?.type === "concerns" && (
                    <>
                      <h2 className="text-2xl font-heading font-bold mb-1">{activeStep.title}</h2>
                      <p className="text-muted-foreground mb-6">{activeStep.subtitle}</p>
                      {loadingSetup ? (
                        <div className="grid grid-cols-2 gap-3 py-2">
                          {[1, 2, 3, 4].map((i) => (
                            <div key={i} className="h-14 rounded-xl border border-border/50 animate-pulse bg-muted/40" />
                          ))}
                        </div>
                      ) : setupError ? (
                        <div className="text-center py-8 border border-border rounded-xl p-6 bg-muted/30">
                          <AlertCircle className="mx-auto mb-2 text-destructive" size={24} />
                          <p className="text-sm text-muted-foreground mb-4">{setupError}</p>
                          <button
                            type="button"
                            onClick={loadQuizSetup}
                            className="px-4 py-2 text-sm bg-primary text-primary-foreground rounded-lg hover:bg-forest-light transition-colors"
                          >
                            Retry
                          </button>
                        </div>
                      ) : concerns.length === 0 ? (
                        <div className="text-center py-8 border border-border rounded-xl p-6 bg-muted/30">
                          <p className="text-sm text-muted-foreground mb-2">
                            Continue to choose your preferred product format from our active collection.
                          </p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-3">
                          {concerns.map((c) => {
                            const sel = (answers.concerns || []).includes(c.slug);
                            return (
                              <button
                                key={c.slug}
                                type="button"
                                onClick={() => {
                                  setAnswers((a) => ({
                                    ...a,
                                    concerns: sel ? a.concerns.filter((x) => x !== c.slug) : [...a.concerns, c.slug],
                                  }));
                                }}
                                className={`p-4 rounded-xl border text-left transition-all ${
                                  sel ? "border-secondary bg-secondary/5 shadow-sm" : "border-border hover:border-secondary/50"
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <span className="font-medium text-foreground">{c.name}</span>
                                  {sel && <Check size={16} className="text-secondary" />}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}

                  {activeStep?.type === "single_choice" && (
                    <>
                      <h2 className="text-2xl font-heading font-bold mb-1">{activeStep.title}</h2>
                      <p className="text-muted-foreground mb-6">{activeStep.subtitle}</p>
                      <div className="grid grid-cols-2 gap-3">
                        {(activeStep.options || []).map((opt) => {
                          const selected = answers[activeStep.key] === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setAnswers((a) => ({ ...a, [activeStep.key]: opt.id }))}
                              className={`p-4 rounded-xl border text-left transition-all ${
                                selected ? "border-secondary bg-secondary/5" : "border-border hover:border-secondary/50"
                              }`}
                            >
                              <div className="font-medium text-foreground">{opt.label}</div>
                              {opt.desc && <div className="text-xs text-muted-foreground mt-0.5">{opt.desc}</div>}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {activeStep?.type === "format" && (
                    <>
                      <h2 className="text-2xl font-heading font-bold mb-1">{activeStep.title}</h2>
                      <p className="text-muted-foreground mb-6">{activeStep.subtitle}</p>
                      <div className="grid grid-cols-2 gap-3">
                        {formats.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setAnswers((a) => ({ ...a, format: f.id }))}
                            className={`p-4 rounded-xl border text-center transition-all ${
                              answers.format === f.id ? "border-secondary bg-secondary/5" : "border-border hover:border-secondary/50"
                            }`}
                          >
                            <span className="font-medium text-foreground">{f.label}</span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}

                  {step === totalSteps - 1 && submitError && (
                    <div className="mt-4 p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-xs text-destructive flex items-center justify-between gap-2">
                      <span>{submitError}</span>
                      <button type="button" onClick={submit} className="underline font-semibold shrink-0">
                        Retry
                      </button>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>

              <div className="flex items-center justify-between mt-8">
                <button
                  type="button"
                  disabled={step === 0}
                  onClick={() => setStep((s) => Math.max(0, s - 1))}
                  className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground disabled:opacity-30"
                >
                  <ArrowLeft size={16} /> Back
                </button>
                {step < totalSteps - 1 ? (
                  <button
                    type="button"
                    disabled={!canNext}
                    onClick={() => setStep((s) => s + 1)}
                    className="inline-flex items-center gap-2 px-6 py-3 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-forest-light transition-colors disabled:opacity-50"
                  >
                    Next <ArrowRight size={16} />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!canNext || loading}
                    onClick={submit}
                    className="inline-flex items-center gap-2 px-6 py-3 bg-secondary text-secondary-foreground font-semibold rounded-lg hover:bg-leaf transition-colors disabled:opacity-50"
                  >
                    {loading ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} See My Plan
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="max-w-5xl mx-auto">
              <div className="flex items-center justify-between flex-wrap gap-4 mb-6">
                <div>
                  <h2 className="text-2xl md:text-3xl font-heading font-bold">Your wellness plan</h2>
                  <p className="text-muted-foreground mt-1">
                    {results.length} curated picks for {answers.concerns.length} goals.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={reset}
                  className="inline-flex items-center gap-1.5 text-sm text-secondary hover:underline"
                >
                  <RefreshCw size={14} /> Retake quiz
                </button>
              </div>
              {results.length === 0 ? (
                <div className="text-center py-16 bg-muted rounded-2xl">
                  <p className="text-muted-foreground mb-3">
                    No active in-stock products matched yet — explore our shop or try broader options.
                  </p>
                  <div className="flex items-center justify-center gap-4">
                    <button type="button" onClick={reset} className="text-secondary hover:underline">
                      Retake quiz
                    </button>
                    <Link to="/shop" className="text-primary font-semibold hover:underline">
                      Browse Shop
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="space-y-8">
                  {exactResults.length > 0 && (
                    <div>
                      <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-4">
                        Best Matches From Our Active Range ({exactResults.length})
                      </h3>
                      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                        {exactResults.map(({ product, reasons }, idx) => (
                          <motion.div
                            key={product.id}
                            initial={{ opacity: 0, y: 16 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: idx * 0.05 }}
                            className="bg-background border border-border rounded-2xl overflow-hidden flex flex-col"
                          >
                            <Link to={`/product/${product.slug}`} className="aspect-square bg-cream-dark overflow-hidden">
                              <ProductImage
                                src={product.image_url}
                                slug={product.slug}
                                name={product.name}
                                className="w-full h-full object-cover hover:scale-105 transition-transform duration-500"
                              />
                            </Link>
                            <div className="p-4 flex-1 flex flex-col">
                              <Link
                                to={`/product/${product.slug}`}
                                className="font-heading font-semibold text-foreground hover:text-secondary"
                              >
                                {product.name}
                              </Link>
                              {reasons.length > 0 && (
                                <ul className="mt-2 space-y-1">
                                  {reasons.slice(0, 3).map((r, i) => (
                                    <li key={i} className="text-xs text-muted-foreground flex items-start gap-1.5">
                                      <Check size={12} className="text-secondary mt-0.5 shrink-0" /> {r}
                                    </li>
                                  ))}
                                </ul>
                              )}
                              <div className="mt-auto pt-3 flex items-center justify-between">
                                <span className="font-bold text-foreground">₹{product.price}</span>
                                <button
                                  type="button"
                                  onClick={() => addToCart(product.id, 1)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary text-primary-foreground text-xs font-semibold rounded-lg hover:bg-forest-light transition-colors"
                                >
                                  <ShoppingBag size={12} /> Add
                                </button>
                              </div>
                            </div>
                          </motion.div>
                        ))}
                      </div>
                    </div>
                  )}

                  {catalogExtras.length > 0 && (
                    <div>
                      <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                        {exactResults.length > 0 ? "Also From Our Current Collection" : "Available In Our Current Collection"}
                      </h3>
                      <p className="text-xs text-muted-foreground mb-4">
                        Showing other in-stock Leaf &amp; Kernel superfoods you can pair with your routine.
                      </p>
                      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                        {catalogExtras.map(({ product, reasons }, idx) => (
                          <motion.div
                            key={product.id}
                            initial={{ opacity: 0, y: 16 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: idx * 0.05 }}
                            className="bg-background border border-border rounded-2xl overflow-hidden flex flex-col"
                          >
                            <Link to={`/product/${product.slug}`} className="aspect-square bg-cream-dark overflow-hidden">
                              <ProductImage
                                src={product.image_url}
                                slug={product.slug}
                                name={product.name}
                                className="w-full h-full object-cover hover:scale-105 transition-transform duration-500"
                              />
                            </Link>
                            <div className="p-4 flex-1 flex flex-col">
                              <Link
                                to={`/product/${product.slug}`}
                                className="font-heading font-semibold text-foreground hover:text-secondary"
                              >
                                {product.name}
                              </Link>
                              {reasons.length > 0 && (
                                <ul className="mt-2 space-y-1">
                                  {reasons.slice(0, 2).map((r, i) => (
                                    <li key={i} className="text-xs text-muted-foreground flex items-start gap-1.5">
                                      <Check size={12} className="text-secondary mt-0.5 shrink-0" /> {r}
                                    </li>
                                  ))}
                                </ul>
                              )}
                              <div className="mt-auto pt-3 flex items-center justify-between">
                                <span className="font-bold text-foreground">₹{product.price}</span>
                                <button
                                  type="button"
                                  onClick={() => addToCart(product.id, 1)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary text-primary-foreground text-xs font-semibold rounded-lg hover:bg-forest-light transition-colors"
                                >
                                  <ShoppingBag size={12} /> Add
                                </button>
                              </div>
                            </div>
                          </motion.div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
              <div className="text-center mt-10 text-sm text-muted-foreground">
                {user ? (
                  "Your plan is saved to your activity."
                ) : (
                  <>
                    Sign in to save your plan.{" "}
                    <Link to="/auth" className="text-secondary hover:underline">
                      Sign in
                    </Link>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default Quiz;
