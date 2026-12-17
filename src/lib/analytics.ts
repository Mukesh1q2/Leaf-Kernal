import { isFeatureEnabledSync } from "./featureFlags";

// Google Analytics 4 helper. Activates only when VITE_GA_MEASUREMENT_ID is set,
// commerce_events + marketing_google_ads are enabled, and user consent is accepted.
const GA_ID = import.meta.env.VITE_GA_MEASUREMENT_ID as string | undefined;

declare global {
  interface Window {
    dataLayer: any[];
    gtag: (...args: any[]) => void;
  }
}

export interface AttributionSnapshot {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  landing_path?: string;
  device_type: "mobile" | "tablet" | "desktop";
}

const ATTRIBUTION_STORAGE_KEY = "lk_utm_attribution";
const HEALTH_OR_PII_PATTERN = /(quiz|concern|symptom|health|wellness_goal|email|phone|address|name)/i;

let initialized = false;

export function hasAnalyticsConsent(): boolean {
  if (typeof window === "undefined") return false;
  return localStorage.getItem("cookie_consent") === "accepted";
}

export function detectDeviceType(): "mobile" | "tablet" | "desktop" {
  if (typeof window === "undefined") return "desktop";
  const w = window.innerWidth;
  if (w < 640) return "mobile";
  if (w < 1024) return "tablet";
  return "desktop";
}

export function captureFirstPartyAttribution(pathname?: string, search?: string): AttributionSnapshot {
  const device_type = detectDeviceType();
  if (typeof window === "undefined") {
    return { device_type };
  }

  let existing: Partial<AttributionSnapshot> = {};
  try {
    const raw = sessionStorage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (raw) existing = JSON.parse(raw);
  } catch {
    existing = {};
  }

  const currentPath = pathname ?? window.location.pathname;
  const params = new URLSearchParams(search ?? window.location.search);

  const safeToken = (key: string) => {
    const v = params.get(key)?.trim();
    if (!v || HEALTH_OR_PII_PATTERN.test(v)) return undefined;
    return v.slice(0, 64);
  };

  const next: AttributionSnapshot = {
    utm_source: safeToken("utm_source") || existing.utm_source,
    utm_medium: safeToken("utm_medium") || existing.utm_medium,
    utm_campaign: safeToken("utm_campaign") || existing.utm_campaign,
    utm_content: safeToken("utm_content") || existing.utm_content,
    landing_path: existing.landing_path || (currentPath.startsWith("/admin") ? undefined : currentPath),
    device_type,
  };

  try {
    sessionStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota failures
  }
  return next;
}

export function getFirstPartyAttribution(): AttributionSnapshot {
  const device_type = detectDeviceType();
  if (typeof window === "undefined") return { device_type };
  try {
    const raw = sessionStorage.getItem(ATTRIBUTION_STORAGE_KEY);
    if (raw) {
      return { device_type, ...JSON.parse(raw) };
    }
  } catch {
    // ignore
  }
  return { device_type, landing_path: window.location.pathname };
}

function sanitizeGaParams(params: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(params || {})) {
    if (HEALTH_OR_PII_PATTERN.test(k)) continue;
    if (typeof v === "string" && HEALTH_OR_PII_PATTERN.test(v) && k !== "page_title") continue;
    out[k] = v;
  }
  return out;
}

export function initAnalytics() {
  if (initialized || !GA_ID || typeof window === "undefined") return;
  if (!hasAnalyticsConsent()) return;
  if (!isFeatureEnabledSync("commerce_events") || !isFeatureEnabledSync("marketing_google_ads")) return;

  initialized = true;
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`;
  document.head.appendChild(s);
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer.push(arguments);
  };
  window.gtag("js", new Date());
  window.gtag("config", GA_ID, {
    send_page_view: false,
    anonymize_ip: true,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
}

export function trackPageView(path: string, title?: string) {
  if (typeof window === "undefined") return;
  captureFirstPartyAttribution(path.split("?")[0], path.includes("?") ? `?${path.split("?")[1]}` : "");

  if (!hasAnalyticsConsent() || !isFeatureEnabledSync("commerce_events") || !isFeatureEnabledSync("marketing_google_ads")) {
    return;
  }
  if (!initialized) initAnalytics();
  if (!GA_ID || !window.gtag) return;

  // Never forward query strings from sensitive routes like /quiz or /reset-password
  const cleanPath = path.startsWith("/quiz") ? "/quiz" : path.split("?")[0];
  window.gtag("event", "page_view", { page_path: cleanPath, page_title: title });
}

export function trackEvent(name: string, params: Record<string, any> = {}) {
  if (typeof window === "undefined") return;
  if (HEALTH_OR_PII_PATTERN.test(name)) return;
  if (!hasAnalyticsConsent() || !isFeatureEnabledSync("commerce_events") || !isFeatureEnabledSync("marketing_google_ads")) {
    return;
  }
  if (!initialized) initAnalytics();
  if (!GA_ID || !window.gtag) return;

  window.gtag("event", name, sanitizeGaParams(params));
}

export const ga = { initAnalytics, trackPageView, trackEvent };

export const CONSENT_STORAGE_KEY = "cookie_consent";
export const OPEN_COOKIE_PREFS_EVENT = "lk_open_cookie_preferences";

export function openCookiePreferences() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_COOKIE_PREFS_EVENT));
  }
}
