import { useState } from "react";
import { Link } from "react-router-dom";
import { Mail, Phone, MapPin, Send, Loader2, ShoppingBag, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { SEOHead } from "@/components/SEOHead";
import { useStoreSettings } from "@/hooks/useStoreSettings";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+]?[\d\s().-]{7,}$/;

const Contact = () => {
  const { settings } = useStoreSettings();
  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    subject: "",
    message: "",
    website: "", // honeypot
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<{ referenceId?: string; emailStatus?: string } | null>(null);

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = "Name is required.";
    if (!form.email.trim()) e.email = "Email is required.";
    else if (!EMAIL_RE.test(form.email)) e.email = "Enter a valid email.";
    if (form.phone && !PHONE_RE.test(form.phone)) e.phone = "Enter a valid phone number.";
    if (!form.subject.trim()) e.subject = "Subject is required.";
    if (!form.message.trim()) e.message = "Message is required.";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    setSubmitting(true);

    try {
      const { data, error } = await supabase.functions.invoke("submit-contact-inquiry", {
        body: {
          name: form.name.trim(),
          email: form.email.trim(),
          phone: form.phone.trim(),
          subject: form.subject.trim(),
          message: form.message.trim(),
          website: form.website,
        },
      });

      if (error || !data?.ok) {
        let serverError = data?.error;
        if (!serverError && (error as any)?.context && typeof (error as any).context.json === "function") {
          try {
            const payload = await (error as any).context.json();
            serverError = payload?.error;
          } catch {
            // Fall through to error.message
          }
        }
        throw new Error(serverError || error?.message || "Could not send message.");
      }

      if (data.emailStatus === "sent") {
        toast.success("Message sent! Check your email for confirmation.");
      } else {
        toast.warning(
          "Inquiry saved, though automated email confirmation is delayed. You can also reach us on WhatsApp."
        );
      }
      setForm({ name: "", email: "", phone: "", subject: "", message: "", website: "" });
      setSubmitted({
        referenceId: data.id ? String(data.id).slice(0, 8).toUpperCase() : undefined,
        emailStatus: data.emailStatus,
      });
    } catch (err: any) {
      toast.error(err?.message || "Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const fieldClass = (key: string) =>
    `w-full px-4 py-3 rounded-lg border bg-background text-foreground focus:outline-none focus:ring-2 ${
      errors[key] ? "border-destructive focus:ring-destructive/40" : "border-border focus:ring-secondary/50"
    }`;

  return (
    <div className="min-h-screen bg-background">
      <SEOHead
        title="Contact Customer Care"
        description="Get in touch with the Leaf & Kernel customer wellness team for product questions, order support, and wholesale inquiries."
        url="https://leafandkernel.com/contact"
      />
      <Header />
      <main>
        <div className="bg-primary py-12 text-center">
          <h1 className="text-3xl md:text-4xl font-heading font-bold text-primary-foreground">Contact Us</h1>
          <p className="text-primary-foreground/70 mt-2">We'd love to hear from you</p>
        </div>
        <div className="container py-12">
          <div className="grid md:grid-cols-2 gap-12 max-w-5xl mx-auto">
            <div>
              <h2 className="text-2xl font-heading font-bold text-foreground mb-6">Get in Touch</h2>
              <div className="space-y-6">
                <div className="flex gap-4">
                  <Mail size={24} className="text-secondary shrink-0 mt-1" />
                  <div>
                    <h3 className="font-semibold text-foreground">Email</h3>
                    <p className="text-muted-foreground">
                      <a href={`mailto:${settings.contact_email}`} className="hover:text-secondary transition-colors">
                        {settings.contact_email}
                      </a>
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">Response within 24 hours</p>
                  </div>
                </div>
                <div className="flex gap-4">
                  <Phone size={24} className="text-secondary shrink-0 mt-1" />
                  <div>
                    <h3 className="font-semibold text-foreground">Phone &amp; WhatsApp</h3>
                    <p className="text-muted-foreground flex flex-col sm:flex-row sm:gap-3">
                      <a href={`tel:${settings.support_phone}`} className="hover:text-secondary transition-colors">
                        {settings.support_phone}
                      </a>
                      <a
                        href={`https://wa.me/${settings.whatsapp_number}?text=Hi!%20I%20have%20a%20question%20about%20UVEDIQ%20products.`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-secondary font-medium hover:underline inline-flex items-center gap-1"
                      >
                        Chat on WhatsApp →
                      </a>
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">Mon–Sat, 10:00 AM – 6:00 PM IST</p>
                  </div>
                </div>
                <div className="flex gap-4">
                  <MapPin size={24} className="text-secondary shrink-0 mt-1" />
                  <div>
                    <h3 className="font-semibold text-foreground">Registered Office</h3>
                    <p className="text-muted-foreground text-sm leading-relaxed">
                      {settings.store_name.toUpperCase()}
                      <br />
                      {settings.business_address}
                    </p>
                    <div className="mt-2 pt-2 border-t border-border/60 text-xs text-muted-foreground space-y-0.5">
                      <p>
                        <strong>GSTIN:</strong> {settings.gstin}
                      </p>
                      <p>
                        <strong>FSSAI License:</strong> {settings.fssai_number}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {submitted ? (
              <div className="border border-secondary/30 bg-secondary/5 rounded-2xl p-8 text-center flex flex-col items-center">
                <CheckCircle2 size={48} className="text-secondary mb-3" />
                <h3 className="text-xl font-heading font-bold text-foreground">Inquiry Saved!</h3>
                <p className="text-muted-foreground mt-1">
                  Thank you — we'll respond to your inquiry within 24 hours.
                </p>
                {submitted.referenceId && (
                  <p className="text-xs font-mono text-muted-foreground mt-2">
                    Reference ID: {submitted.referenceId}
                  </p>
                )}
                {submitted.emailStatus === "sent" ? (
                  <p className="text-xs text-secondary mt-1">Confirmation email dispatched.</p>
                ) : submitted.emailStatus === "partial" ? (
                  <p className="text-xs text-amber-700 mt-2 max-w-md">
                    Your inquiry is logged with support, though confirmation email delivery was partial. Keep your reference ID or{" "}
                    <a
                      href={`https://wa.me/${settings.whatsapp_number}?text=${encodeURIComponent(`Hi! My contact inquiry reference ID is ${submitted.referenceId || "new"}.`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline font-medium"
                    >
                      chat on WhatsApp
                    </a>
                    .
                  </p>
                ) : (
                  <p className="text-xs text-amber-700 mt-2 max-w-md">
                    Your message was saved for our support team, but automated email notification failed right now. Please{" "}
                    <a
                      href={`https://wa.me/${settings.whatsapp_number}?text=${encodeURIComponent(`Hi! My contact inquiry reference ID is ${submitted.referenceId || "new"}.`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline font-medium"
                    >
                      message us on WhatsApp
                    </a>{" "}
                    if urgent.
                  </p>
                )}
                <div className="flex flex-col sm:flex-row gap-3 mt-6">
                  <Link
                    to="/shop"
                    className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-forest-light transition-colors"
                  >
                    <ShoppingBag size={16} /> Shop Now
                  </Link>
                  <button
                    type="button"
                    onClick={() => setSubmitted(null)}
                    className="px-6 py-3 rounded-lg border border-border text-foreground hover:bg-muted transition-colors font-medium"
                  >
                    Send another message
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <div className="sr-only" aria-hidden="true">
                  <label htmlFor="contact-website">Leave empty</label>
                  <input
                    id="contact-website"
                    name="website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={form.website}
                    onChange={(e) => setForm({ ...form, website: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="contact-name" className="block text-sm font-medium text-foreground mb-1">
                    Your Name <span className="text-destructive">*</span>
                  </label>
                  <input
                    id="contact-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    placeholder="e.g. Ananya Rao"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    aria-invalid={!!errors.name}
                    aria-describedby={errors.name ? "contact-name-error" : undefined}
                    className={fieldClass("name")}
                  />
                  {errors.name && (
                    <p id="contact-name-error" className="text-xs text-destructive mt-1">
                      {errors.name}
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="contact-email" className="block text-sm font-medium text-foreground mb-1">
                    Your Email <span className="text-destructive">*</span>
                  </label>
                  <input
                    id="contact-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="name@example.com"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    aria-invalid={!!errors.email}
                    aria-describedby={errors.email ? "contact-email-error" : undefined}
                    className={fieldClass("email")}
                  />
                  {errors.email && (
                    <p id="contact-email-error" className="text-xs text-destructive mt-1">
                      {errors.email}
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="contact-phone" className="block text-sm font-medium text-foreground mb-1">
                    Phone Number <span className="text-xs text-muted-foreground font-normal">(optional)</span>
                  </label>
                  <input
                    id="contact-phone"
                    name="phone"
                    type="tel"
                    autoComplete="tel"
                    placeholder="+91 98765 43210"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    aria-invalid={!!errors.phone}
                    aria-describedby={errors.phone ? "contact-phone-error" : undefined}
                    className={fieldClass("phone")}
                  />
                  {errors.phone && (
                    <p id="contact-phone-error" className="text-xs text-destructive mt-1">
                      {errors.phone}
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="contact-subject" className="block text-sm font-medium text-foreground mb-1">
                    Subject <span className="text-destructive">*</span>
                  </label>
                  <input
                    id="contact-subject"
                    name="subject"
                    type="text"
                    placeholder="How can we help?"
                    value={form.subject}
                    onChange={(e) => setForm({ ...form, subject: e.target.value })}
                    aria-invalid={!!errors.subject}
                    aria-describedby={errors.subject ? "contact-subject-error" : undefined}
                    className={fieldClass("subject")}
                  />
                  {errors.subject && (
                    <p id="contact-subject-error" className="text-xs text-destructive mt-1">
                      {errors.subject}
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="contact-message" className="block text-sm font-medium text-foreground mb-1">
                    Message <span className="text-destructive">*</span>
                  </label>
                  <textarea
                    id="contact-message"
                    name="message"
                    placeholder="Write your question or order number here..."
                    value={form.message}
                    onChange={(e) => setForm({ ...form, message: e.target.value })}
                    rows={5}
                    aria-invalid={!!errors.message}
                    aria-describedby={errors.message ? "contact-message-error" : undefined}
                    className={`${fieldClass("message")} resize-none`}
                  />
                  {errors.message && (
                    <p id="contact-message-error" className="text-xs text-destructive mt-1">
                      {errors.message}
                    </p>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full flex items-center justify-center gap-2 py-3 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-forest-light transition-colors disabled:opacity-50"
                >
                  {submitting ? (
                    <>
                      <Loader2 size={16} className="animate-spin" /> Sending...
                    </>
                  ) : (
                    <>
                      Send Message <Send size={16} />
                    </>
                  )}
                </button>
                <Link
                  to="/shop"
                  className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-lg border border-border text-foreground hover:bg-muted transition-colors font-medium"
                >
                  <ShoppingBag size={16} /> Shop Now
                </Link>
              </form>
            )}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Contact;
