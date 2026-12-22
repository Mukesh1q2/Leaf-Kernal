import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useStoreSettings } from "@/hooks/useStoreSettings";
import { isValidNavigationUrl } from "@/lib/navigation";
import {
  filterLiveHeroBanners,
  getHeroOverlayGradient,
  normalizeBannerDisplayMode,
  normalizeBannerImageFit,
  normalizeOverlayStrength,
  resolveBannerImageForDevice,
  shouldAutoplayHeroCarousel,
  type BannerDevice,
} from "@/lib/bannerStatus";
import { resolveHeroQuizCta } from "@/lib/heroCta";
import heroImg from "@/assets/hero-superfoods.jpg";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface HeroBanner {
  id: string;
  title: string;
  subtitle: string | null;
  image_url: string | null;
  tablet_image_url?: string | null;
  mobile_image_url?: string | null;
  desktop_focal_x?: number | null;
  desktop_focal_y?: number | null;
  tablet_focal_x?: number | null;
  tablet_focal_y?: number | null;
  mobile_focal_x?: number | null;
  mobile_focal_y?: number | null;
  display_mode?: string | null;
  image_fit?: string | null;
  show_overlay_text?: boolean | null;
  overlay_strength?: string | null;
  cta_text: string | null;
  cta_link: string | null;
  bg_color: string | null;
  sort_order?: number | null;
  starts_at: string | null;
  ends_at: string | null;
  created_at?: string | null;
}

function getViewportDevice(): BannerDevice {
  if (typeof window === "undefined") return "desktop";
  if (window.innerWidth < 640) return "mobile";
  if (window.innerWidth < 1024) return "tablet";
  return "desktop";
}

const HERO_BANNERS_CACHE_KEY = "lk_hero_banners_cache_v1";

function readCachedHeroBanners(): HeroBanner[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.sessionStorage.getItem(HERO_BANNERS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? filterLiveHeroBanners(parsed as HeroBanner[]) : [];
  } catch {
    return [];
  }
}

