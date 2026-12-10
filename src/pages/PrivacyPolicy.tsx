import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { SEOHead } from "@/components/SEOHead";
import { useStoreSettings } from "@/hooks/useStoreSettings";

const PrivacyPolicy = () => {
  const { settings } = useStoreSettings();

  return (
    <div className="min-h-screen bg-background">
      <SEOHead
        title="Privacy Policy"
        description={`Learn how ${settings.store_name} collects, uses, and safeguards your personal data under Indian DPDP guidelines.`}
      />
      <Header />
      <main className="container max-w-3xl py-12 md:py-16 prose prose-neutral prose-headings:font-heading prose-headings:text-foreground prose-p:text-muted-foreground prose-li:text-muted-foreground prose-strong:text-foreground">
        <h1 className="text-3xl md:text-4xl font-heading font-bold text-foreground">Privacy Policy</h1>
        <p className="text-sm text-muted-foreground">Last Updated: December 10, 2026</p>
        <p>
          At <strong>UVEDIQ</strong>, a brand operated by <strong>{settings.store_name} Superfoods Company</strong>,
          we respect your privacy and are committed to safeguarding your personal data in accordance with the
          Digital Personal Data Protection Act (DPDP), 2023 and applicable Indian law.
        </p>

        <h2>1. Information We Collect</h2>
        <ul>
          <li><strong>Account &amp; Identity Data:</strong> Full name, email address, and mobile number when you register or place an order.</li>
          <li><strong>Delivery Information:</strong> Shipping addresses, PIN codes, and order tracking preferences required to fulfill deliveries.</li>
          <li><strong>Payment Information:</strong> Payments are processed securely via Razorpay. We never store your full card numbers, CVV, UPI PIN, or net-banking credentials.</li>
          <li><strong>Order &amp; Preference Data:</strong> Purchase history, wishlist items, wellness quiz responses, and optional newsletter/marketing preferences.</li>
        </ul>

        <h2>2. How We Use Your Data</h2>
        <ul>
          <li>To process payments, pack orders, book courier deliveries, and send order confirmation &amp; tracking updates.</li>
          <li>To provide customer support and manage refunds or replacements.</li>
          <li>To calculate loyalty points and referral rewards when enabled.</li>
          <li>To prevent fraud, enforce security, and comply with GST invoicing and tax laws.</li>
        </ul>

        <h2>3. Data Sharing &amp; Third-Party Processors</h2>
        <p>We only share necessary data with trusted partners strictly to operate the store:</p>
        <ul>
          <li><strong>Payment Gateway (Razorpay):</strong> Payment authentication and settlement.</li>
          <li><strong>Logistics &amp; Courier Partners (e.g., Bigship / Delhivery / Bluedart):</strong> Recipient name, address, phone number, and AWB tracking.</li>
          <li><strong>Cloud &amp; Email Infrastructure:</strong> Encrypted hosting, database storage, and transactional email delivery.</li>
        </ul>

        <h2>4. Cookies &amp; Essential Analytics</h2>
        <p>
          We use essential browser storage and cookies to preserve your shopping bag, login session, and essential
          storefront preferences. You can control cookies via your browser settings.
        </p>

        <h2>5. Your Rights &amp; Data Deletion</h2>
        <p>
          You may update your profile and saved addresses anytime from your <strong>Account</strong> page, unsubscribe
          from marketing emails in one click, or permanently delete your account from <strong>Account → Danger Zone</strong>.
        </p>

        <h2>6. Contact Grievance Officer</h2>
        <ul>
          <li><strong>Brand / Entity:</strong> {settings.store_name} Superfoods Company (UVEDIQ)</li>
          <li><strong>Email:</strong> {settings.contact_email}</li>
          <li><strong>Phone:</strong> {settings.support_phone}</li>
          <li><strong>Address:</strong> {settings.business_address}</li>
        </ul>
      </main>
      <Footer />
    </div>
  );
};

export default PrivacyPolicy;
