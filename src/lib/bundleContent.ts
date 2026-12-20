export interface BundleContentInput {
  short_summary?: string | null;
  description?: string | null;
  name?: string | null;
}

export interface BundleContentLayout {
  summary: string;
  longDescription: string | null;
  hasLongDescription: boolean;
}

const MAX_FALLBACK_SUMMARY_LEN = 160;

/**
 * Splits bundle copy into a concise intro summary and an optional expandable
 * detailed description without duplicating identical text.
 */
export function deriveBundleContent(input: BundleContentInput): BundleContentLayout {
  const cleanShort = (input.short_summary || "").replace(/\s+/g, " ").trim();
  const cleanFull = (input.description || "").trim();
  const normalizedFull = cleanFull.replace(/\s+/g, " ");

  if (cleanShort) {
    const isDuplicate =
      !cleanFull || normalizedFull.toLowerCase() === cleanShort.toLowerCase();
    return {
      summary: cleanShort,
      longDescription: isDuplicate ? null : cleanFull,
      hasLongDescription: !isDuplicate,
    };
  }

  if (!cleanFull) {
    return {
      summary: input.name
        ? `Curated wellness combo featuring ${input.name}.`
        : "Curated multi-product wellness combo.",
      longDescription: null,
      hasLongDescription: false,
    };
  }

  if (normalizedFull.length <= MAX_FALLBACK_SUMMARY_LEN) {
    return {
      summary: normalizedFull,
      longDescription: null,
      hasLongDescription: false,
    };
  }

  // Prefer breaking cleanly at the first sentence end within a reasonable window
  const sentenceMatch = normalizedFull.match(/^(.{40,180}?[.!?])(?:\s|$)/);
  let summary: string;
  if (sentenceMatch) {
    summary = sentenceMatch[1].trim();
  } else {
    const slice = normalizedFull.slice(0, MAX_FALLBACK_SUMMARY_LEN);
    const lastSpace = slice.lastIndexOf(" ");
    summary = `${(lastSpace > 60 ? slice.slice(0, lastSpace) : slice).trim()}…`;
  }

  return {
    summary,
    longDescription: cleanFull,
    hasLongDescription: true,
  };
}