const HeroSection = () => {
  const { settings } = useStoreSettings();
  const secondaryQuizCta = resolveHeroQuizCta(settings);
  const [heroBanners, setHeroBanners] = useState<HeroBanner[]>(readCachedHeroBanners);
  const [loadingBanners, setLoadingBanners] = useState(true);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [viewportDevice, setViewportDevice] = useState<BannerDevice>(getViewportDevice);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPrefersReducedMotion(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setViewportDevice(getViewportDevice());
    onResize();
    window.addEventListener("resize", onResize, { passive: true });
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        // Fetch ALL active hero banners (no max count cap)
        const { data, error } = await supabase
          .from("banners")
          .select("*")
          .eq("position", "hero")
          .eq("is_active", true)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: false });

        if (error || !data) {
          if (error) console.warn("Could not load hero banners:", error.message);
          return;
        }

        const valid = filterLiveHeroBanners(data as HeroBanner[]);

        if (mounted) {
          setHeroBanners(valid);
          setCurrentIndex(0);
          try {
            window.sessionStorage.setItem(HERO_BANNERS_CACHE_KEY, JSON.stringify(valid));
          } catch {
            // Ignore storage quota errors
          }
        }
      } catch (err) {
        console.warn("Could not load hero banners:", err);
      } finally {
        if (mounted) setLoadingBanners(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const canAutoplay = shouldAutoplayHeroCarousel({
    bannerCount: heroBanners.length,
    autoplayEnabled: settings.hero_carousel_autoplay_enabled,
    paused,
    prefersReducedMotion,
  });

  useEffect(() => {
    if (!canAutoplay) return;
    const intervalMs = Math.max(3, Math.min(30, settings.hero_carousel_interval_seconds || 6)) * 1000;
    const interval = window.setInterval(() => {
      setCurrentIndex((prev) => (prev + 1) % heroBanners.length);
    }, intervalMs);
    return () => window.clearInterval(interval);
  }, [canAutoplay, heroBanners.length, settings.hero_carousel_interval_seconds]);

  if (heroBanners.length > 0) {
    const safeIndex = currentIndex % heroBanners.length;
    const banner = heroBanners[safeIndex];
    const resolvedMedia = resolveBannerImageForDevice(banner, viewportDevice);
    const bgImage = resolvedMedia.url || heroImg;
    const rawTarget = banner.cta_link || "/shop";
    const ctaTarget = isValidNavigationUrl(rawTarget) ? rawTarget : "/shop";
    const isExternalCta = /^https?:\/\//i.test(ctaTarget);
    const hasCarousel = heroBanners.length > 1;
    const tint = banner.bg_color || "#1A4D2E";
    const displayMode = normalizeBannerDisplayMode(banner.display_mode);
    const isArtworkMode = displayMode === "artwork";
    const imageFit = isArtworkMode ? "contain" : normalizeBannerImageFit(banner.image_fit);
    const showOverlayText = isArtworkMode ? false : banner.show_overlay_text !== false;
    const overlayStrength = isArtworkMode ? "none" : normalizeOverlayStrength(banner.overlay_strength);
    const overlayBg = getHeroOverlayGradient(viewportDevice, tint, overlayStrength);

    // Full Artwork Poster mode: preserves the entire pre-designed graphic with ZERO cropping or duplicate overlay text
    if (isArtworkMode) {
      const artworkImg = (
        <img
          src={bgImage}
          alt={banner.title}
          className="w-full h-auto max-h-[85vh] object-contain mx-auto block"
        />
      );

      return (
        <section
          aria-roledescription={hasCarousel ? "carousel" : undefined}
          aria-label={hasCarousel ? "Featured promotions" : banner.title}
          className="relative overflow-hidden bg-primary w-full"
          style={{ backgroundColor: tint }}
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocusCapture={() => setPaused(true)}
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setPaused(false);
            }
          }}
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={`${banner.id}-${viewportDevice}`}
              initial={prefersReducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={prefersReducedMotion ? undefined : { opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.45 }}
              className="w-full"
            >
              {isExternalCta ? (
                <a
                  href={ctaTarget}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={banner.title}
                  className="block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary focus-visible:ring-inset"
                >
                  {artworkImg}
                </a>
              ) : (
                <Link
                  to={ctaTarget}
                  aria-label={banner.title}
                  className="block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary focus-visible:ring-inset"
                >
                  {artworkImg}
                </Link>
              )}
            </motion.div>
          </AnimatePresence>

          {hasCarousel && (
            <div
              role="group"
              aria-label="Slide controls"
              className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-black/45 backdrop-blur-sm px-3 py-1.5 rounded-full max-w-[92vw]"
            >
              <button
                type="button"
                onClick={() => setCurrentIndex((prev) => (prev - 1 + heroBanners.length) % heroBanners.length)}
                className="text-white hover:text-secondary p-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
                aria-label="Previous banner"
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <div className="flex items-center gap-1.5 overflow-x-auto max-w-[55vw]">
                {heroBanners.map((b, idx) => (
                  <button
                    type="button"
                    key={b.id}
                    onClick={() => setCurrentIndex(idx)}
                    aria-current={idx === safeIndex ? "true" : undefined}
                    aria-label={`Go to slide ${idx + 1} of ${heroBanners.length}: ${b.title}`}
                    className={`h-2 rounded-full transition-all shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary ${
                      idx === safeIndex ? "w-6 bg-secondary" : "w-2 bg-white/55 hover:bg-white/80"
                    }`}
                  />
                ))}
              </div>
              <span className="text-[11px] font-mono text-white/85 px-1 hidden sm:inline" aria-live="polite">
                {safeIndex + 1}/{heroBanners.length}
              </span>
              <button
                type="button"
                onClick={() => setCurrentIndex((prev) => (prev + 1) % heroBanners.length)}
                className="text-white hover:text-secondary p-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
                aria-label="Next banner"
              >
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          )}
        </section>
      );
    }

    return (
      <section
        aria-roledescription={hasCarousel ? "carousel" : undefined}
        aria-label={hasCarousel ? "Featured promotions" : banner.title}
        className="relative overflow-hidden min-h-[440px] sm:min-h-[480px] lg:min-h-[520px] max-h-[85vh] flex items-end sm:items-center bg-primary"
        style={{ backgroundColor: tint }}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocusCapture={() => setPaused(true)}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setPaused(false);
          }
        }}
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={`${banner.id}-${viewportDevice}`}
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={prefersReducedMotion ? undefined : { opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.6 }}
            className="absolute inset-0"
          >
            <img
              src={bgImage}
              alt={banner.title}
              style={{ objectPosition: resolvedMedia.objectPosition }}
              className={`w-full h-full ${imageFit === "contain" ? "object-contain" : "object-cover"}`}
            />
            {overlayBg !== "none" && (
              <div className="absolute inset-0" style={{ background: overlayBg }} />
            )}
          </motion.div>
        </AnimatePresence>

        {showOverlayText && (
          <div
            className={`container relative z-10 py-12 sm:py-16 md:py-20 lg:py-24 ${
              hasCarousel ? "pb-20 sm:pb-24" : ""
            }`}
          >
          <motion.div
            key={`content-${banner.id}`}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.7, ease: "easeOut" }}
            className="max-w-xl text-white"
          >
            <span className="inline-block bg-white/20 text-white text-xs sm:text-sm font-medium px-3.5 py-1.5 rounded-full mb-4 sm:mb-6 backdrop-blur-sm border border-white/30">
              🌿 Featured Wellness Promotion
            </span>
            <h1 className="text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-heading font-bold leading-tight mb-4 sm:mb-6 drop-shadow-sm">
              {banner.title}
            </h1>
            {banner.subtitle && (
              <p className="text-base sm:text-lg md:text-xl text-white/90 leading-relaxed mb-6 sm:mb-8 max-w-md drop-shadow-sm">
                {banner.subtitle}
              </p>
            )}
            <div className="flex flex-wrap gap-3 sm:gap-4">
              {isExternalCta ? (
                <a
                  href={ctaTarget}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center px-6 sm:px-8 py-3 sm:py-3.5 bg-secondary text-secondary-foreground font-semibold rounded-lg hover:bg-leaf transition-colors shadow-lg text-sm sm:text-base"
                >
                  {banner.cta_text || "Shop Now"}
                </a>
              ) : (
                <Link
                  to={ctaTarget}
                  className="inline-flex items-center px-6 sm:px-8 py-3 sm:py-3.5 bg-secondary text-secondary-foreground font-semibold rounded-lg hover:bg-leaf transition-colors shadow-lg text-sm sm:text-base"
                >
                  {banner.cta_text || "Shop Now"}
                </Link>
              )}
              {secondaryQuizCta &&
                (secondaryQuizCta.isExternal ? (
                  <a
                    href={secondaryQuizCta.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-6 sm:px-8 py-3 sm:py-3.5 bg-gold text-primary font-semibold rounded-lg hover:bg-gold-light transition-colors shadow-lg text-sm sm:text-base"
                  >
                    {secondaryQuizCta.label}
                  </a>
                ) : (
                  <Link
                    to={secondaryQuizCta.href}
                    className="inline-flex items-center gap-2 px-6 sm:px-8 py-3 sm:py-3.5 bg-gold text-primary font-semibold rounded-lg hover:bg-gold-light transition-colors shadow-lg text-sm sm:text-base"
                  >
                    {secondaryQuizCta.label}
                  </Link>
                ))}
            </div>
          </motion.div>
        </div>
        )}

        {hasCarousel && (
          <div
            role="group"
            aria-label="Slide controls"
            className="absolute bottom-5 sm:bottom-6 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-black/40 backdrop-blur-sm px-3 py-1.5 rounded-full max-w-[92vw]"
          >
            <button
              type="button"
              onClick={() => setCurrentIndex((prev) => (prev - 1 + heroBanners.length) % heroBanners.length)}
              className="text-white hover:text-secondary p-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
              aria-label="Previous banner"
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <div className="flex items-center gap-1.5 overflow-x-auto max-w-[55vw]">
              {heroBanners.map((b, idx) => (
                <button
                  type="button"
                  key={b.id}
                  onClick={() => setCurrentIndex(idx)}
                  aria-current={idx === safeIndex ? "true" : undefined}
                  aria-label={`Go to slide ${idx + 1} of ${heroBanners.length}: ${b.title}`}
                  className={`h-2 rounded-full transition-all shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary ${
                    idx === safeIndex ? "w-6 bg-secondary" : "w-2 bg-white/55 hover:bg-white/80"
                  }`}
                />
              ))}
            </div>
            <span className="text-[11px] font-mono text-white/85 px-1 hidden sm:inline" aria-live="polite">
              {safeIndex + 1}/{heroBanners.length}
            </span>
            <button
              type="button"
              onClick={() => setCurrentIndex((prev) => (prev + 1) % heroBanners.length)}
              className="text-white hover:text-secondary p-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
              aria-label="Next banner"
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
        )}
      </section>
    );
  }

  if (loadingBanners && heroBanners.length === 0) {
    return (
      <section
        aria-busy="true"
        aria-label="Loading featured banner"
        className="relative w-full min-h-[320px] sm:min-h-[420px] lg:min-h-[500px] bg-primary/95 overflow-hidden"
      >
        <div className="absolute inset-0 bg-gradient-to-r from-primary via-primary/80 to-primary/60 animate-pulse" />
      </section>
    );
  }

  return (
    <section className="relative overflow-hidden min-h-[440px] sm:min-h-[480px] lg:min-h-[520px] max-h-[85vh] flex items-end sm:items-center">
      <div className="absolute inset-0">
        <img src={heroImg} alt="Ayurvedic superfoods flat lay" className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t sm:bg-gradient-to-r from-primary/90 via-primary/65 to-transparent" />
      </div>

      <div className="container relative z-10 py-12 sm:py-16 md:py-20 lg:py-24">
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.7, ease: "easeOut" }}
          className="max-w-xl"
        >
          <span className="inline-block bg-secondary/20 text-leaf-light text-xs sm:text-sm font-medium px-3.5 py-1.5 rounded-full mb-4 sm:mb-6 backdrop-blur-sm border border-leaf-light/20">
            🌿 Ayurveda meets modern wellness
          </span>
          <h1 className="text-3xl sm:text-4xl md:text-5xl lg:text-6xl font-heading font-bold text-primary-foreground leading-tight mb-4 sm:mb-6">
            {settings.hero_headline}
          </h1>
          <p className="text-base sm:text-lg md:text-xl text-primary-foreground/80 leading-relaxed mb-6 sm:mb-8 max-w-md">
            {settings.hero_subtitle}
          </p>
          <div className="flex flex-wrap gap-3 sm:gap-4">
            <Link
              to={settings.hero_cta_link || "/shop"}
              className="inline-flex items-center px-6 sm:px-8 py-3 sm:py-3.5 bg-secondary text-secondary-foreground font-semibold rounded-lg hover:bg-leaf transition-colors shadow-lg text-sm sm:text-base"
            >
              {settings.hero_cta_text || "Shop Superfoods"}
            </Link>
            <Link
              to="/bundles"
              className="inline-flex items-center px-6 sm:px-8 py-3 sm:py-3.5 bg-primary-foreground/10 text-primary-foreground font-semibold rounded-lg hover:bg-primary-foreground/20 transition-colors backdrop-blur-sm border border-primary-foreground/20 text-sm sm:text-base"
            >
              Combos &amp; Bundles
            </Link>
            {secondaryQuizCta &&
              (secondaryQuizCta.isExternal ? (
                <a
                  href={secondaryQuizCta.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-6 sm:px-8 py-3 sm:py-3.5 bg-gold text-primary font-semibold rounded-lg hover:bg-gold-light transition-colors shadow-lg text-sm sm:text-base"
                >
                  {secondaryQuizCta.label}
                </a>
              ) : (
                <Link
                  to={secondaryQuizCta.href}
                  className="inline-flex items-center gap-2 px-6 sm:px-8 py-3 sm:py-3.5 bg-gold text-primary font-semibold rounded-lg hover:bg-gold-light transition-colors shadow-lg text-sm sm:text-base"
                >
                  {secondaryQuizCta.label}
                </Link>
              ))}
          </div>
        </motion.div>
      </div>
    </section>
  );
};

export default HeroSection;
