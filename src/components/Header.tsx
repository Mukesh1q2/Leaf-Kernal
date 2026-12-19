import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { Search, ShoppingBag, User, ChevronDown, Shield, Sparkles, Heart } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useCart } from "@/contexts/CartContext";
import { useWishlist } from "@/contexts/WishlistContext";
import { supabase } from "@/integrations/supabase/client";
import SearchDialog from "@/components/SearchDialog";
import NotificationBell from "@/components/NotificationBell";
import { useLoyaltyBalance } from "@/lib/loyalty";
import uvediqLogo from "@/assets/uvediq-logo.png";
import StorefrontPromoStrip from "@/components/StorefrontPromoStrip";
import { hasAnyCmsRole } from "@/lib/cmsRoles";
import { useStoreSettings } from "@/hooks/useStoreSettings";
import {
  buildHeaderNavigation,
  fetchStorefrontNavigation,
  type NavigationItemRecord,
} from "@/lib/navigation";

const Header = () => {
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [hasCmsAccess, setHasCmsAccess] = useState(false);
  const [categories, setCategories] = useState<{ slug: string; name: string }[]>([]);
  const [cmsNavItems, setCmsNavItems] = useState<NavigationItemRecord[]>([]);
  const { user } = useAuth();
  const { settings } = useStoreSettings();
  const { itemCount } = useCart();
  const { itemCount: wishlistCount } = useWishlist();
  const { balance: loyaltyBalance } = useLoyaltyBalance();

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setSearchOpen((o) => !o);
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  useEffect(() => {
    if (!user?.id) {
      setHasCmsAccess(false);
      return;
    }
    let active = true;
    supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .then(({ data }) => {
        if (!active) return;
        const roles = (data || []).map((r: any) => r.role);
        setHasCmsAccess(hasAnyCmsRole(roles));
      });
    return () => {
      active = false;
    };
  }, [user?.id]);

  useEffect(() => {
    let active = true;
    Promise.all([
      supabase.from("categories").select("slug,name").eq("is_active", true).order("sort_order"),
      fetchStorefrontNavigation(),
    ]).then(([catRes, navRows]) => {
      if (!active) return;
      setCategories((catRes.data || []).filter((c: any) => c.slug !== "bundles"));
      setCmsNavItems(navRows);
    });
    return () => {
      active = false;
    };
  }, []);

  const navLinks = buildHeaderNavigation(cmsNavItems, categories, settings.quiz_enabled);

  const renderLinkItem = (
    item: { label: string; href: string; isExternal?: boolean; openInNewTab?: boolean },
    className: string,
    onClick?: () => void
  ) => {
    if (item.isExternal || /^https?:\/\//i.test(item.href)) {
      return (
        <a
          href={item.href}
          target={item.openInNewTab ? "_blank" : undefined}
          rel={item.openInNewTab ? "noopener noreferrer" : undefined}
          onClick={onClick}
          className={className}
        >
          {item.label}
        </a>
      );
    }
    return (
      <Link to={item.href} onClick={onClick} className={className}>
        {item.label}
      </Link>
    );
  };

  return (
    <>
      <header className="sticky top-0 z-50 bg-background/95 backdrop-blur-md border-b border-border">
        <StorefrontPromoStrip />

        <div className="container flex h-16 items-center justify-between gap-2 py-1.5 md:h-24 md:py-2">
          <Link to="/" className="flex shrink-0 items-center gap-3 py-1" aria-label="UVEDIQ Home">
            <img
              src={uvediqLogo}
              alt="UVEDIQ"
              className="h-11 w-auto object-contain drop-shadow-sm md:h-20"
            />
          </Link>

          <nav aria-label="Main navigation" className="hidden lg:flex items-center gap-1">
            {navLinks.map((link) => (
              <div
                key={link.id}
                className="relative group flex items-center"
                onMouseEnter={() => link.children && setOpenDropdown(link.id)}
                onMouseLeave={() => setOpenDropdown(null)}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setOpenDropdown(null);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setOpenDropdown(null);
                }}
              >
                {renderLinkItem(
                  link,
                  "px-2.5 py-2 text-sm font-medium text-foreground hover:text-secondary transition-colors flex items-center gap-1"
                )}
                {link.children && (
                  <button
                    type="button"
                    aria-label={`Toggle ${link.label} submenu`}
                    aria-expanded={openDropdown === link.id}
                    aria-haspopup="true"
                    onClick={() => setOpenDropdown((cur) => (cur === link.id ? null : link.id))}
                    className="p-1 text-foreground/70 hover:text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
                  >
                    <ChevronDown size={14} />
                  </button>
                )}
                {link.children && openDropdown === link.id && (
                  <div className="absolute top-full left-0 bg-background border border-border rounded-lg shadow-lg py-2 min-w-[200px] animate-fade-in-up z-50">
                    {link.children.map((child) => (
                      <div key={child.id}>
                        {renderLinkItem(
                          child,
                          "block px-4 py-2 text-sm text-foreground hover:bg-muted hover:text-secondary transition-colors",
                          () => setOpenDropdown(null)
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-0.5 md:gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted hover:text-secondary"
              aria-label="Search products"
            >
              <Search size={20} />
            </button>
            <div className="hidden lg:block"><NotificationBell /></div>
            {user && loyaltyBalance > 0 && (
              <Link
                to="/loyalty"
                className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-secondary/10 hover:bg-secondary/20 transition-colors text-xs font-semibold text-secondary"
                title="Loyalty points"
              >
                <Sparkles size={12} />
                {loyaltyBalance}
              </Link>
            )}
            {hasCmsAccess && (
              <Link
                to="/admin"
                className="hidden min-w-[44px] min-h-[44px] items-center justify-center text-secondary transition-colors hover:text-primary lg:flex"
                aria-label="Admin"
                title="Admin Dashboard"
              >
                <Shield size={20} />
              </Link>
            )}
            <Link
              to="/wishlist"
              className="relative hidden min-w-[44px] min-h-[44px] items-center justify-center text-foreground transition-colors hover:text-secondary lg:flex"
              aria-label="Wishlist"
            >
              <Heart size={20} />
              {wishlistCount > 0 && (
                <span className="absolute top-1 right-1 bg-secondary text-secondary-foreground text-[10px] font-bold rounded-full w-4 h-4 flex items-center justify-center">
                  {wishlistCount}
                </span>
              )}
            </Link>
            <Link
              to={user ? "/account" : "/auth"}
              className="hidden min-w-[44px] min-h-[44px] items-center justify-center text-foreground transition-colors hover:text-secondary lg:flex"
              aria-label="Account"
            >
              <User size={20} />
            </Link>
            <Link
              to="/cart"
              className="relative min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted hover:text-secondary"
              aria-label={`Cart${itemCount ? `, ${itemCount} items` : ""}`}
            >
              <ShoppingBag size={20} />
              {itemCount > 0 && (
                <span className="absolute top-1 right-1 bg-secondary text-secondary-foreground text-[10px] font-bold rounded-full w-4 h-4 flex items-center justify-center">
                  {itemCount}
                </span>
              )}
            </Link>
          </div>
        </div>
      </header>
      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
    </>
  );
};

export default Header;
