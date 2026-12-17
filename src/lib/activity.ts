import { supabase } from "@/integrations/supabase/client";
import { getFirstPartyAttribution } from "./analytics";

const SESSION_KEY = "lk_session_id";
function getSessionId(): string {
  let sid = localStorage.getItem(SESSION_KEY);
  if (!sid) {
    sid = crypto.randomUUID();
    localStorage.setItem(SESSION_KEY, sid);
  }
  return sid;
}

export type ActivityType = "view" | "add_to_cart" | "purchase" | "search" | "wishlist" | "quiz_complete" | "reorder" | "subscribe";

export async function trackActivity(
  activity_type: ActivityType,
  product_id?: string | null,
  metadata: Record<string, any> = {}
) {
  try {
    // Respect declined tracking consent for non-quiz first-party events
    if (typeof window !== "undefined" && localStorage.getItem("cookie_consent") === "declined" && activity_type !== "quiz_complete") {
      return;
    }

    const attribution = activity_type === "quiz_complete" ? {} : getFirstPartyAttribution();
    const { data: { user } } = await supabase.auth.getUser();
    await supabase.from("user_activity").insert({
      user_id: user?.id ?? null,
      session_id: getSessionId(),
      product_id: product_id ?? null,
      activity_type,
      metadata: {
        ...attribution,
        ...metadata,
      },
    });
  } catch (e) {
    // non-blocking
    console.debug("trackActivity failed", e);
  }
}
