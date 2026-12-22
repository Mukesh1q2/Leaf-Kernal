import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import {
  Plus,
  Pencil,
  Trash2,
  Loader2,
  History,
  AlertTriangle,
  Monitor,
  Tablet,
  Smartphone,
  ChevronLeft,
  ChevronRight,
  ArrowUp,
  ArrowDown,
  Save,
} from "lucide-react";
import ImageUpload from "@/components/admin/ImageUpload";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { saveRevision } from "@/lib/revisions";
import { RevisionHistoryDialog } from "@/components/admin/RevisionHistoryDialog";
import { toDateTimeLocalInput, fromDateTimeLocalInput } from "@/lib/dateTimeLocal";
import { isValidNavigationUrl } from "@/lib/navigation";
import { logAdminActivity } from "@/lib/adminActivityLog";
import { clearStoreSettingsCache, useStoreSettings } from "@/hooks/useStoreSettings";
import { resolveHeroQuizCta } from "@/lib/heroCta";
import heroFallbackImg from "@/assets/hero-superfoods.jpg";
import {
  BANNER_DEVICE_GUIDANCE,
  HERO_CAROUSEL_DEFAULT_INTERVAL_SECONDS,
  HERO_CAROUSEL_MAX_INTERVAL_SECONDS,
  HERO_CAROUSEL_MIN_INTERVAL_SECONDS,
  clampFocalPoint,
  clearHeroBannersCache,
  filterLiveHeroBanners,
  getBannerEffectiveStatus,
  getBannerStatusDetails,
  getHeroOverlayGradient,
  normalizeBannerDisplayMode,
  normalizeBannerImageFit,
  normalizeOverlayStrength,
  resolveBannerImageForDevice,
  validateHeroCarouselInterval,
  type BannerDevice,
  type BannerDisplayMode,
  type BannerEffectiveStatus,
  type BannerImageFit,
  type BannerOverlayStrength,
} from "@/lib/bannerStatus";

const emptyForm = {
  title: "",
  subtitle: "",
  image_url: "",
  tablet_image_url: "",
  mobile_image_url: "",
  desktop_focal_x: 50,
  desktop_focal_y: 50,
  tablet_focal_x: 50,
  tablet_focal_y: 50,
  mobile_focal_x: 50,
  mobile_focal_y: 50,
  display_mode: "photo_overlay" as BannerDisplayMode,
  image_fit: "cover" as BannerImageFit,
  show_overlay_text: true,
  overlay_strength: "medium" as BannerOverlayStrength,
  cta_text: "Shop Now",
  cta_link: "/shop",
  bg_color: "#1A4D2E",
  position: "hero",
  sort_order: "0",
  is_active: true,
  starts_at: "",
  ends_at: "",
};

const SLOT_GUIDANCE: Record<string, { label: string; dimensions: string; aspect: string }> = {
  hero: {
    label: "Hero Carousel (Homepage)",
    dimensions: "Desktop 1920×800 · Tablet 1280×720 · Mobile 750×900",
    aspect: "Separate responsive image & focal point per device tier",
  },
  promo: {
    label: "Promo Banner (Shop & Catalog)",
    dimensions: "1200 × 360 px",
    aspect: "Wide horizontal banner (10:3)",
  },
};

const STOREFRONT_ROUTES = [
  { label: "All Products (/shop)", value: "/shop" },
  { label: "Combos & Bundles (/bundles)", value: "/bundles" },
  { label: "Wellness Quiz (/quiz)", value: "/quiz" },
  { label: "Journal / Blog (/blog)", value: "/blog" },
  { label: "Track Order (/track)", value: "/track" },
  { label: "About Us (/about)", value: "/about" },
];

const PREVIEW_FRAME_CLASSES: Record<BannerDevice, string> = {
  desktop: "w-full aspect-[12/5] min-h-[240px]",
  tablet: "w-full max-w-[640px] mx-auto aspect-[16/9] min-h-[260px]",
  mobile: "w-full max-w-[320px] mx-auto aspect-[5/6] min-h-[340px]",
};

interface HeroPreviewCanvasProps {
  device: BannerDevice;
  title: string;
  subtitle?: string | null;
  ctaText?: string | null;
  bgColor?: string | null;
  mediaUrl: string;
  objectPosition: string;
  displayMode?: BannerDisplayMode;
  imageFit?: BannerImageFit;
  showOverlayText?: boolean;
  overlayStrength?: BannerOverlayStrength;
  quizCtaLabel?: string | null;
  isFallbackHero?: boolean;
  sourceLabel?: string;
}

