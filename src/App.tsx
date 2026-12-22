import { lazy, Suspense, useEffect, useState } from "react";
import { MotionConfig } from "framer-motion";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, useLocation, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { CartProvider } from "@/contexts/CartContext";
import { WishlistProvider } from "@/contexts/WishlistContext";
import { NotificationsProvider } from "@/contexts/NotificationsContext";
import ChatWidget from "@/components/ChatWidget";
import ConsentBanner from "@/components/ConsentBanner";
import RouteTracker from "@/components/RouteTracker";
import MobileBottomNav from "@/components/MobileBottomNav";
import ErrorBoundary from "@/components/ErrorBoundary";
import { getFeatureFlags } from "@/lib/featureFlags";
import { useStoreSettings } from "@/hooks/useStoreSettings";
import { supabase } from "@/integrations/supabase/client";
import { Leaf, Mail, Phone } from "lucide-react";

// Eager import for home landing page
import Index from "./pages/Index";

// Lazy imports for pages
const Shop = lazy(() => import("./pages/Shop"));
const Bundles = lazy(() => import("./pages/Bundles"));
const BundleDetail = lazy(() => import("./pages/BundleDetail"));
const ProductDetail = lazy(() => import("./pages/ProductDetail"));
const Cart = lazy(() => import("./pages/Cart"));
const Auth = lazy(() => import("./pages/Auth"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Account = lazy(() => import("./pages/Account"));
const About = lazy(() => import("./pages/About"));
const Blog = lazy(() => import("./pages/Blog"));
const BlogPost = lazy(() => import("./pages/BlogPost"));
const FAQ = lazy(() => import("./pages/FAQ"));
const Contact = lazy(() => import("./pages/Contact"));
const Unsubscribe = lazy(() => import("./pages/Unsubscribe"));
const Wishlist = lazy(() => import("./pages/Wishlist"));
const CheckoutSuccess = lazy(() => import("./pages/CheckoutSuccess"));
const CheckoutCancel = lazy(() => import("./pages/CheckoutCancel"));
const ReferralProgram = lazy(() => import("./pages/ReferralProgram"));
const LoyaltyPoints = lazy(() => import("./pages/LoyaltyPoints"));
const TrackOrder = lazy(() => import("./pages/TrackOrder"));
const Quiz = lazy(() => import("./pages/Quiz"));
const ShippingPolicy = lazy(() => import("./pages/ShippingPolicy"));
const ReturnRefundPolicy = lazy(() => import("./pages/ReturnRefundPolicy"));
const TermsConditions = lazy(() => import("./pages/TermsConditions"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const NotFound = lazy(() => import("./pages/NotFound"));

// Lazy imports for admin pages
const AdminLayout = lazy(() => import("./components/admin/AdminLayout"));
const AdminDashboard = lazy(() => import("./pages/admin/AdminDashboard"));
const AdminProducts = lazy(() => import("./pages/admin/AdminProducts"));
const AdminOrders = lazy(() => import("./pages/admin/AdminOrders"));
const AdminBlog = lazy(() => import("./pages/admin/AdminBlog"));
const AdminFAQs = lazy(() => import("./pages/admin/AdminFAQs"));
const AdminReviews = lazy(() => import("./pages/admin/AdminReviews"));
const AdminCoupons = lazy(() => import("./pages/admin/AdminCoupons"));
const AdminBanners = lazy(() => import("./pages/admin/AdminBanners"));
const AdminAnnouncements = lazy(() => import("./pages/admin/AdminAnnouncements"));
const AdminCustomers = lazy(() => import("./pages/admin/AdminCustomers"));
const AdminTestimonials = lazy(() => import("./pages/admin/AdminTestimonials"));
const AdminInventory = lazy(() => import("./pages/admin/AdminInventory"));
const AdminSettings = lazy(() => import("./pages/admin/AdminSettings"));
const AdminActivity = lazy(() => import("./pages/admin/AdminActivity"));
const AdminAnalytics = lazy(() => import("./pages/admin/AdminAnalytics"));
const AdminUsers = lazy(() => import("./pages/admin/AdminUsers"));
const AdminLogin = lazy(() => import("./pages/admin/AdminLogin"));
const AdminBundles = lazy(() => import("./pages/admin/AdminBundles"));
const AdminAbandonedCarts = lazy(() => import("./pages/admin/AdminAbandonedCarts"));
const AdminLoyalty = lazy(() => import("./pages/admin/AdminLoyalty"));
const AdminReferrals = lazy(() => import("./pages/admin/AdminReferrals"));
const AdminCategories = lazy(() => import("./pages/admin/AdminCategories"));
const AdminHealthConcerns = lazy(() => import("./pages/admin/AdminHealthConcerns"));
const AdminPincodes = lazy(() => import("./pages/admin/AdminPincodes"));
const AdminInquiries = lazy(() => import("./pages/admin/AdminInquiries"));
const AdminDeliveries = lazy(() => import("./pages/admin/AdminDeliveries"));
const AdminSubscriptions = lazy(() => import("./pages/admin/AdminSubscriptions"));
const AdminMedia = lazy(() => import("./pages/admin/AdminMedia"));
const AdminFeatureControls = lazy(() => import("./pages/admin/AdminFeatureControls"));
const AdminNavigation = lazy(() => import("./pages/admin/AdminNavigation"));
const AdminNewsletter = lazy(() => import("./pages/admin/AdminNewsletter"));
const AdminQuiz = lazy(() => import("./pages/admin/AdminQuiz"));
const AdminMarketing = lazy(() => import("./pages/admin/AdminMarketing"));

const queryClient = new QueryClient();

const PageLoader = () => (
  <div className="min-h-[60vh] flex items-center justify-center bg-background">
    <div className="animate-pulse text-muted-foreground font-medium text-sm">Loading...</div>
  </div>
);

const MAINTENANCE_EXEMPT_PREFIXES = [
  "/admin",
  "/auth",
  "/forgot-password",
  "/reset-password",
  "/privacy-policy",
  "/terms-conditions",
  "/shipping-policy",
  "/return-policy",
];

const StorefrontShell = () => {
  const { settings } = useStoreSettings();
  const { user } = useAuth();
  const location = useLocation();
  const [isStaff, setIsStaff] = useState(false);

  // Hydrate runtime feature flags on startup so sync checks match live CMS toggles
  useEffect(() => {
    getFeatureFlags().catch(() => {});
  }, []);

  const isExemptRoute = MAINTENANCE_EXEMPT_PREFIXES.some((prefix) =>
    location.pathname.startsWith(prefix)
  );

  useEffect(() => {
    if (!settings.maintenance_mode || !user?.id) {
      setIsStaff(false);
      return;
    }
    let mounted = true;
    supabase.rpc("has_cms_access", { _user_id: user.id }).then(({ data, error }) => {
      if (mounted) setIsStaff(!error && Boolean(data));
    });
    return () => {
      mounted = false;
    };
  }, [settings.maintenance_mode, user?.id]);

  if (settings.maintenance_mode && !isExemptRoute && !isStaff) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-background px-6 text-center">
        <div className="max-w-md space-y-5 p-8 rounded-2xl border border-border bg-card shadow-sm">
          <div className="w-14 h-14 rounded-full bg-primary/10 text-primary mx-auto flex items-center justify-center">
            <Leaf size={28} />
          </div>
          <h1 className="text-2xl font-heading font-bold text-foreground">
            {settings.store_name} Is Undergoing Scheduled Maintenance
          </h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            We are refreshing our shelves and wellness experience. We will be back online shortly.
          </p>
          <div className="pt-2 space-y-2 text-xs text-muted-foreground border-t border-border">
            <p className="flex items-center justify-center gap-2">
              <Mail size={14} className="text-primary" />
              <a href={`mailto:${settings.contact_email}`} className="hover:underline">
                {settings.contact_email}
              </a>
            </p>
            <p className="flex items-center justify-center gap-2">
              <Phone size={14} className="text-primary" />
              <span>{settings.support_phone}</span>
            </p>
          </div>
        </div>
      </main>
    );
  }

  return (
    <>
      {settings.maintenance_mode && isStaff && !isExemptRoute && (
        <div className="bg-amber-700 text-white text-xs text-center py-1.5 px-4 font-medium">
          Storefront Maintenance Mode is ON (visible to CMS staff only)
        </div>
      )}
      <RouteTracker />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<Index />} />
          <Route path="/shop" element={<Shop />} />
          <Route path="/bundles" element={<Bundles />} />
          <Route path="/bundles/:slug" element={<BundleDetail />} />
          <Route path="/combos" element={<Navigate to="/bundles" replace />} />
          <Route path="/product/:slug" element={<ProductDetail />} />
          <Route path="/cart" element={<Cart />} />
          <Route path="/wishlist" element={<Wishlist />} />
          <Route path="/auth" element={<Auth />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/account" element={<Account />} />
          <Route path="/about" element={<About />} />
          <Route path="/blog" element={<Blog />} />
          <Route path="/blogs" element={<Navigate to="/blog" replace />} />
          <Route path="/blog/:slug" element={<BlogPost />} />
          <Route path="/faq" element={<FAQ />} />
          <Route path="/faqs" element={<Navigate to="/faq" replace />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/unsubscribe" element={<Unsubscribe />} />
          <Route path="/checkout/success" element={<CheckoutSuccess />} />
          <Route path="/checkout/cancel" element={<CheckoutCancel />} />
          <Route path="/referral" element={<ReferralProgram />} />
          <Route path="/loyalty" element={<LoyaltyPoints />} />
          <Route path="/track" element={<TrackOrder />} />
          <Route path="/track/:orderId" element={<TrackOrder />} />
          <Route path="/quiz" element={<Quiz />} />
          <Route path="/shipping-policy" element={<ShippingPolicy />} />
          <Route path="/return-policy" element={<ReturnRefundPolicy />} />
          <Route path="/privacy-policy" element={<PrivacyPolicy />} />
          <Route path="/terms-conditions" element={<TermsConditions />} />
          <Route path="/admin/login" element={<AdminLogin />} />
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<AdminDashboard />} />
            <Route path="dashboard" element={<AdminDashboard />} />
            <Route path="products" element={<AdminProducts />} />
            <Route path="orders" element={<AdminOrders />} />
            <Route path="deliveries" element={<AdminDeliveries />} />
            <Route path="blog" element={<AdminBlog />} />
            <Route path="faqs" element={<AdminFAQs />} />
            <Route path="reviews" element={<AdminReviews />} />
            <Route path="coupons" element={<AdminCoupons />} />
            <Route path="banners" element={<AdminBanners />} />
            <Route path="announcements" element={<AdminAnnouncements />} />
            <Route path="navigation" element={<AdminNavigation />} />
            <Route path="newsletter" element={<AdminNewsletter />} />
            <Route path="quiz" element={<AdminQuiz />} />
            <Route path="customers" element={<AdminCustomers />} />
            <Route path="testimonials" element={<AdminTestimonials />} />
            <Route path="inventory" element={<AdminInventory />} />
            <Route path="settings" element={<AdminSettings />} />
            <Route path="settings/features" element={<AdminFeatureControls />} />
            <Route path="activity" element={<AdminActivity />} />
            <Route path="analytics" element={<AdminAnalytics />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="bundles" element={<AdminBundles />} />
            <Route path="abandoned-carts" element={<AdminAbandonedCarts />} />
            <Route path="loyalty" element={<AdminLoyalty />} />
            <Route path="referrals" element={<AdminReferrals />} />
            <Route path="categories" element={<AdminCategories />} />
            <Route path="health-concerns" element={<AdminHealthConcerns />} />
            <Route path="pincodes" element={<AdminPincodes />} />
            <Route path="inquiries" element={<AdminInquiries />} />
            <Route path="subscriptions" element={<AdminSubscriptions />} />
            <Route path="media" element={<AdminMedia />} />
            <Route path="marketing" element={<AdminMarketing />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
      <MobileBottomNav />
      <ConsentBanner />
      <ChatWidget />
    </>
  );
};

const App = () => (
  <MotionConfig reducedMotion="user">
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <CartProvider>
        <WishlistProvider>
          <NotificationsProvider>
            <TooltipProvider>
              <Toaster />
              <Sonner />
              <BrowserRouter>
                <ErrorBoundary scope="storefront">
                  <StorefrontShell />
                </ErrorBoundary>
              </BrowserRouter>
            </TooltipProvider>
          </NotificationsProvider>
        </WishlistProvider>
      </CartProvider>
    </AuthProvider>
  </QueryClientProvider>
  </MotionConfig>
);

export default App;
