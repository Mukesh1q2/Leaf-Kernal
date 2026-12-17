/**
 * Privacy-First Essential Commerce Events
 *
 * Emits truthful first-party commerce events (`view_item`, `add_to_cart`, `remove_from_cart`,
 * `begin_checkout`, `add_shipping_info`, `add_payment_info`, `purchase`, `refund`).
 * - Respects Master Admin Feature Control (`commerce_events`) & user consent (`cookie_consent`)
 * - Deduplicates repeated event emissions using `eventId` (e.g. `lk_purchase_<orderId>`)
 * - Never exports health quiz answers, wellness concerns, or PII to ad platforms
 */

import { trackActivity, type ActivityType } from "./activity";
import { trackEvent } from "./analytics";
import { isFeatureEnabledSync } from "./featureFlags";

export interface CommerceEventPayload {
  eventName:
    | "view_item"
    | "add_to_cart"
    | "remove_from_cart"
    | "begin_checkout"
    | "add_shipping_info"
    | "add_payment_info"
    | "purchase"
    | "refund";
  eventId?: string;
  itemId?: string;
  itemName?: string;
  price?: number;
  quantity?: number;
  orderId?: string;
  totalValue?: number;
  currency?: string;
  itemCount?: number;
}

const emittedEventIds = new Set<string>();
const DEDUP_STORAGE_KEY = "lk_emitted_commerce_events";

function isAlreadyEmitted(eventId: string): boolean {
  if (emittedEventIds.has(eventId)) return true;
  if (typeof window === "undefined") return false;
  try {
    const raw = sessionStorage.getItem(DEDUP_STORAGE_KEY);
    if (!raw) return false;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) && arr.includes(eventId);
  } catch {
    return false;
  }
}

function markEmitted(eventId: string) {
  emittedEventIds.add(eventId);
  if (typeof window === "undefined") return;
  try {
    const raw = sessionStorage.getItem(DEDUP_STORAGE_KEY);
    const prev: string[] = raw ? JSON.parse(raw) : [];
    const next = [...prev.filter((x) => x !== eventId), eventId].slice(-50);
    sessionStorage.setItem(DEDUP_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

export function clearEmittedCommerceEventsForTest() {
  emittedEventIds.clear();
  if (typeof window !== "undefined") {
    try {
      sessionStorage.removeItem(DEDUP_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

export function emitCommerceEvent(event: CommerceEventPayload): boolean {
  try {
    // 0. Master-Admin Feature Flag Guard: suspend tracking if disabled
    if (!isFeatureEnabledSync("commerce_events")) {
      return false;
    }

    // 1. Consent check: respect declined consent
    if (typeof window !== "undefined") {
      const consent = localStorage.getItem("cookie_consent");
      if (consent === "declined") {
        return false;
      }
    }

    // 2. Stable deduplication key (mandatory for purchase/refund double-fire prevention)
    const dedupId =
      event.eventId ||
      (event.orderId ? `lk_${event.eventName}_${event.orderId}` : undefined);
    if (dedupId) {
      if (isAlreadyEmitted(dedupId)) {
        return false;
      }
      markEmitted(dedupId);
    }

    const currency = event.currency || "INR";

    // 3. Map standard commerce event to truthful local first-party activity tracking
    let mappedActivity: ActivityType;
    switch (event.eventName) {
      case "view_item":
        mappedActivity = "view";
        break;
      case "add_to_cart":
        mappedActivity = "add_to_cart";
        break;
      case "begin_checkout":
      case "add_shipping_info":
      case "add_payment_info":
        mappedActivity = "search";
        break;
      case "purchase":
        mappedActivity = "purchase";
        break;
      default:
        mappedActivity = "view";
    }

    trackActivity(mappedActivity, event.itemId || null, {
      eventName: event.eventName,
      eventId: dedupId,
      currency,
      price: event.price,
      quantity: event.quantity,
      orderId: event.orderId,
      totalValue: event.totalValue,
      itemCount: event.itemCount,
      timestamp: new Date().toISOString(),
    });

    // 4. Privacy-safe GA4 forwarding (no PII, no health/quiz data)
    trackEvent(event.eventName, {
      currency,
      value: event.totalValue ?? event.price ?? 0,
      transaction_id: event.orderId || dedupId,
      item_id: event.itemId,
      quantity: event.quantity,
    });

    return true;
  } catch (err) {
    console.debug("Failed to emit commerce event", err);
    return false;
  }
}
