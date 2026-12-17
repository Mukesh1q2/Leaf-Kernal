import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2, AlertCircle, Loader2, MailX } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { supabase } from "@/integrations/supabase/client";

const Unsubscribe = () => {
  const [searchParams] = useSearchParams();
  const token = (searchParams.get("token") || "").trim();
  const [status, setStatus] = useState<"loading" | "done" | "error">("loading");
  const [email, setEmail] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setErrorMsg(
        "No unsubscribe token was found in this URL. Please open the unsubscribe link from the bottom of your Leaf & Kernel email, or contact support below to be removed manually."
      );
      return;
    }

    let mounted = true;
    supabase.functions
      .invoke("newsletter-action", {
        body: { action: "unsubscribe", token },
      })
      .then(({ data, error }) => {
        if (!mounted) return;
        if (error || !data?.ok) {
          setStatus("error");
          setErrorMsg(data?.error || error?.message || "Invalid or expired unsubscribe link.");
          return;
        }
        setEmail(data.email || "");
        setStatus("done");
      });

    return () => {
      mounted = false;
    };
  }, [token]);

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Header />
      <main className="flex-1 container py-16 max-w-lg mx-auto flex items-center justify-center">
        <div className="w-full border border-border bg-card rounded-2xl p-8 text-center shadow-sm space-y-4">
          {status === "loading" && (
            <>
              <Loader2 className="h-10 w-10 animate-spin text-secondary mx-auto" />
              <h1 className="text-xl font-heading font-bold text-foreground">Updating Preferences...</h1>
              <p className="text-sm text-muted-foreground">Please wait while we process your unsubscribe request.</p>
            </>
          )}

          {status === "done" && (
            <>
              <div className="w-14 h-14 rounded-full bg-secondary/10 text-secondary mx-auto flex items-center justify-center">
                <CheckCircle2 size={30} />
              </div>
              <h1 className="text-2xl font-heading font-bold text-foreground">You are unsubscribed</h1>
              <p className="text-sm text-muted-foreground">
                {email ? (
                  <>
                    <strong className="text-foreground">{email}</strong> has been removed from our marketing newsletter.
                  </>
                ) : (
                  "You have been removed from our marketing newsletter."
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                You will still receive transactional emails for orders you place. You can rejoin anytime from the store.
              </p>
              <div className="pt-2">
                <Link
                  to="/"
                  className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-forest-light"
                >
                  Return to Storefront
                </Link>
              </div>
            </>
          )}

          {status === "error" && (
            <>
              <div className="w-14 h-14 rounded-full bg-destructive/10 text-destructive mx-auto flex items-center justify-center">
                {token ? <AlertCircle size={30} /> : <MailX size={30} />}
              </div>
              <h1 className="text-2xl font-heading font-bold text-foreground">Could not unsubscribe</h1>
              <p className="text-sm text-muted-foreground">{errorMsg}</p>
              <div className="pt-2">
                <Link
                  to="/contact"
                  className="inline-flex items-center justify-center px-5 py-2.5 rounded-lg border border-border text-sm font-semibold hover:bg-muted"
                >
                  Contact Support
                </Link>
              </div>
            </>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Unsubscribe;
