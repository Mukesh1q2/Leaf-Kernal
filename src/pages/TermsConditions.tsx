import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { useStoreSettings } from "@/hooks/useStoreSettings";

const TermsConditions = () => {
  const { settings } = useStoreSettings();

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container max-w-3xl py-12 md:py-16 prose prose-neutral prose-headings:font-heading prose-headings:text-foreground prose-p:text-muted-foreground prose-li:text-muted-foreground prose-strong:text-foreground">
        <h1 className="text-3xl md:text-4xl font-heading font-bold text-foreground">Terms &amp; Conditions</h1>
        <p className="text-sm text-muted-foreground">
          Last Updated:{" "}
          {settings.terms_effective_date
            ? new Date(settings.terms_effective_date).toLocaleDateString("en-IN", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })
            : "December 22, 2026"}
        </p>
        <p>Welcome to <strong>UVEDIQ</strong>, a brand owned by <strong>{settings.store_name} Superfoods Company</strong>. By accessing or using our website, you agree to the following Terms &amp; Conditions. Please read them carefully.</p>

        <h2>1. General Information</h2>
        <p>This website is operated by {settings.store_name} Superfoods Company under the brand name UVEDIQ. Throughout the site, the terms "we", "us", "our" and "UVEDIQ" refer to {settings.store_name} Superfoods Company.</p>

        <h2>2. Use of the Website</h2>
        <ul>
          <li>You must be at least 18 years old, or accessing the site under the supervision of a parent or legal guardian.</li>
          <li>You agree to use this website for lawful purposes only.</li>
          <li>You will not misuse, disrupt, or attempt to gain unauthorised access to any part of the website.</li>
        </ul>

        <h2>3. Products &amp; Descriptions</h2>
        <ul>
          <li>UVEDIQ offers Ayurvedic and wellness-based products.</li>
          <li>Product images are for illustration purposes only; actual packaging may vary slightly.</li>
          <li>Ingredients, benefits, and usage instructions are provided based on traditional and general information.</li>
          <li>Results may vary from person to person.</li>
        </ul>

        <h2>4. Health Disclaimer</h2>
        <p>Our products are not intended to diagnose, treat, cure, or prevent any disease. Always consult a qualified healthcare professional before starting any new supplement, especially if you are pregnant, nursing, on medication, or have a medical condition.</p>

        <h2>5. Pricing &amp; Payment</h2>
        <ul>
          <li>All prices are listed in Indian Rupees (INR) and are inclusive of applicable taxes unless stated otherwise.</li>
          <li>UVEDIQ reserves the right to modify prices, offers, and product availability without prior notice.</li>
          <li>Payments are processed through secure third-party gateways.</li>
        </ul>

        <h2>6. Orders &amp; Acceptance</h2>
        <p>Placing an order is an offer to purchase. UVEDIQ reserves the right to accept, decline, or cancel any order due to unavailability, pricing errors, suspicious activity, or issues in verifying shipping details. If cancelled after payment, a full refund will be issued.</p>

        <h2>7. Shipping &amp; Delivery</h2>
        <p>Please refer to our Shipping Policy for complete details on order processing, delivery timelines, and shipping conditions.</p>

        <h2>8. Return, Replacement &amp; Refunds</h2>
        <p>Please refer to our Return &amp; Replacement Policy for eligibility, conditions, and the return process.</p>

        <h2>9. Intellectual Property</h2>
        <p>All content on this website — including logos, product names, images, text, graphics, and design — is the property of UVEDIQ / {settings.store_name} Superfoods Company and is protected under applicable intellectual property laws. Unauthorised use, reproduction, or distribution is strictly prohibited.</p>

        <h2>10. User-Generated Content</h2>
        <p>If you submit reviews, comments, or feedback, you grant UVEDIQ a non-exclusive, royalty-free right to use, display, and reproduce that content. We reserve the right to remove any content deemed inappropriate.</p>

        <h2>11. Limitation of Liability</h2>
        <p>UVEDIQ shall not be held liable for any indirect, incidental, or consequential damages arising from the use or misuse of our products or website, delays in delivery caused by third parties, or reactions caused by ingredients you may be sensitive or allergic to.</p>

        <h2>12. Third-Party Links</h2>
        <p>Our website may contain links to third-party websites. UVEDIQ is not responsible for the content, policies, or practices of such external sites.</p>

        <h2>13. Privacy</h2>
        <p>Your use of our website is also governed by our Privacy Policy, which explains how we collect, use, and protect your personal information.</p>

        <h2>14. Changes to Terms</h2>
        <p>UVEDIQ reserves the right to update or modify these Terms &amp; Conditions at any time. Changes will be effective immediately upon posting.</p>

        <h2>15. Governing Law</h2>
        <p>These Terms &amp; Conditions shall be governed by and interpreted in accordance with the laws of India. Any disputes shall be subject to the exclusive jurisdiction of the appropriate courts in India.</p>

        <h2>16. Contact Us &amp; Grievance Redressal</h2>
        <p>
          <strong>{settings.store_name.toUpperCase()} SUPERFOODS COMPANY</strong> (Brand: UVEDIQ)<br />
          <strong>Registered Office:</strong> {settings.business_address}<br />
          <strong>GSTIN:</strong> {settings.gstin} · <strong>FSSAI License:</strong> {settings.fssai_number}<br />
          <strong>Customer Care:</strong> <a href={`mailto:${settings.contact_email}`}>{settings.contact_email}</a><br />
          <strong>Support Phone:</strong> {settings.support_phone}<br />
          <strong>Business Hours:</strong> Monday to Saturday, 10:00 AM – 6:00 PM (IST)
        </p>
      </main>
      <Footer />
    </div>
  );
};

export default TermsConditions;