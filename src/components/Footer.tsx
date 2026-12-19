import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Instagram, Facebook, Twitter, Youtube } from "lucide-react";
import logoWhite from "@/assets/logo-white.png";
import { useStoreSettings } from "@/hooks/useStoreSettings";
import { supabase } from "@/integrations/supabase/client";
import { filterActiveStorefrontConcerns } from "@/lib/wellnessConcerns";
import Newsletter from "@/components/Newsletter";
import { openCookiePreferences } from "@/lib/analytics";
import {
  DEFAULT_FOOTER_COMPANY_NAV,
  DEFAULT_FOOTER_SUPPORT_NAV,
  fetchStorefrontNavigation,
  filterQuizNavItems,
  isValidNavigationUrl,
  type NavigationItemRecord,
} from "@/lib/navigation";

const Footer = () => {
  const { settings } = useStoreSettings();
  const { pathname } = useLocation();
  const showCompactNewsletter = pathname !== "/";
  const [categories, setCategories] = useState<{ label: string; to: string }[]>([]);
  const [concerns, setConcerns] = useState<{ label: string; to: string }[]>([]);
  const [cmsNav, setCmsNav] = useState<NavigationItemRecord[]>([]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [{ data: cats }, { data: cons }, navRows] = await Promise.all([
          supabase.from("categories").select("name,slug").eq("is_active", true).order("sort_order").limit(6),
          supabase.from("health_concerns").select("name,slug").eq("is_active", true).order("sort_order").limit(6),
          fetchStorefrontNavigation(),
        ]);

        if (mounted) {
          if (cats && cats.length > 0) {
            setCategories(
              cats
                .filter((c) => c.slug !== "bundles")
                .map((c) => ({ label: c.name, to: `/shop?category=${c.slug}` }))
            );
          }
          if (cons && cons.length > 0) {
            const activeCons = filterActiveStorefrontConcerns(cons).slice(0, 6);
            setConcerns(activeCons.map((c) => ({ label: c.name, to: `/shop?concern=${c.slug}` })));
          }
          setCmsNav(navRows);
        }
      } catch (err) {
        console.warn("Could not load dynamic footer links:", err);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const socials = [
    { Icon: Instagram, url: settings.instagram_url, label: "Instagram" },
    { Icon: Facebook, url: settings.facebook_url, label: "Facebook" },
    { Icon: Twitter, url: settings.twitter_url, label: "Twitter" },
    { Icon: Youtube, url: settings.youtube_url, label: "YouTube" },
  ].filter((s) => Boolean(s.url && s.url.trim()));

  const shopLinks = [
    ...(categories.length > 0 ? categories : [{ label: "All Superfoods", to: "/shop" }]),
    { label: "Bundles & Combos", to: "/bundles" },
  ];

  const cmsCompany = cmsNav
    .filter((n) => n.location === "footer_company" && n.is_active && isValidNavigationUrl(n.url))
    .sort((a, b) => a.sort_order - b.sort_order);

  const cmsSupport = cmsNav
    .filter((n) => n.location === "footer_support" && n.is_active && isValidNavigationUrl(n.url))
    .sort((a, b) => a.sort_order - b.sort_order);

  const companyLinks = filterQuizNavItems(
    cmsCompany.length > 0 ? cmsCompany : DEFAULT_FOOTER_COMPANY_NAV,
    settings.quiz_enabled
  );
  const supportLinks = filterQuizNavItems(
    cmsSupport.length > 0 ? cmsSupport : DEFAULT_FOOTER_SUPPORT_NAV,
    settings.quiz_enabled
  );

  const whatsappHref = `https://wa.me/${(settings.whatsapp_number || "918796745590").replace(/\D/g, "")}`;

  const resolveSupportHref = (item: NavigationItemRecord) => {
    if (
      item.location === "footer_support" &&
      /customer care|whatsapp/i.test(item.label)
    ) {
      return { href: whatsappHref, external: true, newTab: true };
    }
    return {
      href: /^https:\/\/wa\.me\//i.test(item.url) ? whatsappHref : item.url,
      external: item.is_external || /^https?:\/\//i.test(item.url),
      newTab: item.open_in_new_tab,
    };
  };

  const renderFooterItem = (item: NavigationItemRecord) => {
    const className = "text-sm text-primary-foreground/85 hover:text-primary-foreground transition-colors";
    const target = resolveSupportHref(item);
    if (target.external) {
      return (
        <a
          href={target.href}
          target={target.newTab ? "_blank" : undefined}
          rel={target.newTab ? "noopener noreferrer" : undefined}
          className={className}
        >
          {item.label}
        </a>
      );
    }
    return (
      <Link to={target.href} className={className}>
        {item.label}
      </Link>
    );
  };

  return (
    <footer className="bg-primary text-primary-foreground">
      <div className="container py-16">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-8">
          <div className="col-span-2 md:col-span-1">
            <div className="mb-4">
              <img src={logoWhite} alt={settings.store_name} className="h-16 w-auto" />
            </div>
            <p className="text-sm opacity-80 leading-relaxed mb-3">
              UVEDIQ — plant-powered superfoods rooted in Ayurveda, crafted for modern life by {settings.store_name}.
            </p>
            <div className="text-xs text-primary-foreground/85 leading-relaxed mb-4 space-y-1">
              <p>
                <strong>Reg. Office:</strong> {settings.business_address}
              </p>
              <p>
                <strong>GSTIN:</strong> {settings.gstin} · <strong>FSSAI:</strong> {settings.fssai_number}
              </p>
            </div>
            {showCompactNewsletter && (
              <div className="mb-5">
                <Newsletter variant="compact" />
              </div>
            )}
            <div className="flex gap-3">
              {socials.map(({ Icon, url, label }) => (
                <a
                  key={label}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-9 h-9 rounded-full bg-forest-light flex items-center justify-center hover:bg-secondary transition-colors"
                  aria-label={label}
                >
                  <Icon size={16} />
                </a>
              ))}
            </div>
          </div>

          <div>
            <h4 className="font-heading text-sm font-semibold mb-4 opacity-90">Shop Catalog</h4>
            <ul className="space-y-2.5">
              {shopLinks.map((link) => (
                <li key={link.label}>
                  <Link to={link.to} className="text-sm text-primary-foreground/85 hover:text-primary-foreground transition-colors">
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {concerns.length > 0 && (
            <div>
              <h4 className="font-heading text-sm font-semibold mb-4 text-primary-foreground">Health Concerns</h4>
              <ul className="space-y-2.5">
                {concerns.map((link) => (
                  <li key={link.label}>
                    <Link to={link.to} className="text-sm text-primary-foreground/85 hover:text-primary-foreground transition-colors">
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <h4 className="font-heading text-sm font-semibold mb-4 text-primary-foreground">Company</h4>
            <ul className="space-y-2.5">
              {companyLinks.map((link) => (
                <li key={link.id}>{renderFooterItem(link)}</li>
              ))}
            </ul>
          </div>

          <div>
            <h4 className="font-heading text-sm font-semibold mb-4 text-primary-foreground">Customer Support</h4>
            <ul className="space-y-2.5">
              {supportLinks.map((link) => (
                <li key={link.id}>{renderFooterItem(link)}</li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-forest-light flex flex-col md:flex-row justify-between items-center gap-4 text-center md:text-left">
          <p className="text-sm text-primary-foreground/80 whitespace-normal break-words">
            © {new Date().getFullYear()} UVEDIQ · {settings.store_name}. All rights reserved. | Design by{" "}
            <a
              href="https://theqbitlabs.com"
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-primary-foreground transition-colors whitespace-nowrap"
            >
              The Qbitlabs
            </a>
          </p>
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-primary-foreground/80">
            <span>FSSAI Lic. #{settings.fssai_number}</span>
            <span>•</span>
            <span>GSTIN: {settings.gstin}</span>
            <span>•</span>
            <span>100% Pure &amp; Plant-Based</span>
            <span>•</span>
            <span>Made in India 🇮🇳</span>
            <span>•</span>
            <button
              type="button"
              onClick={openCookiePreferences}
              className="underline hover:text-primary-foreground transition-colors"
            >
              Privacy &amp; Analytics
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
