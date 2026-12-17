import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { ShieldCheck, X } from "lucide-react";
import { CONSENT_STORAGE_KEY, OPEN_COOKIE_PREFS_EVENT, initAnalytics } from "@/lib/analytics";

export function ConsentBanner() {
  const location = useLocation();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = localStorage.getItem(CONSENT_STORAGE_KEY);
    if (!saved && !location.pathname.startsWith("/admin")) {
      setVisible(true);
    }

    const handleOpen = () => setVisible(true);
    window.addEventListener(OPEN_COOKIE_PREFS_EVENT, handleOpen);
    return () => window.removeEventListener(OPEN_COOKIE_PREFS_EVENT, handleOpen);
  }, [location.pathname]);

  if (!visible || location.pathname.startsWith("/admin")) {
    return null;
  }

  const choose = (choice: "accepted" | "declined") => {
    localStorage.setItem(CONSENT_STORAGE_KEY, choice);
    setVisible(false);
    if (choice === "accepted") {
      initAnalytics();
    }
  };

  return (
    <aside
      aria-label="Privacy and analytics preferences"
      className="fixed bottom-4 left-4 right-4 sm:right-auto sm:max-w-md z-40 rounded-xl border border-border bg-card/95 backdrop-blur-md shadow-xl p-4 text-sm"
    >
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0 mt-0.5">
          <ShieldCheck className="h-4 w-4" />
        </div>
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-heading font-semibold text-foreground text-sm">
              Privacy &amp; Store Analytics
            </h3>
            <button
              type="button"
              onClick={() => choose("declined")}
              aria-label="Decline optional tracking and close"
              className="text-muted-foreground hover:text-foreground p-0.5"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            We use essential session storage for your cart and optional privacy-safe analytics to measure campaign &amp; checkout performance. Health quiz selections are never shared with ad platforms.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button size="sm" className="h-8 text-xs" onClick={() => choose("accepted")}>
              Accept Analytics
            </Button>
            <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => choose("declined")}>
              Essential Only
            </Button>
          </div>
        </div>
      </div>
    </aside>
  );
}

export default ConsentBanner;
