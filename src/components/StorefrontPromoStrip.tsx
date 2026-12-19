import { useEffect, useState, useRef } from "react";
import { Link } from "react-router-dom";
import { Sparkles, Copy, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import {
  fetchActiveStorefrontAnnouncements,
  type ActiveStorefrontAnnouncement,
  type AnnouncementDisplayMode,
  type AnnouncementMarqueeDirection,
} from "@/lib/announcements";

export const StorefrontPromoStrip = () => {
  const [announcements, setAnnouncements] = useState<ActiveStorefrontAnnouncement[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [displayMode, setDisplayMode] = useState<AnnouncementDisplayMode>("rotate");
  const [rotationSeconds, setRotationSeconds] = useState(6);
  const [marqueeSpeedSeconds, setMarqueeSpeedSeconds] = useState(28);
  const [marqueeDirection, setMarqueeDirection] = useState<AnnouncementMarqueeDirection>("left");
  const [paused, setPaused] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [loading, setLoading] = useState(true);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
      setPrefersReducedMotion(mql.matches);
      const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
      mql.addEventListener?.("change", onChange);
      return () => mql.removeEventListener?.("change", onChange);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    fetchActiveStorefrontAnnouncements()
      .then((payload) => {
        if (mounted) {
          setAnnouncements(payload.announcements);
          setDisplayMode(payload.displayMode || "rotate");
          setRotationSeconds(payload.rotationSeconds || 6);
          setMarqueeSpeedSeconds(payload.marqueeSpeedSeconds || 28);
          setMarqueeDirection(payload.marqueeDirection || "left");
          setActiveIndex(0);
          setLoading(false);
        }
      })
      .catch((err) => {
        console.error("Error loading storefront announcement bar:", err);
        if (mounted) {
          setLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (displayMode !== "rotate") return;
    if (announcements.length <= 1 || paused || prefersReducedMotion) return;
    const interval = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % announcements.length);
    }, rotationSeconds * 1000);
    return () => window.clearInterval(interval);
  }, [displayMode, announcements.length, paused, prefersReducedMotion, rotationSeconds]);

  if (loading || announcements.length === 0) {
    return null;
  }

  const handleCopy = async (code: string, discountLabel?: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
      } else {
        throw new Error("Clipboard API unavailable");
      }
      setCopiedCode(code);
      toast({
        title: "Coupon code copied!",
        description: `Use code ${code} at checkout to receive ${discountLabel || "your discount"}.`,
      });
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedCode(null), 3000);
    } catch {
      toast({
        title: `Coupon code: ${code}`,
        description: "Select and copy this code at checkout.",
      });
    }
  };

  const renderAnnouncementItem = (
    item: ActiveStorefrontAnnouncement,
    isDecorativeClone = false
  ) => {
    const coupon = item.coupon;
    return (
      <div
        className={`inline-flex items-center gap-x-2.5 gap-y-1 text-center min-w-0 ${
          isDecorativeClone ? "shrink-0" : "flex-wrap justify-center"
        }`}
      >
        <div className="flex items-center gap-1.5 font-medium shrink-0">
          <Sparkles
            className="h-3.5 w-3.5 text-secondary motion-safe:animate-pulse shrink-0"
            aria-hidden="true"
          />
          <span>{item.announcement_copy}</span>
          {item.link_url &&
            (item.link_url.startsWith("/") ? (
              <Link
                to={item.link_url}
                tabIndex={isDecorativeClone ? -1 : undefined}
                className="underline font-semibold text-secondary hover:opacity-90 ml-1 shrink-0"
              >
                {item.link_label || "Learn more"}
              </Link>
            ) : (
              <a
                href={item.link_url}
                target="_blank"
                rel="noopener noreferrer"
                tabIndex={isDecorativeClone ? -1 : undefined}
                className="underline font-semibold text-secondary hover:opacity-90 ml-1 shrink-0"
              >
                {item.link_label || "Learn more"}
              </a>
            ))}
        </div>

        {coupon && (
          <div className="inline-flex items-center justify-center gap-1.5 font-normal shrink-0">
            {coupon.discount_label && (
              <span className="font-semibold text-secondary-foreground bg-secondary/90 px-2 py-0.5 rounded text-[11px] uppercase tracking-wider shrink-0">
                {coupon.discount_label}
              </span>
            )}

            {coupon.formatted_callout && !isDecorativeClone && (
              <span className="hidden sm:inline text-primary-foreground/90 text-xs">
                {coupon.formatted_callout}
              </span>
            )}

            {coupon.terms && !isDecorativeClone && (
              <span className="hidden md:inline text-[11px] text-primary-foreground/80 font-normal">
                ({coupon.terms})
              </span>
            )}

            <button
              type="button"
              tabIndex={isDecorativeClone ? -1 : undefined}
              onClick={() => handleCopy(coupon.code, coupon.discount_label)}
              className="inline-flex items-center gap-1 font-mono font-bold bg-background text-foreground px-2 py-0.5 rounded text-xs hover:bg-muted transition-colors shadow-xs focus:outline-none focus:ring-2 focus:ring-secondary focus:ring-offset-1 focus:ring-offset-primary"
              aria-label={isDecorativeClone ? undefined : `Copy coupon code ${coupon.code}`}
            >
              <span>{coupon.code}</span>
              {copiedCode === coupon.code ? (
                <Check className="h-3 w-3 text-green-600" aria-hidden="true" />
              ) : (
                <Copy className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
              )}
            </button>
          </div>
        )}
      </div>
    );
  };

  // Continuous Marquee Mode (only animates when user does not prefer reduced motion)
  if (displayMode === "marquee" && !prefersReducedMotion) {
    return (
      <div
        role="region"
        aria-label="Store Announcements"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocusCapture={() => setPaused(true)}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setPaused(false);
          }
        }}
        className="lk-marquee-viewport overflow-hidden bg-primary text-primary-foreground py-2 text-xs md:text-sm shadow-sm"
      >
        <div
          className="lk-marquee-track"
          data-direction={marqueeDirection}
          data-paused={paused ? "true" : "false"}
          style={{ animationDuration: `${marqueeSpeedSeconds}s` }}
        >
          {/* Primary accessible track (single instance in accessibility tree) */}
          <div className="flex items-center gap-10 pr-10 whitespace-nowrap shrink-0">
            {announcements.map((item) => (
              <div key={`primary-${item.id}`} className="inline-flex items-center shrink-0">
                {renderAnnouncementItem(item, false)}
              </div>
            ))}
          </div>

          {/* Seamless visual clone hidden from screen readers & keyboard tab order */}
          <div
            aria-hidden="true"
            className="flex items-center gap-10 pr-10 whitespace-nowrap shrink-0 select-none"
          >
            {announcements.map((item) => (
              <div key={`clone-${item.id}`} className="inline-flex items-center shrink-0">
                {renderAnnouncementItem(item, true)}
              </div>
            ))}
          </div>
        </div>
        <span className="sr-only" aria-live="polite">
          {copiedCode ? `Coupon code ${copiedCode} copied to clipboard.` : ""}
        </span>
      </div>
    );
  }

  // Standard Rotate / Single / Reduced-Motion Accessible Mode
  const currentIndex = activeIndex % announcements.length;
  const announcement = announcements[currentIndex];

  const handlePrev = () => {
    setActiveIndex((prev) => (prev - 1 + announcements.length) % announcements.length);
  };

  const handleNext = () => {
    setActiveIndex((prev) => (prev + 1) % announcements.length);
  };

  return (
    <div
      role="region"
      aria-label="Store Announcements"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setPaused(false);
        }
      }}
      className="bg-primary text-primary-foreground py-2 px-3 text-xs md:text-sm shadow-sm transition-colors duration-200"
    >
      <div className="container mx-auto flex items-center justify-between gap-2">
        {announcements.length > 1 ? (
          <button
            type="button"
            onClick={handlePrev}
            aria-label="Previous announcement"
            className="p-1.5 rounded hover:bg-primary-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary shrink-0"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : (
          <span className="w-0 shrink-0" aria-hidden="true" />
        )}

        <div className="flex flex-1 flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-center min-w-0">
          {renderAnnouncementItem(announcement, false)}
        </div>

        {announcements.length > 1 ? (
          <div className="flex items-center gap-1 shrink-0">
            <span className="hidden sm:inline text-[11px] text-primary-foreground/75 font-mono">
              {currentIndex + 1}/{announcements.length}
            </span>
            <button
              type="button"
              onClick={handleNext}
              aria-label="Next announcement"
              className="p-1.5 rounded hover:bg-primary-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <span className="w-0 shrink-0" aria-hidden="true" />
        )}
      </div>
      <span className="sr-only" aria-live="polite">
        {copiedCode ? `Coupon code ${copiedCode} copied to clipboard.` : ""}
      </span>
    </div>
  );
};

export default StorefrontPromoStrip;
