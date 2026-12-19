import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { useStoreSettings } from "@/hooks/useStoreSettings";
import { sanitizeHtml } from "@/lib/sanitizeHtml";
import { SEOHead } from "@/components/SEOHead";

const ReturnRefundPolicy = () => {
  const { settings } = useStoreSettings();
  const formattedDate = settings.return_policy_effective_date
    ? new Date(settings.return_policy_effective_date).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : settings.return_policy_effective_date;

  return (
    <div className="min-h-screen bg-background">
      <SEOHead
        title={settings.return_policy_title || "Return & Replacement Policy"}
        description={settings.return_policy_summary}
        canonicalUrl="https://www.leafandkernel.com/return-policy"
      />
      <Header />
      <main className="container max-w-3xl py-12 md:py-16 prose prose-neutral prose-headings:font-heading prose-headings:text-foreground prose-p:text-muted-foreground prose-li:text-muted-foreground prose-strong:text-foreground">
        <h1 className="text-3xl md:text-4xl font-heading font-bold text-foreground">
          {settings.return_policy_title}
        </h1>
        {formattedDate && (
          <p className="text-sm text-muted-foreground">Effective Date: {formattedDate}</p>
        )}
        <p>
          At <strong>UVEDIQ</strong>, a brand owned by <strong>{settings.store_name} Superfoods Company</strong>, we are committed to delivering high-quality products. If there is an issue with your order, we&apos;re here to help.
        </p>

        <div
          className="prose prose-neutral max-w-none"
          dangerouslySetInnerHTML={{ __html: sanitizeHtml(settings.return_policy_html) }}
        />

        <h2>Contact Us</h2>
        <p>
          <strong>{settings.store_name.toUpperCase()} SUPERFOODS COMPANY</strong> (Brand: UVEDIQ)<br />
          <strong>Registered Office:</strong> {settings.business_address}<br />
          <strong>GSTIN:</strong> {settings.gstin} · <strong>FSSAI:</strong> {settings.fssai_number}<br />
          <strong>Customer Care:</strong>{" "}
          <a href={`mailto:${settings.contact_email}`}>{settings.contact_email}</a> | {settings.support_phone}<br />
          <strong>Business Hours:</strong> Monday to Saturday, 10:00 AM – 6:00 PM (IST)
        </p>
      </main>
      <Footer />
    </div>
  );
};

export default ReturnRefundPolicy;
