import { useEffect } from "react";
import { useStoreSettings } from "@/hooks/useStoreSettings";

interface SEOHeadProps {
  title?: string;
  description?: string;
  image?: string;
  url?: string;
  canonicalUrl?: string;
  type?: string;
  jsonLd?: object | null;
}

const DEFAULT_TITLE = "UVEDIQ | Plant-Powered Ayurvedic Superfoods by Leaf & Kernel";
const DEFAULT_DESC =
  "Discover premium plant-powered nutrition, Ayurvedic supplements, superfood powders, and wellness blends crafted for holistic health.";
const DEFAULT_IMAGE = "https://www.leafandkernel.com/logo.png";
const SITE_ORIGIN = "https://www.leafandkernel.com";

export const SEOHead = ({
  title,
  description,
  image = DEFAULT_IMAGE,
  url,
  canonicalUrl,
  type = "website",
  jsonLd,
}: SEOHeadProps) => {
  const { settings } = useStoreSettings();

  const resolvedTitleTemplate = settings.seo_title_template || "{page} | UVEDIQ · Leaf & Kernel";
  const fullTitle = title
    ? resolvedTitleTemplate.includes("{page}")
      ? resolvedTitleTemplate.replace("{page}", title)
      : `${title} | ${settings.store_name || "Leaf & Kernel"}`
    : settings.store_tagline
    ? `${settings.store_name || "UVEDIQ"} | ${settings.store_tagline}`
    : DEFAULT_TITLE;

  const effectiveDescription = description || settings.seo_default_description || DEFAULT_DESC;
  const currentPath = typeof window !== "undefined" ? window.location.pathname : "/";
  const effectiveCanonical = canonicalUrl || `${SITE_ORIGIN}${currentPath}`;
  const effectiveUrl = url || effectiveCanonical;

  useEffect(() => {
    document.title = fullTitle;

    const setMeta = (name: string, content: string, isProperty = false) => {
      const selector = isProperty ? `meta[property="${name}"]` : `meta[name="${name}"]`;
      let element = document.head.querySelector(selector) as HTMLMetaElement | null;
      if (!element) {
        element = document.createElement("meta");
        if (isProperty) element.setAttribute("property", name);
        else element.setAttribute("name", name);
        document.head.appendChild(element);
      }
      element.setAttribute("content", content);
    };

    setMeta("description", effectiveDescription);
    setMeta("og:title", fullTitle, true);
    setMeta("og:description", effectiveDescription, true);
    setMeta("og:image", image, true);
    setMeta("og:url", effectiveUrl, true);
    setMeta("og:type", type, true);
    setMeta("twitter:card", "summary_large_image");
    setMeta("twitter:title", fullTitle);
    setMeta("twitter:description", effectiveDescription);
    setMeta("twitter:image", image);

    let canonicalLink = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (!canonicalLink) {
      canonicalLink = document.createElement("link");
      canonicalLink.setAttribute("rel", "canonical");
      document.head.appendChild(canonicalLink);
    }
    canonicalLink.setAttribute("href", effectiveCanonical);

    const scriptId = "json-ld-seo-schema";
    let scriptTag = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (jsonLd) {
      if (!scriptTag) {
        scriptTag = document.createElement("script");
        scriptTag.id = scriptId;
        scriptTag.type = "application/ld+json";
        document.head.appendChild(scriptTag);
      }
      scriptTag.textContent = JSON.stringify(jsonLd);
    } else if (scriptTag) {
      scriptTag.remove();
    }

    return () => {
      const existing = document.getElementById(scriptId);
      if (existing) existing.remove();
    };
  }, [fullTitle, effectiveDescription, image, effectiveUrl, effectiveCanonical, type, jsonLd]);

  return null;
};
