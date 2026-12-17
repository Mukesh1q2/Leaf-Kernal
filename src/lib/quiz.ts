import { supabase } from "@/integrations/supabase/client";
import { filterActiveStorefrontConcerns, isRetiredHealthConcern } from "./wellnessConcerns";

export type QuizAnswers = {
  concerns: string[]; // active health_concern slugs
  lifestyle: string; // active | sedentary | stressed | balanced | custom
  ageBand: string; // 18-30 | 31-45 | 46-60 | 60+ | custom
  format: string; // active category slug or "any"
  [key: string]: string | string[];
};

export type QuizOptionRule = {
  id: string;
  label: string;
  desc?: string;
  weight?: number;
  targetConcerns?: string[];
  keywords?: string[];
  reason?: string;
};

export type QuizStepType = "concerns" | "single_choice" | "format";

export type QuizStepConfig = {
  id: string;
  key: string;
  type: QuizStepType;
  title: string;
  subtitle: string;
  enabled?: boolean;
  required: boolean;
  multiSelect: boolean;
  options: QuizOptionRule[];
};

export type QuizConfig = {
  badgeLabel: string;
  heroTitle: string;
  heroSubtitle: string;
  resultLimit: number;
  steps: QuizStepConfig[];
};

export type QuizVersionRecord = {
  id: string;
  version_number: number;
  status: "draft" | "published" | "archived";
  title: string;
  subtitle: string;
  config: QuizConfig;
  notes?: string | null;
  published_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type ScoredProduct = {
  product: any;
  score: number;
  reasons: string[];
  matchType: "exact" | "catalog";
};

export type QuizFormatOption = {
  id: string;
  label: string;
};

export type QuizConcernOption = {
  slug: string;
  name: string;
};

export const DEFAULT_QUIZ_CONFIG: QuizConfig = {
  badgeLabel: "Your Personalised Wellness Plan",
  heroTitle: "Find your superfoods in 60 seconds",
  heroSubtitle:
    "Answer quick questions and we'll curate Ayurvedic picks tailored to your goals, routine, and preferred format.",
  resultLimit: 6,
  steps: [
    {
      id: "concerns",
      key: "concerns",
      type: "concerns",
      title: "What are your top wellness goals?",
      subtitle: "Pick all that apply from our current focus areas.",
      required: true,
      multiSelect: true,
      options: [],
    },
    {
      id: "lifestyle",
      key: "lifestyle",
      type: "single_choice",
      title: "How would you describe your routine?",
      subtitle: "Choose the closest daily pattern.",
      required: true,
      multiSelect: false,
      options: [
        {
          id: "active",
          label: "Active",
          desc: "Workouts, sports, on the move",
          weight: 1,
          targetConcerns: ["nutrition-support", "immunity"],
          keywords: ["protein", "vitamins", "fiber"],
          reason: "Daily plant nutrition for active days",
        },
        {
          id: "sedentary",
          label: "Sedentary",
          desc: "Mostly desk-bound days",
          weight: 1,
          targetConcerns: ["nutrition-support", "heart", "heart-care", "mind-focus"],
          keywords: ["fiber", "vitamins", "antioxidant", "low glycemic"],
          reason: "Plant fiber and antioxidant nutrition for desk-heavy days",
        },
        {
          id: "stressed",
          label: "High Pressure",
          desc: "Busy schedule, prioritizing calm & rest",
          weight: 1,
          targetConcerns: ["sleep-care", "mind-focus"],
          keywords: ["calm", "stress balance", "ashwagandha"],
          reason: "Matches high-pressure or rest-focused routines",
        },
        {
          id: "balanced",
          label: "Balanced",
          desc: "Steady everyday routines",
          weight: 1,
          targetConcerns: ["immunity", "nutrition-support"],
          keywords: ["everyday", "vitamins", "antioxidant"],
          reason: "Clean everyday superfood support for steady routines",
        },
      ],
    },
    {
      id: "ageBand",
      key: "ageBand",
      type: "single_choice",
      title: "Your life stage?",
      subtitle: "Helps prioritize foundational nutrition or restorative support.",
      required: true,
      multiSelect: false,
      options: [
        {
          id: "18-30",
          label: "18 – 30",
          desc: "Energy, focus & daily greens",
          weight: 1,
          targetConcerns: ["mind-focus", "nutrition-support"],
          keywords: ["vitamins", "protein", "antioxidant"],
          reason: "Fits busy early-career energy & focus routines",
        },
        {
          id: "31-45",
          label: "31 – 45",
          desc: "Stress balance, immunity & stamina",
          weight: 1,
          targetConcerns: ["immunity", "sleep-care", "mind-focus"],
          keywords: ["stress balance", "immunity", "calm"],
          reason: "Tailored for balancing work, family & recovery",
        },
        {
          id: "46-60",
          label: "46 – 60",
          desc: "Heart wellness, fiber & clean minerals",
          weight: 1,
          targetConcerns: ["heart", "heart-care", "nutrition-support"],
          keywords: ["heart", "fiber", "minerals", "low glycemic"],
          reason: "Prioritizes cardiovascular & mineral support",
        },
        {
          id: "60+",
          label: "60+",
          desc: "Gentle digestion, sleep & calcium support",
          weight: 1,
          targetConcerns: ["sleep-care", "heart-care", "nutrition-support"],
          keywords: ["calcium", "fiber", "calm", "antioxidant"],
          reason: "Gentle plant-based nourishment & restful evenings",
        },
      ],
    },
    {
      id: "format",
      key: "format",
      type: "format",
      title: "Preferred format?",
      subtitle: "Only formats currently available in stock are shown below.",
      required: true,
      multiSelect: false,
      options: [],
    },
  ],
};

const ACTIVE_CONCERN_KEYWORDS: Record<string, string[]> = {
  immunity: ["immunity", "immune", "antioxidant", "vitamins", "vitality"],
  "sleep-care": ["sleep", "calm", "stress balance", "ashwagandha"],
  "mind-focus": ["focus", "calm", "stress balance", "clarity", "ashwagandha"],
  heart: ["heart", "cardiovascular", "low glycemic", "fiber", "antioxidant"],
  "heart-care": ["heart", "cardiovascular", "low glycemic", "fiber", "antioxidant"],
  "nutrition-support": ["nutrition", "vitamins", "minerals", "plant protein", "fiber", "everyday"],
};

function getProductSearchableText(product: any): string {
  return [
    product?.name || "",
    product?.short_description || "",
    product?.benefits || "",
    product?.ingredients || "",
  ]
    .join(" ")
    .toLowerCase();
}

export function validateQuizConfig(
  config: QuizConfig,
  activeConcernSlugs: string[] = []
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!config || !config.heroTitle?.trim()) {
    errors.push("Quiz title is required.");
  }
  if (!Array.isArray(config?.steps) || config.steps.length === 0) {
    errors.push("At least one quiz step is required.");
    return { valid: false, errors };
  }
  const seenKeys = new Set<string>();
  const enabledSteps = config.steps.filter((s) => s.enabled !== false);
  if (enabledSteps.length === 0) {
    errors.push("At least one quiz step must remain enabled.");
  }
  for (const step of enabledSteps) {
    if (!step.title?.trim()) errors.push(`Step '${step.id}' needs a question title.`);
    if (!step.key?.trim()) errors.push(`Step '${step.id}' needs a key.`);
    if (seenKeys.has(step.key)) errors.push(`Duplicate step key '${step.key}'.`);
    seenKeys.add(step.key);
    if (step.type === "single_choice") {
      if (!Array.isArray(step.options) || step.options.length < 2) {
        errors.push(`Question "${step.title || step.id}" must have at least 2 options.`);
      }
      for (const opt of step.options || []) {
        if (!opt.label?.trim()) {
          errors.push(`Option in "${step.title || step.id}" is missing a label.`);
        }
        for (const slug of opt.targetConcerns || []) {
          if (isRetiredHealthConcern({ slug, name: slug })) {
            errors.push(`Option "${opt.label}" references retired health concern "${slug}".`);
          } else if (activeConcernSlugs.length > 0 && !activeConcernSlugs.includes(slug)) {
            errors.push(`Option "${opt.label}" references inactive concern "${slug}".`);
          }
        }
      }
    }
  }
  const limit = Number(config.resultLimit || 0);
  if (!Number.isFinite(limit) || limit < 1 || limit > 12) {
    errors.push("Result limit must be between 1 and 12.");
  }
  return { valid: errors.length === 0, errors };
}

