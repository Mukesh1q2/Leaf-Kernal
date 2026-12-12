export interface TestimonialItem {
  id: string;
  name: string;
  city: string | null;
  product: string | null;
  quote: string;
  rating: number;
  photo_url: string | null;
  sort_order: number;
  is_verified?: boolean | null;
}

/**
 * Intentionally empty: unverified static customer quotes are not shown on the storefront.
 * Only genuine admin-managed entries (or verified purchase reviews in ProductReviews) render.
 */
export const CURATED_FALLBACK_TESTIMONIALS: TestimonialItem[] = [];
