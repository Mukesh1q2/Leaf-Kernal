import { supabase } from "@/integrations/supabase/client";
import { filterActiveStorefrontConcerns, isRetiredHealthConcern } from "./wellnessConcerns";

export type QuizAnswers = {
  concerns: string[]; // active health_concern slugs
  lifestyle: string; // active | sedentary | stressed | balanced
  ageBand: string; // 18-30 | 31-45 | 46-60 | 60+
  format: string; // active category slug or "any"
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

export function deriveQuizFormatOptions(products: any[]): QuizFormatOption[] {
  const seen = new Map<string, string>();
  for (const p of products || []) {
    if (p?.is_active === false) continue;
    if (p?.stock_quantity !== null && p?.stock_quantity !== undefined && p.stock_quantity <= 0) continue;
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
  concernNameMap: Record<string, string> = {}
): ScoredProduct[] {
  const activeInStock = (rawProducts || []).filter((p) => {
    if (!p || p.is_active === false) return false;
    if (p.stock_quantity !== null && p.stock_quantity !== undefined && Number(p.stock_quantity) <= 0) {
      return false;
    }
    return true;
  });

  if (activeInStock.length === 0) return [];

  const activeRequestedConcerns = (answers.concerns || []).filter(
    (slug) => !isRetiredHealthConcern({ slug, name: slug })
  );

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
      // Secondary fallback strictly against verified active product text when DB concern links are sparse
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

    // 2. Category / Pack Format preference
    if (answers.format && answers.format !== "any" && p.category?.slug === answers.format) {
      score += 2;
      reasons.push(`Available in ${p.category.name}`);
    }

    // 3. Routine lifestyle fit (grounded strictly in active concerns & product attributes)
    const searchable = getProductSearchableText(p);
    const linkedSlugs = activeLinkedConcerns.map((hc: any) => hc.slug);
    if (
      answers.lifestyle === "stressed" &&
      (linkedSlugs.some((c: string) => c.includes("sleep") || c.includes("mind")) ||
        searchable.includes("calm") ||
        searchable.includes("stress balance"))
    ) {
      score += 1;
      reasons.push("Matches high-pressure or rest-focused routines");
    }
    if (
      answers.lifestyle === "active" &&
      (linkedSlugs.some((c: string) => c.includes("nutrition") || c.includes("immunity")) ||
        searchable.includes("protein") ||
        searchable.includes("vitamins"))
    ) {
      score += 1;
      reasons.push("Daily plant nutrition for active days");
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

  // When a small catalog produces only a few exact matches, include remaining in-stock active picks
  // clearly separated as `matchType: "catalog"` so shoppers still get helpful options without false match claims.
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

export async function fetchQuizSetupData(): Promise<{
  concerns: QuizConcernOption[];
  formats: QuizFormatOption[];
  products: any[];
}> {
  const [{ data: concernsData, error: cErr }, { data: productsData, error: pErr }] = await Promise.all([
    supabase
      .from("health_concerns")
      .select("slug, name, is_active, sort_order")
      .eq("is_active", true)
      .order("sort_order"),
    supabase
      .from("products")
      .select("*, category:categories(slug, name), product_health_concerns(concern_id, health_concerns(slug, name, is_active))")
      .eq("is_active", true)
      .gt("stock_quantity", 0),
  ]);

  if (cErr) throw new Error(cErr.message);
  if (pErr) throw new Error(pErr.message);

  const activeConcerns = filterActiveStorefrontConcerns(concernsData || []).map((c: any) => ({
    slug: c.slug,
    name: c.name,
  }));

  const products = productsData || [];
  const formats = deriveQuizFormatOptions(products);

  return { concerns: activeConcerns, formats, products };
}

export async function recommendProducts(
  answers: QuizAnswers,
  limit = 6,
  cachedProducts?: any[],
  concernNameMap: Record<string, string> = {}
): Promise<ScoredProduct[]> {
  let products = cachedProducts;
  if (!products) {
    const { data, error } = await supabase
      .from("products")
      .select("*, category:categories(slug, name), product_health_concerns(concern_id, health_concerns(slug, name, is_active))")
      .eq("is_active", true)
      .gt("stock_quantity", 0);

    if (error) throw new Error(error.message);
    products = data || [];
  }

  return scoreProductsForQuiz(products, answers, limit, concernNameMap);
}