export function isProductEligibleForQuiz(p: any): boolean {
  if (!p || p.is_active === false) return false;
  if (p.stock_quantity !== null && p.stock_quantity !== undefined && Number(p.stock_quantity) <= 0) {
    return false;
  }
  if (p.category) {
    if (p.category.is_active === false || p.category.slug === "bundles") {
      return false;
    }
  }
  return true;
}

export function deriveQuizFormatOptions(products: any[]): QuizFormatOption[] {
  const seen = new Map<string, string>();
  for (const p of products || []) {
    if (!isProductEligibleForQuiz(p)) continue;
    const slug = p?.category?.slug;
    const name = p?.category?.name;
    if (slug && name && !seen.has(slug)) {
      seen.set(slug, name);
    }
  }
  const options: QuizFormatOption[] = Array.from(seen.entries()).map(([id, label]) => ({ id, label }));
  options.push({ id: "any", label: "No preference" });
  return options;
}

export function scoreProductsForQuiz(
  rawProducts: any[],
  answers: QuizAnswers,
  limit = 6,
  concernNameMap: Record<string, string> = {},
  quizConfig: QuizConfig = DEFAULT_QUIZ_CONFIG
): ScoredProduct[] {
  const activeInStock = (rawProducts || []).filter(isProductEligibleForQuiz);

  if (activeInStock.length === 0) return [];

  const activeRequestedConcerns = (answers.concerns || []).filter(
    (slug) => !isRetiredHealthConcern({ slug, name: slug })
  );

  // Gather selected choice option rules from active quizConfig (handles lifestyle, ageBand, or custom questions)
  const selectedRules: QuizOptionRule[] = [];
  for (const step of quizConfig.steps || []) {
    if (step.type !== "single_choice") continue;
    const chosenId = answers[step.key];
    if (typeof chosenId === "string" && chosenId) {
      const rule = (step.options || []).find((opt) => opt.id === chosenId);
      if (rule) selectedRules.push(rule);
    }
  }

  const scored: ScoredProduct[] = activeInStock.map((p: any) => {
    let score = 0;
    const reasons: string[] = [];

    // 1. Direct verified DB product_health_concerns (excluding retired concerns)
    const activeLinkedConcerns = (p.product_health_concerns || [])
      .map((x: any) => x.health_concerns)
      .filter((hc: any) => hc && !isRetiredHealthConcern(hc));

    const matchedLinked = activeLinkedConcerns.filter((hc: any) =>
      activeRequestedConcerns.includes(hc.slug)
    );

    if (matchedLinked.length > 0) {
      score += matchedLinked.length * 4;
      reasons.push(`Selected for ${matchedLinked.map((m: any) => m.name).join(" & ")}`);
    } else if (activeRequestedConcerns.length > 0) {
      const text = getProductSearchableText(p);
      const textMatchedNames: string[] = [];
      for (const slug of activeRequestedConcerns) {
        const keywords = ACTIVE_CONCERN_KEYWORDS[slug];
        if (keywords && keywords.some((kw) => text.includes(kw))) {
          textMatchedNames.push(concernNameMap[slug] || slug.replace(/-/g, " "));
        }
      }
      if (textMatchedNames.length > 0) {
        score += textMatchedNames.length * 2;
        reasons.push(`Contains plant ingredients suited for ${textMatchedNames.join(" & ")}`);
      }
    }

    // 2. Category / Pack Format preference (prioritized cleanly when selected)
    if (answers.format && answers.format !== "any" && p.category?.slug === answers.format) {
      score += 5;
      reasons.push(`Available in ${p.category.name}`);
    }

    // 3. CMS-configured single-choice rule matching (lifestyle, ageBand, and custom steps)
    const searchable = getProductSearchableText(p);
    const linkedSlugs = activeLinkedConcerns.map((hc: any) => hc.slug);
    for (const rule of selectedRules) {
      const concernHit = (rule.targetConcerns || []).some((c) => linkedSlugs.includes(c));
      const keywordHit = (rule.keywords || []).some((kw) => searchable.includes(kw.toLowerCase()));
      if (concernHit || keywordHit) {
        score += Number(rule.weight ?? 1);
        if (rule.reason && !reasons.includes(rule.reason)) {
          reasons.push(rule.reason);
        }
      }
    }

    // 4. Verified buyer rating boost (only when real reviews exist)
    const reviewCount = Number(p.review_count || 0);
    const rating = Number(p.rating || 0);
    if (reviewCount > 0 && rating >= 4.5) {
      score += 1;
      reasons.push(`Rated ${rating.toFixed(1)}★ (${reviewCount} reviews)`);
    }

    return {
      product: p,
      score,
      reasons,
      matchType: score > 0 ? ("exact" as const) : ("catalog" as const),
    };
  });

  const sorted = scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return Number(b.product.rating || 0) - Number(a.product.rating || 0);
  });

  const exactMatches = sorted.filter((s) => s.matchType === "exact");
  if (exactMatches.length >= limit || exactMatches.length === sorted.length) {
    return exactMatches.slice(0, limit);
  }

  const catalogExtras = sorted
    .filter((s) => s.matchType === "catalog")
    .map((s) => ({
      ...s,
      reasons: s.product?.category?.name
        ? [`Current in-stock selection (${s.product.category.name})`]
        : ["Current in-stock selection"],
    }));

  return [...exactMatches, ...catalogExtras].slice(0, limit);
}

