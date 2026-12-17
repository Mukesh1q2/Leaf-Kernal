import { useCallback, useState } from "react";
import Header from "@/components/Header";
import HeroSection from "@/components/HeroSection";
import HealthConcerns from "@/components/HealthConcerns";
import BestSellers from "@/components/BestSellers";
import StatsSection from "@/components/StatsSection";
import BrandCommitments from "@/components/BrandCommitments";
import Testimonials from "@/components/Testimonials";
import Newsletter from "@/components/Newsletter";
import Footer from "@/components/Footer";
import WhatsAppButton from "@/components/WhatsAppButton";
import { TrendingProducts, RecommendedForYou } from "@/components/RecommendationWidgets";
import { SEOHead } from "@/components/SEOHead";
import { generateOrganizationSchema } from "@/lib/seo";
import { useStoreSettings } from "@/hooks/useStoreSettings";

const Index = () => {
  const { settings } = useStoreSettings();
  const [bestSellerIds, setBestSellerIds] = useState<string[]>([]);
  const [recommendedIds, setRecommendedIds] = useState<string[]>([]);

  const handleBestSellerIds = useCallback((ids: string[]) => {
    setBestSellerIds((prev) => (prev.join(",") === ids.join(",") ? prev : ids));
  }, []);

  const handleRecommendedIds = useCallback((ids: string[]) => {
    setRecommendedIds((prev) => (prev.join(",") === ids.join(",") ? prev : ids));
  }, []);

  const trendingExcludeIds = Array.from(new Set([...bestSellerIds, ...recommendedIds]));

  return (
    <div className="min-h-screen bg-background">
      <SEOHead
        title="Plant-Powered Superfoods & Ayurvedic Wellness"
        description={settings.seo_default_description}
        url="https://www.leafandkernel.com/"
        jsonLd={generateOrganizationSchema(settings)}
      />
      <Header />
      <main>
        <HeroSection />
        <HealthConcerns />
        <BestSellers onLoadedIds={handleBestSellerIds} />
        <RecommendedForYou excludeIds={bestSellerIds} onLoadedIds={handleRecommendedIds} />
        <TrendingProducts excludeIds={trendingExcludeIds} />
        <StatsSection />
        <BrandCommitments />
        <Testimonials />
        <Newsletter />
      </main>
      <Footer />
      <WhatsAppButton />
    </div>
  );
};

export default Index;