const HeroPreviewCanvas = ({
  device,
  title,
  subtitle,
  ctaText,
  bgColor,
  mediaUrl,
  objectPosition,
  displayMode = "photo_overlay",
  imageFit = "cover",
  showOverlayText = true,
  overlayStrength = "medium",
  quizCtaLabel,
  isFallbackHero,
  sourceLabel,
}: HeroPreviewCanvasProps) => {
  const tint = bgColor || "#1A4D2E";
  const isMobile = device === "mobile";
  const isArtwork = displayMode === "artwork";
  const overlayBg = isArtwork ? "none" : getHeroOverlayGradient(device, tint, overlayStrength);

  if (isArtwork) {
    return (
      <div
        className={`relative overflow-hidden rounded-xl border border-border bg-primary ${
          device === "mobile"
            ? "max-w-[320px] mx-auto"
            : device === "tablet"
              ? "max-w-[640px] mx-auto"
              : "w-full"
        }`}
        style={{ backgroundColor: tint }}
      >
        <img
          src={mediaUrl}
          alt={title || "Artwork banner preview"}
          className="w-full h-auto max-h-[380px] object-contain mx-auto block"
        />
        {sourceLabel && (
          <span className="absolute top-2 right-2 z-20 text-[10px] bg-black/65 text-white px-2 py-0.5 rounded font-mono">
            {sourceLabel}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden rounded-xl border border-border bg-primary ${PREVIEW_FRAME_CLASSES[device]} flex ${
        isMobile ? "items-end" : "items-center"
      }`}
      style={{ backgroundColor: tint }}
    >
      <img
        src={mediaUrl}
        alt={title || "Hero preview"}
        style={{ objectPosition }}
        className={`absolute inset-0 w-full h-full ${imageFit === "contain" ? "object-contain" : "object-cover"}`}
      />
      {overlayBg !== "none" && (
        <div className="absolute inset-0" style={{ background: overlayBg }} />
      )}
      {showOverlayText && (
        <div className="relative z-10 p-5 sm:p-7 max-w-md text-white">
          <span className="inline-block bg-white/20 text-white text-[10px] font-medium px-2.5 py-1 rounded-full mb-2.5 backdrop-blur-sm border border-white/25">
            {isFallbackHero ? "🌿 Store Settings Fallback" : "🌿 Featured Wellness Promotion"}
          </span>
          <h3 className={`font-heading font-bold leading-tight mb-2 ${isMobile ? "text-xl" : "text-2xl sm:text-3xl"}`}>
            {title || "Banner Headline"}
          </h3>
          {subtitle && (
            <p className={`text-white/90 leading-snug mb-4 ${isMobile ? "text-xs line-clamp-3" : "text-sm line-clamp-2"}`}>
              {subtitle}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <span className="inline-flex items-center px-3.5 py-1.5 bg-secondary text-secondary-foreground font-semibold rounded-md text-xs shadow">
              {ctaText || "Shop Now"}
            </span>
            {quizCtaLabel && (
              <span className="inline-flex items-center px-3.5 py-1.5 bg-gold text-primary font-semibold rounded-md text-xs shadow">
                {quizCtaLabel}
              </span>
            )}
          </div>
        </div>
      )}
      {sourceLabel && (
        <span className="absolute top-2 right-2 z-20 text-[10px] bg-black/65 text-white px-2 py-0.5 rounded font-mono">
          {sourceLabel}
        </span>
      )}
    </div>
  );
};

const AdminBanners = () => {
  const { settings } = useStoreSettings();
  const secondaryQuizCta = resolveHeroQuizCta(settings);
  const [banners, setBanners] = useState<any[]>([]);
  const [products, setProducts] = useState<Array<{ id: string; name: string; slug: string; is_active: boolean | null }>>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [ctaType, setCtaType] = useState<"page" | "product" | "external">("page");
  const [editorDevice, setEditorDevice] = useState<BannerDevice>("desktop");
  const [livePreviewDevice, setLivePreviewDevice] = useState<BannerDevice>("desktop");
  const [liveSlideIdx, setLiveSlideIdx] = useState(0);
  const [autoplayEnabled, setAutoplayEnabled] = useState(true);
  const [intervalSeconds, setIntervalSeconds] = useState(HERO_CAROUSEL_DEFAULT_INTERVAL_SECONDS);
  const [savingCarousel, setSavingCarousel] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState<{ open: boolean; bannerId: string | null; bannerTitle: string }>({
    open: false,
    bannerId: null,
    bannerTitle: "",
  });
  const { toast } = useToast();

  const loadBannersAndProducts = async () => {
    const [{ data, error }, { data: prodData }, { data: carouselRows }] = await Promise.all([
      supabase
        .from("banners")
        .select("*")
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: false }),
      supabase.from("products").select("id, name, slug, is_active").order("name"),
      supabase
        .from("site_settings")
        .select("key, value")
        .in("key", ["hero_carousel_autoplay_enabled", "hero_carousel_interval_seconds"]),
    ]);
    if (error) {
      toast({ title: "Failed to load banners", description: error.message, variant: "destructive" });
    } else {
      setBanners(data || []);
    }
    setProducts(prodData || []);

    const map = Object.fromEntries((carouselRows || []).map((r: any) => [r.key, r.value]));
    if (map.hero_carousel_autoplay_enabled !== undefined) {
      setAutoplayEnabled(map.hero_carousel_autoplay_enabled !== "false");
    }
    if (map.hero_carousel_interval_seconds !== undefined) {
      const parsed = parseInt(map.hero_carousel_interval_seconds, 10);
      if (Number.isFinite(parsed)) {
        setIntervalSeconds(
          Math.max(HERO_CAROUSEL_MIN_INTERVAL_SECONDS, Math.min(HERO_CAROUSEL_MAX_INTERVAL_SECONDS, parsed))
        );
      }
    }
  };

  useEffect(() => {
    void loadBannersAndProducts();
  }, []);

  const detectCtaType = (url: string): "page" | "product" | "external" => {
    if (/^https?:\/\//i.test(url)) return "external";
    if (url.startsWith("/product/")) return "product";
    return "page";
  };

  const openNew = () => {
    setEditId(null);
    setForm({ ...emptyForm, sort_order: String(banners.length * 10) });
    setCtaType("page");
    setEditorDevice("desktop");
    setDialogOpen(true);
  };

  const openEdit = (b: any) => {
    const link = b.cta_link || "/shop";
    setEditId(b.id);
    setForm({
      title: b.title,
      subtitle: b.subtitle || "",
      image_url: b.image_url || "",
      tablet_image_url: b.tablet_image_url || "",
      mobile_image_url: b.mobile_image_url || "",
      desktop_focal_x: clampFocalPoint(b.desktop_focal_x),
      desktop_focal_y: clampFocalPoint(b.desktop_focal_y),
      tablet_focal_x: clampFocalPoint(b.tablet_focal_x),
      tablet_focal_y: clampFocalPoint(b.tablet_focal_y),
      mobile_focal_x: clampFocalPoint(b.mobile_focal_x),
      mobile_focal_y: clampFocalPoint(b.mobile_focal_y),
      display_mode: normalizeBannerDisplayMode(b.display_mode),
      image_fit: normalizeBannerImageFit(b.image_fit),
      show_overlay_text: b.show_overlay_text !== false,
      overlay_strength: normalizeOverlayStrength(b.overlay_strength),
      cta_text: b.cta_text || "Shop Now",
      cta_link: link,
      bg_color: b.bg_color || "#1A4D2E",
      position: b.position === "announcement" || b.position === "popup" ? "hero" : b.position,
      sort_order: String(b.sort_order ?? 0),
      is_active: b.is_active ?? true,
      starts_at: toDateTimeLocalInput(b.starts_at),
      ends_at: toDateTimeLocalInput(b.ends_at),
    });
    setCtaType(detectCtaType(link));
    setEditorDevice("desktop");
    setDialogOpen(true);
  };

  const saveCarouselSettings = async () => {
    const check = validateHeroCarouselInterval(intervalSeconds);
    if (!check.valid) {
      toast({ title: "Invalid Rotation Interval", description: check.error, variant: "destructive" });
      return;
    }

    setSavingCarousel(true);
    try {
      const { error: rpcErr } = await (supabase.rpc as any)("save_hero_carousel_settings", {
        p_autoplay_enabled: autoplayEnabled,
        p_interval_seconds: check.value,
      });

      if (rpcErr) {
        // Fallback if migration is not applied yet
        const nowIso = new Date().toISOString();
        const { error: upsertErr } = await supabase.from("site_settings").upsert(
          [
            { key: "hero_carousel_autoplay_enabled", value: autoplayEnabled ? "true" : "false", updated_at: nowIso },
            { key: "hero_carousel_interval_seconds", value: String(check.value), updated_at: nowIso },
          ],
          { onConflict: "key" }
        );
        if (upsertErr) throw upsertErr;
      }

      clearStoreSettingsCache();
      clearHeroBannersCache();
      await logAdminActivity({
        action: "update",
        entityType: "site_settings",
        summary: `Updated hero carousel: autoplay ${autoplayEnabled ? "ON" : "OFF"}, interval ${check.value}s`,
        after: { autoplayEnabled, intervalSeconds: check.value },
      });
      toast({ title: "Hero carousel settings saved" });
    } catch (err: any) {
      toast({ title: "Failed to save carousel settings", description: err?.message, variant: "destructive" });
    } finally {
      setSavingCarousel(false);
    }
  };

  const toggleActive = async (b: any) => {
    const nextActive = !b.is_active;
    const { error } = await supabase.from("banners").update({ is_active: nextActive }).eq("id", b.id);
    if (error) {
      toast({ title: "Status update failed", description: error.message, variant: "destructive" });
      return;
    }
    clearHeroBannersCache();
    await logAdminActivity({
      action: "status_change",
      entityType: "banner",
      entityId: b.id,
      summary: `${nextActive ? "Activated" : "Deactivated"} banner "${b.title}"`,
    });
    void loadBannersAndProducts();
  };

  const moveBanner = async (idx: number, direction: -1 | 1) => {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= banners.length) return;
    const current = banners[idx];
    const swapWith = banners[targetIdx];
    const curOrder = current.sort_order ?? 0;
    const swapOrder = swapWith.sort_order ?? 0;

    const newCurOrder = curOrder === swapOrder ? swapOrder + direction : swapOrder;
    const newSwapOrder = curOrder === swapOrder ? curOrder : curOrder;

    const [{ error: err1 }, { error: err2 }] = await Promise.all([
      supabase.from("banners").update({ sort_order: newCurOrder }).eq("id", current.id),
      supabase.from("banners").update({ sort_order: newSwapOrder }).eq("id", swapWith.id),
    ]);

    if (err1 || err2) {
      toast({
        title: "Reorder failed",
        description: (err1 || err2)?.message,
        variant: "destructive",
      });
      return;
    }
    clearHeroBannersCache();
    void loadBannersAndProducts();
  };

  const save = async () => {
    if (!form.title.trim()) {
      toast({ title: "Title required", description: "Please enter a banner title.", variant: "destructive" });
      return;
    }
    const ctaLink = form.cta_link.trim() || "/shop";
    if (!isValidNavigationUrl(ctaLink)) {
      toast({
        title: "Invalid link URL",
        description: "CTA link must start with '/' (e.g. /shop) or 'https://'.",
        variant: "destructive",
      });
      return;
    }

    const startsAtIso = fromDateTimeLocalInput(form.starts_at);
    const endsAtIso = fromDateTimeLocalInput(form.ends_at);
    if (form.starts_at && !startsAtIso) {
      toast({ title: "Invalid start date", variant: "destructive" });
      return;
    }
    if (form.ends_at && !endsAtIso) {
      toast({ title: "Invalid end date", variant: "destructive" });
      return;
    }
    if (startsAtIso && endsAtIso && new Date(startsAtIso) > new Date(endsAtIso)) {
      toast({ title: "Invalid schedule", description: "End date must be after start date.", variant: "destructive" });
      return;
    }

    const sortOrder = parseInt(form.sort_order, 10);
    const cleanSortOrder = isNaN(sortOrder) ? 0 : sortOrder;
    setSaving(true);

    const payload: Record<string, any> = {
      title: form.title.trim(),
      subtitle: form.subtitle?.trim() || null,
      image_url: form.image_url?.trim() || null,
      tablet_image_url: form.tablet_image_url?.trim() || null,
      mobile_image_url: form.mobile_image_url?.trim() || null,
      desktop_focal_x: clampFocalPoint(form.desktop_focal_x),
      desktop_focal_y: clampFocalPoint(form.desktop_focal_y),
      tablet_focal_x: clampFocalPoint(form.tablet_focal_x),
      tablet_focal_y: clampFocalPoint(form.tablet_focal_y),
      mobile_focal_x: clampFocalPoint(form.mobile_focal_x),
      mobile_focal_y: clampFocalPoint(form.mobile_focal_y),
      display_mode: form.display_mode,
      image_fit: form.image_fit,
      show_overlay_text: form.show_overlay_text,
      overlay_strength: form.overlay_strength,
      cta_text: form.cta_text.trim() || "Shop Now",
      cta_link: ctaLink,
      bg_color: form.bg_color || "#1A4D2E",
      position: form.position === "promo" ? "promo" : "hero",
      sort_order: cleanSortOrder,
      is_active: form.is_active,
      starts_at: startsAtIso,
      ends_at: endsAtIso,
    };

    if (editId) {
      const { error } = await supabase.from("banners").update(payload as any).eq("id", editId);
      if (error) {
        setSaving(false);
        toast({ title: "Failed to update banner", description: error.message, variant: "destructive" });
        return;
      }
      saveRevision("banner", editId, payload.title, payload);
      await logAdminActivity({
        action: "update",
        entityType: "banner",
        entityId: editId,
        summary: `Updated banner "${payload.title}" (${payload.position})`,
        after: { title: payload.title, position: payload.position, is_active: payload.is_active },
      });
      toast({ title: "Banner updated successfully" });
    } else {
      const { data: created, error } = await supabase.from("banners").insert(payload as any).select().single();
      if (error) {
        setSaving(false);
        toast({ title: "Failed to create banner", description: error.message, variant: "destructive" });
        return;
      }
      if (created) {
        saveRevision("banner", created.id, payload.title, payload);
        await logAdminActivity({
          action: "create",
          entityType: "banner",
          entityId: created.id,
          summary: `Created banner "${payload.title}" (${payload.position})`,
          after: { title: payload.title, position: payload.position, is_active: payload.is_active },
        });
      }
      toast({ title: "Banner created successfully" });
    }

    clearHeroBannersCache();
    setSaving(false);
    setDialogOpen(false);
    void loadBannersAndProducts();
  };

  const promptDeleteBanner = (b: any) => {
    setDeleteDialog({ open: true, bannerId: b.id, bannerTitle: b.title });
  };

  const confirmDeleteBanner = async () => {
    if (!deleteDialog.bannerId) return;
    setIsDeleting(true);

    const { error } = await supabase.from("banners").delete().eq("id", deleteDialog.bannerId);
    setIsDeleting(false);
    setDeleteDialog((prev) => ({ ...prev, open: false }));

    if (error) {
      toast({ title: "Failed to delete banner", description: error.message, variant: "destructive" });
    } else {
      clearHeroBannersCache();
      await logAdminActivity({
        action: "delete",
        entityType: "banner",
        entityId: deleteDialog.bannerId,
        summary: `Deleted banner "${deleteDialog.bannerTitle}"`,
      });
      toast({ title: "Banner deleted successfully" });
      void loadBannersAndProducts();
    }
  };

  const positionLabels: Record<string, string> = {
    hero: "Hero Carousel",
    announcement: "Legacy Announcement (Unused)",
    popup: "Legacy Popup (Unused)",
    promo: "Promo Banner",
  };

  const statusStyles: Record<BannerEffectiveStatus, { label: string; cls: string }> = {
    Live: { label: "Live", cls: "bg-emerald-100 text-emerald-800 border-emerald-200" },
    Scheduled: { label: "Scheduled", cls: "bg-blue-100 text-blue-800 border-blue-200" },
    Expired: { label: "Expired", cls: "bg-amber-100 text-amber-800 border-amber-200" },
    Inactive: { label: "Inactive", cls: "bg-muted text-muted-foreground border-border" },
    Blocked: { label: "Blocked", cls: "bg-destructive/10 text-destructive border-destructive/30" },
  };

  const activeGuidance = SLOT_GUIDANCE[form.position] || SLOT_GUIDANCE.hero;
  const linkedProductSlug = form.cta_link.startsWith("/product/") ? form.cta_link.replace("/product/", "") : "";
  const matchedProduct = linkedProductSlug ? products.find((p) => p.slug === linkedProductSlug) : null;
  const productTargetWarning =
    linkedProductSlug && !matchedProduct
      ? "Linked product slug no longer matches any product."
      : matchedProduct && matchedProduct.is_active === false
        ? `Linked product "${matchedProduct.name}" is currently Draft/Inactive.`
        : null;

  const liveHeroBanners = filterLiveHeroBanners(banners);
  const liveHeroCount = liveHeroBanners.length;
  const safeLiveSlideIdx = liveHeroCount > 0 ? liveSlideIdx % liveHeroCount : 0;
  const activePreviewSlide = liveHeroCount > 0 ? liveHeroBanners[safeLiveSlideIdx] : null;
  const expiredActiveBanners = banners.filter((b) => b.is_active && getBannerEffectiveStatus(b) === "Expired");

  const editorResolvedMedia = resolveBannerImageForDevice(form, editorDevice);

  const renderDeviceImageEditor = (device: BannerDevice) => {
    const g = BANNER_DEVICE_GUIDANCE[device];
    const urlKey =
      device === "desktop" ? "image_url" : device === "tablet" ? "tablet_image_url" : "mobile_image_url";
    const xKey = `${device}_focal_x` as "desktop_focal_x" | "tablet_focal_x" | "mobile_focal_x";
    const yKey = `${device}_focal_y` as "desktop_focal_y" | "tablet_focal_y" | "mobile_focal_y";

    return (
      <div className="space-y-3 pt-2">
        <div className="text-[11px] text-muted-foreground">
          Recommended: <strong>{g.dimensions}</strong> ({g.aspect}, viewport {g.viewportHint}).
          {device !== "desktop" && " Optional — falls back to another uploaded image if left blank."}
        </div>
        <ImageUpload
          value={form[urlKey]}
          onChange={(url) => setForm((prev) => ({ ...prev, [urlKey]: url }))}
          folder={`banners/${device}`}
        />
        <div className="grid grid-cols-2 gap-4 rounded-lg border border-border bg-muted/20 p-3">
          <div>
            <Label className="text-xs flex justify-between">
              <span>Horizontal Focal (X)</span>
              <span className="font-mono text-muted-foreground">{form[xKey]}%</span>
            </Label>
            <input
              type="range"
              min={0}
              max={100}
              value={form[xKey]}
              onChange={(e) => setForm((prev) => ({ ...prev, [xKey]: clampFocalPoint(Number(e.target.value)) }))}
              className="w-full mt-1.5 accent-primary"
            />
            <div className="flex gap-1 mt-1">
              {[
                { label: "Left", val: 20 },
                { label: "Center", val: 50 },
                { label: "Right", val: 80 },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, [xKey]: preset.val }))}
                  className="text-[10px] px-2 py-0.5 rounded border border-border bg-background hover:bg-muted"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <Label className="text-xs flex justify-between">
              <span>Vertical Focal (Y)</span>
              <span className="font-mono text-muted-foreground">{form[yKey]}%</span>
            </Label>
            <input
              type="range"
              min={0}
              max={100}
              value={form[yKey]}
              onChange={(e) => setForm((prev) => ({ ...prev, [yKey]: clampFocalPoint(Number(e.target.value)) }))}
              className="w-full mt-1.5 accent-primary"
            />
            <div className="flex gap-1 mt-1">
              {[
                { label: "Top", val: 20 },
                { label: "Middle", val: 50 },
                { label: "Bottom", val: 80 },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, [yKey]: preset.val }))}
                  className="text-[10px] px-2 py-0.5 rounded border border-border bg-background hover:bg-muted"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-heading font-bold text-foreground">Banners &amp; Promotions</h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Currently live on storefront Hero: <strong>{liveHeroCount}</strong> banner(s) (no maximum limit). Top announcement strips are managed in{" "}
            <a href="/admin/announcements" className="text-secondary underline font-medium">Admin → Announcements</a>.
          </p>
        </div>
        <Button onClick={openNew}>
          <Plus className="mr-2 h-4 w-4" /> Add Banner
        </Button>
      </div>

      {/* Hero Carousel Autoplay & Rotation Settings */}
      <Card className="border-border bg-card">
        <CardContent className="p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-foreground">Hero Carousel Behavior</p>
            <p className="text-xs text-muted-foreground">
              0 live = Store Settings fallback · 1 live = static banner (no arrows) · 2+ live = full carousel rotating every {intervalSeconds}s. Always pauses on hover/focus &amp; reduced motion.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-2 font-medium cursor-pointer">
              <Switch checked={autoplayEnabled} onCheckedChange={setAutoplayEnabled} />
              Autoplay
            </label>
            <div className="flex items-center gap-1.5">
              <Label htmlFor="hero-interval-input" className="text-xs text-muted-foreground">Interval:</Label>
              <Input
                id="hero-interval-input"
                type="number"
                min={HERO_CAROUSEL_MIN_INTERVAL_SECONDS}
                max={HERO_CAROUSEL_MAX_INTERVAL_SECONDS}
                value={intervalSeconds}
                onChange={(e) => setIntervalSeconds(parseInt(e.target.value, 10) || HERO_CAROUSEL_DEFAULT_INTERVAL_SECONDS)}
                className="h-8 w-16 text-xs font-mono"
              />
              <span className="text-muted-foreground">sec</span>
            </div>
            <Button size="sm" variant="outline" onClick={saveCarouselSettings} disabled={savingCarousel}>
              {savingCarousel ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : <Save className="h-3.5 w-3.5 mr-1" />}
              Save
            </Button>
          </div>
        </CardContent>
      </Card>

      {expiredActiveBanners.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-900 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">
              {expiredActiveBanners.length} banner(s) are toggled Active but past their End Date
            </p>
            <p className="mt-0.5 opacity-90">
              Expired banners are automatically hidden from customers. Until a Live Hero banner is scheduled ({liveHeroCount} live right now), the homepage shows your Store Settings fallback hero.
            </p>
          </div>
        </div>
      )}

      {/* Exact Storefront Responsive Hero Preview */}
      <Card className="border-primary/20 bg-muted/20">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Live Storefront Hero Preview ({liveHeroCount} live slide{liveHeroCount === 1 ? "" : "s"})
              </p>
              <p className="text-xs text-muted-foreground">
                Matches exact storefront image fallback, focal point crop, overlay, and Quiz CTA visibility.
              </p>
            </div>
            <div className="flex items-center gap-1 bg-background p-1 rounded-lg border border-border">
              {(
                [
                  { id: "desktop", icon: Monitor, label: "Desktop" },
                  { id: "tablet", icon: Tablet, label: "Tablet" },
                  { id: "mobile", icon: Smartphone, label: "Mobile" },
                ] as const
              ).map(({ id, icon: Icon, label }) => (
                <Button
                  key={id}
                  type="button"
                  size="sm"
                  variant={livePreviewDevice === id ? "default" : "ghost"}
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setLivePreviewDevice(id)}
                >
                  <Icon className="h-3.5 w-3.5 mr-1" /> {label}
                </Button>
              ))}
            </div>
          </div>

          {activePreviewSlide ? (
            (() => {
              const resolved = resolveBannerImageForDevice(activePreviewSlide, livePreviewDevice);
              return (
                <div className="space-y-2">
                  <HeroPreviewCanvas
                    device={livePreviewDevice}
                    title={activePreviewSlide.title}
                    subtitle={activePreviewSlide.subtitle}
                    ctaText={activePreviewSlide.cta_text}
                    bgColor={activePreviewSlide.bg_color}
                    mediaUrl={resolved.url || heroFallbackImg}
                    objectPosition={resolved.objectPosition}
                    displayMode={normalizeBannerDisplayMode(activePreviewSlide.display_mode)}
                    imageFit={normalizeBannerImageFit(activePreviewSlide.image_fit)}
                    showOverlayText={activePreviewSlide.show_overlay_text !== false}
                    overlayStrength={normalizeOverlayStrength(activePreviewSlide.overlay_strength)}
                    quizCtaLabel={secondaryQuizCta?.label || null}
                    sourceLabel={
                      normalizeBannerDisplayMode(activePreviewSlide.display_mode) === "artwork"
                        ? `Full Artwork · ${resolved.sourceDevice}`
                        : resolved.sourceDevice === "fallback"
                          ? "Default fallback image"
                          : `Using ${resolved.sourceDevice} image (${resolved.focalX}% ${resolved.focalY}%)`
                    }
                  />
                  {liveHeroCount > 1 && (
                    <div className="flex items-center justify-center gap-3 text-xs">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2"
                        onClick={() => setLiveSlideIdx((prev) => (prev - 1 + liveHeroCount) % liveHeroCount)}
                      >
                        <ChevronLeft className="h-3.5 w-3.5 mr-1" /> Prev
                      </Button>
                      <span className="font-mono text-muted-foreground">
                        Slide {safeLiveSlideIdx + 1} / {liveHeroCount}: {activePreviewSlide.title}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2"
                        onClick={() => setLiveSlideIdx((prev) => (prev + 1) % liveHeroCount)}
                      >
                        Next <ChevronRight className="h-3.5 w-3.5 ml-1" />
                      </Button>
                    </div>
                  )}
                </div>
              );
            })()
          ) : (
            <HeroPreviewCanvas
              device={livePreviewDevice}
              title={settings.hero_headline}
              subtitle={settings.hero_subtitle}
              ctaText={settings.hero_cta_text}
              mediaUrl={heroFallbackImg}
              objectPosition="50% 50%"
              quizCtaLabel={secondaryQuizCta?.label || null}
              isFallbackHero
              sourceLabel="No live hero banners"
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Title &amp; Devices</TableHead>
                <TableHead>Position</TableHead>
                <TableHead>CTA</TableHead>
                <TableHead>Effective State</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {banners.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                    No banners yet — default Store Settings hero will appear on the homepage.
                  </TableCell>
                </TableRow>
              )}
              {banners.map((b, idx) => {
                const details = getBannerStatusDetails(b);
                const eff = details.status;
                const pill = statusStyles[eff];
                const expiredWhileActive = eff === "Expired" && b.is_active;
                return (
                  <TableRow key={b.id}>
                    <TableCell className="w-24">
                      <div className="flex items-center gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          disabled={idx === 0}
                          onClick={() => moveBanner(idx, -1)}
                          aria-label={`Move ${b.title} up`}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <span className="text-xs font-mono w-6 text-center">{b.sort_order ?? 0}</span>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          disabled={idx === banners.length - 1}
                          onClick={() => moveBanner(idx, 1)}
                          aria-label={`Move ${b.title} down`}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-2.5">
                        {(b.image_url || b.tablet_image_url || b.mobile_image_url) && (
                          <img
                            src={b.image_url || b.tablet_image_url || b.mobile_image_url}
                            alt={b.title}
                            className="w-12 h-7 object-cover rounded border shrink-0"
                          />
                        )}
                        <div>
                          <div>{b.title}</div>
                          <div className="flex items-center gap-1 mt-0.5">
                            <span
                              className={`text-[10px] font-mono px-1 rounded border ${
                                b.image_url ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "text-muted-foreground/50 border-border"
                              }`}
                              title={b.image_url ? "Desktop image uploaded" : "No desktop image"}
                            >
                              D
                            </span>
                            <span
                              className={`text-[10px] font-mono px-1 rounded border ${
                                b.tablet_image_url ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "text-muted-foreground/50 border-border"
                              }`}
                              title={b.tablet_image_url ? "Tablet image uploaded" : "Uses fallback on tablet"}
                            >
                              T
                            </span>
                            <span
                              className={`text-[10px] font-mono px-1 rounded border ${
                                b.mobile_image_url ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "text-muted-foreground/50 border-border"
                              }`}
                              title={b.mobile_image_url ? "Mobile image uploaded" : "Uses fallback on mobile"}
                            >
                              M
                            </span>
                            {b.ends_at && (
                              <span className="text-[10px] text-muted-foreground ml-1">
                                Ends: {new Date(b.ends_at).toLocaleDateString("en-IN")}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="text-xs bg-muted px-2 py-0.5 rounded">{positionLabels[b.position] || b.position}</span>
                    </TableCell>
                    <TableCell className="text-xs">
                      {b.cta_text} → <span className="font-mono">{b.cta_link}</span>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <Badge variant="outline" className={pill.cls}>
                            {pill.label}
                          </Badge>
                          {expiredWhileActive && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-700">
                              <AlertTriangle className="h-3.5 w-3.5" /> Past end date
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-muted-foreground max-w-[220px]">{details.reason}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Switch
                          checked={Boolean(b.is_active)}
                          onCheckedChange={() => toggleActive(b)}
                          aria-label={`Toggle active for ${b.title}`}
                        />
                        <Button variant="ghost" size="icon" onClick={() => openEdit(b)} aria-label={`Edit ${b.title}`}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => promptDeleteBanner(b)} aria-label={`Delete ${b.title}`}>
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader className="flex flex-row items-center justify-between pr-6">
            <DialogTitle>{editId ? "Edit" : "New"} Banner</DialogTitle>
            {editId && (
              <Button type="button" variant="outline" size="sm" onClick={() => setHistoryOpen(true)} className="gap-1 text-xs">
                <History className="h-3.5 w-3.5" /> Revisions
              </Button>
            )}
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label>Title *</Label>
                <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Summer Wellness Sale" />
              </div>
              <div>
                <Label>Slot Position</Label>
                <Select value={form.position} onValueChange={(v) => setForm({ ...form, position: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="hero">Hero Carousel (Homepage)</SelectItem>
                    <SelectItem value="promo">Promo Banner (Shop &amp; Catalog)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label>Subtitle</Label>
              <Input value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} placeholder="Get up to 25% off on Ashwagandha & Moringa" />
            </div>

            {/* Display Mode, Image Fit, & Overlay Controls */}
            <div className="border rounded-xl p-3.5 bg-muted/20 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs font-semibold">Banner Display Mode</Label>
                  <Select
                    value={form.display_mode}
                    onValueChange={(v: BannerDisplayMode) =>
                      setForm((prev) => ({
                        ...prev,
                        display_mode: v,
                        ...(v === "artwork" ? { image_fit: "contain", show_overlay_text: false, overlay_strength: "none" } : { image_fit: "cover", show_overlay_text: true, overlay_strength: "medium" }),
                      }))
                    }
                  >
                    <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="photo_overlay">Photo + Overlay Text (clean photography)</SelectItem>
                      <SelectItem value="artwork">Full Artwork Poster (no crop, text in image)</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    {form.display_mode === "artwork"
                      ? "Entire graphic stays visible with ZERO cropped text, no dark gradient, and no duplicate headline."
                      : "Fills the hero frame with focal cropping and renders HTML headline/buttons over a gradient."}
                  </p>
                </div>

                {form.display_mode === "photo_overlay" && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <Label className="text-xs font-semibold">Image Fit</Label>
                      <Select value={form.image_fit} onValueChange={(v: BannerImageFit) => setForm((prev) => ({ ...prev, image_fit: v }))}>
                        <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="cover">Cover (fill)</SelectItem>
                          <SelectItem value="contain">Contain (no crop)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label className="text-xs font-semibold">Gradient Overlay</Label>
                      <Select value={form.overlay_strength} onValueChange={(v: BannerOverlayStrength) => setForm((prev) => ({ ...prev, overlay_strength: v }))}>
                        <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">None</SelectItem>
                          <SelectItem value="light">Light</SelectItem>
                          <SelectItem value="medium">Medium</SelectItem>
                          <SelectItem value="dark">Dark</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <label className="col-span-2 flex items-center gap-2 text-xs font-medium pt-1">
                      <Switch
                        checked={form.show_overlay_text}
                        onCheckedChange={(v) => setForm((prev) => ({ ...prev, show_overlay_text: v }))}
                      />
                      Show headline, subtitle &amp; CTA buttons on top of image
                    </label>
                  </div>
                )}
              </div>
            </div>

            {/* Responsive Device Images & Focal Point Controls */}
            <div className="border rounded-xl p-3.5 bg-muted/10 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Responsive Images &amp; Focal Crop ({activeGuidance.label})
                </Label>
              </div>

              <Tabs value={editorDevice} onValueChange={(v) => setEditorDevice(v as BannerDevice)}>
                <TabsList className="grid grid-cols-3 w-full">
                  <TabsTrigger value="desktop" className="text-xs gap-1.5">
                    <Monitor className="h-3.5 w-3.5" /> Desktop {form.image_url ? "✓" : ""}
                  </TabsTrigger>
                  <TabsTrigger value="tablet" className="text-xs gap-1.5">
                    <Tablet className="h-3.5 w-3.5" /> Tablet {form.tablet_image_url ? "✓" : ""}
                  </TabsTrigger>
                  <TabsTrigger value="mobile" className="text-xs gap-1.5">
                    <Smartphone className="h-3.5 w-3.5" /> Mobile {form.mobile_image_url ? "✓" : ""}
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="desktop">{renderDeviceImageEditor("desktop")}</TabsContent>
                <TabsContent value="tablet">{renderDeviceImageEditor("tablet")}</TabsContent>
                <TabsContent value="mobile">{renderDeviceImageEditor("mobile")}</TabsContent>
              </Tabs>

              {/* Live In-Editor Preview matching exact storefront hero layout */}
              <div className="pt-2">
                <p className="text-[11px] font-medium text-muted-foreground mb-1.5">
                  Live {BANNER_DEVICE_GUIDANCE[editorDevice].label} Hero Layout Preview
                </p>
                <HeroPreviewCanvas
                  device={editorDevice}
                  title={form.title}
                  subtitle={form.subtitle}
                  ctaText={form.cta_text}
                  bgColor={form.bg_color}
                  mediaUrl={editorResolvedMedia.url || heroFallbackImg}
                  objectPosition={editorResolvedMedia.objectPosition}
                  displayMode={form.display_mode}
                  imageFit={form.image_fit}
                  showOverlayText={form.show_overlay_text}
                  overlayStrength={form.overlay_strength}
                  quizCtaLabel={secondaryQuizCta?.label || null}
                  sourceLabel={
                    form.display_mode === "artwork"
                      ? `Full Artwork · ${editorResolvedMedia.sourceDevice}`
                      : editorResolvedMedia.sourceDevice === "fallback"
                        ? "No image (fallback asset)"
                        : `${editorResolvedMedia.sourceDevice} (${editorResolvedMedia.focalX}% ${editorResolvedMedia.focalY}%)`
                  }
                />
                {(form.display_mode === "artwork" || form.image_fit === "contain") ? (
                  <p className="text-[11px] text-emerald-700 mt-1">
                    No cropping occurs in this mode — the entire graphic stays visible on every screen size.
                  </p>
                ) : (
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Tip: Focal X/Y sliders only shift the image when the screen ratio differs from the uploaded image ratio (zero overflow = no shift). For pre-designed posters with text baked in, choose <strong>Full Artwork Poster</strong> mode.
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-2 border rounded-lg p-3 bg-muted/20">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>CTA Button Text</Label>
                  <Input value={form.cta_text} onChange={(e) => setForm({ ...form, cta_text: e.target.value })} placeholder="Shop Now" />
                </div>
                <div>
                  <Label>Target Type</Label>
                  <Select
                    value={ctaType}
                    onValueChange={(v: "page" | "product" | "external") => {
                      setCtaType(v);
                      if (v === "page" && !form.cta_link.startsWith("/")) setForm({ ...form, cta_link: "/shop" });
                      if (v === "external" && !form.cta_link.startsWith("http")) setForm({ ...form, cta_link: "https://" });
                    }}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="page">Storefront Page</SelectItem>
                      <SelectItem value="product">Specific Product</SelectItem>
                      <SelectItem value="external">External URL</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {ctaType === "page" && (
                <div>
                  <Label>Select Page / Route</Label>
                  <Select value={form.cta_link} onValueChange={(v) => setForm({ ...form, cta_link: v })}>
                    <SelectTrigger><SelectValue placeholder="Choose route..." /></SelectTrigger>
                    <SelectContent>
                      {STOREFRONT_ROUTES.map((r) => (
                        <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {ctaType === "product" && (
                <div>
                  <Label>Select Product</Label>
                  <Select value={form.cta_link} onValueChange={(v) => setForm({ ...form, cta_link: v })}>
                    <SelectTrigger><SelectValue placeholder="Select target product..." /></SelectTrigger>
                    <SelectContent>
                      {products.map((p) => (
                        <SelectItem key={p.id} value={`/product/${p.slug}`}>
                          {p.name} {p.is_active === false ? "(Inactive)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div>
                <Label>CTA Link URL</Label>
                <Input value={form.cta_link} onChange={(e) => setForm({ ...form, cta_link: e.target.value })} placeholder="/shop" className="font-mono text-xs" />
                {productTargetWarning && <p className="text-xs text-amber-700 mt-1">{productTargetWarning}</p>}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Tint / Fallback Background</Label>
                <Input type="color" value={form.bg_color} onChange={(e) => setForm({ ...form, bg_color: e.target.value })} className="h-10 p-1" />
              </div>
              <div>
                <Label>Sort Order (lower appears first)</Label>
                <Input type="number" value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: e.target.value })} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Start Date (optional)</Label>
                <Input type="datetime-local" value={form.starts_at} onChange={(e) => setForm({ ...form, starts_at: e.target.value })} />
              </div>
              <div>
                <Label>End Date (optional)</Label>
                <Input type="datetime-local" value={form.ends_at} onChange={(e) => setForm({ ...form, ends_at: e.target.value })} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Switch checked={form.is_active} onCheckedChange={(v) => setForm({ ...form, is_active: v })} />
              <Label>Active</Label>
            </div>
            <Button onClick={save} disabled={saving} className="w-full">
              {saving ? (
                <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Saving...</>
              ) : editId ? (
                "Update Banner"
              ) : (
                "Create Banner"
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <RevisionHistoryDialog
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        entityType="banner"
        entityId={editId}
        onRestore={(payload) => {
          setForm({
            title: payload.title || "",
            subtitle: payload.subtitle || "",
            image_url: payload.image_url || "",
            tablet_image_url: payload.tablet_image_url || "",
            mobile_image_url: payload.mobile_image_url || "",
            desktop_focal_x: clampFocalPoint(payload.desktop_focal_x),
            desktop_focal_y: clampFocalPoint(payload.desktop_focal_y),
            tablet_focal_x: clampFocalPoint(payload.tablet_focal_x),
            tablet_focal_y: clampFocalPoint(payload.tablet_focal_y),
            mobile_focal_x: clampFocalPoint(payload.mobile_focal_x),
            mobile_focal_y: clampFocalPoint(payload.mobile_focal_y),
            display_mode: normalizeBannerDisplayMode(payload.display_mode),
            image_fit: normalizeBannerImageFit(payload.image_fit),
            show_overlay_text: payload.show_overlay_text !== false,
            overlay_strength: normalizeOverlayStrength(payload.overlay_strength),
            cta_text: payload.cta_text || "Shop Now",
            cta_link: payload.cta_link || "/shop",
            bg_color: payload.bg_color || "#1A4D2E",
            position: payload.position || "hero",
            sort_order: String(payload.sort_order ?? 0),
            is_active: payload.is_active ?? true,
            starts_at: toDateTimeLocalInput(payload.starts_at),
            ends_at: toDateTimeLocalInput(payload.ends_at),
          });
          setCtaType(detectCtaType(payload.cta_link || "/shop"));
          toast({ title: "Restored banner draft from revision" });
        }}
      />

      <ConfirmDialog
        open={deleteDialog.open}
        onOpenChange={(open) => setDeleteDialog((prev) => ({ ...prev, open }))}
        title="Delete Banner"
        description={`Are you sure you want to delete banner "${deleteDialog.bannerTitle}"?`}
        confirmLabel="Delete"
        variant="destructive"
        isLoading={isDeleting}
        onConfirm={confirmDeleteBanner}
      />
    </div>
  );
};

export default AdminBanners;