export async function fetchQuizSetupData(previewDraft: boolean = false): Promise<{
  concerns: QuizConcernOption[];
  formats: QuizFormatOption[];
  products: any[];
  config: QuizConfig;
  isDraftPreview: boolean;
}> {
  const versionPromise = (supabase.from("quiz_versions" as any) as any)
    .select("version_number, status, config")
    .eq("status", previewDraft ? "draft" : "published")
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  const [{ data: concernsData, error: cErr }, { data: productsData, error: pErr }, { data: versionRow }] =
    await Promise.all([
      supabase
        .from("health_concerns")
        .select("slug, name, is_active, sort_order")
        .eq("is_active", true)
        .order("sort_order"),
      supabase
        .from("products")
        .select("*, category:categories(slug, name, is_active), product_health_concerns(concern_id, health_concerns(slug, name, is_active))")
        .eq("is_active", true)
        .gt("stock_quantity", 0),
      versionPromise,
    ]);

  if (cErr) throw new Error(cErr.message);
  if (pErr) throw new Error(pErr.message);

  const activeConcerns = filterActiveStorefrontConcerns(concernsData || []).map((c: any) => ({
    slug: c.slug,
    name: c.name,
  }));

  const products = (productsData || []).filter(isProductEligibleForQuiz);
  const formats = deriveQuizFormatOptions(products);
  let resolvedVersionRow = versionRow;
  if (previewDraft && !resolvedVersionRow?.config?.steps) {
    const { data: pubFallback } = await (supabase.from("quiz_versions" as any) as any)
      .select("version_number, status, config")
      .eq("status", "published")
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    resolvedVersionRow = pubFallback;
  }
  const config: QuizConfig = resolvedVersionRow?.config?.steps ? resolvedVersionRow.config : DEFAULT_QUIZ_CONFIG;

  return {
    concerns: activeConcerns,
    formats,
    products,
    config,
    isDraftPreview: Boolean(previewDraft && versionRow?.status === "draft"),
  };
}

export async function recommendProducts(
  answers: QuizAnswers,
  limit = 6,
  cachedProducts?: any[],
  concernNameMap: Record<string, string> = {},
  quizConfig: QuizConfig = DEFAULT_QUIZ_CONFIG
): Promise<ScoredProduct[]> {
  let products = cachedProducts;
  if (!products) {
    const { data, error } = await supabase
      .from("products")
      .select("*, category:categories(slug, name, is_active), product_health_concerns(concern_id, health_concerns(slug, name, is_active))")
      .eq("is_active", true)
      .gt("stock_quantity", 0);

    if (error) throw new Error(error.message);
    products = (data || []).filter(isProductEligibleForQuiz);
  }

  return scoreProductsForQuiz(products, answers, limit, concernNameMap, quizConfig);
}
