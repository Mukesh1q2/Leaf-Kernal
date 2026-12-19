import { useState, useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Leaf, Loader2, MailCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { validateRegistrationInput, formatAuthError, sanitizeRedirectPath } from "@/lib/authValidation";

const Auth = () => {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [verificationSent, setVerificationSent] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState("");
  const [resending, setResending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const rawNext = searchParams.get("next");
  const nextPath = sanitizeRedirectPath(rawNext, "/");
  const goNext = () => {
    navigate(nextPath, { replace: true });
  };

  const [referralCode, setReferralCode] = useState(() => {
    return (
      searchParams.get("ref") ||
      (typeof window !== "undefined"
        ? sessionStorage.getItem("lk_referral_code") || localStorage.getItem("lk_referral_code") || ""
        : "")
    );
  });

  useEffect(() => {
    const refParam = searchParams.get("ref");
    if (refParam) {
      const clean = refParam.trim().toUpperCase();
      sessionStorage.setItem("lk_referral_code", clean);
      localStorage.setItem("lk_referral_code", clean);
      setReferralCode(clean);
    }
  }, [searchParams]);

  const handleClaimReferral = async () => {
    const code = (
      referralCode.trim() ||
      sessionStorage.getItem("lk_referral_code") ||
      localStorage.getItem("lk_referral_code") ||
      ""
    ).toUpperCase();
    if (!code) return;
    try {
      const { data, error } = await supabase.rpc("claim_referral", { p_code: code });
      const result = (data || {}) as { success?: boolean; error?: string };
      const isPermanentFailure =
        !error &&
        result.success === false &&
        /already claimed|invalid referral|own referral|same email|not eligible/i.test(result.error || "");

      if ((!error && result.success !== false) || isPermanentFailure) {
        sessionStorage.removeItem("lk_referral_code");
        localStorage.removeItem("lk_referral_code");
      }
      if (!error && result.success === false && result.error) {
        toast.info(result.error);
      }
    } catch (e) {
      console.warn("Could not link referral code:", e);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});

    if (isLogin) {
      if (!email.trim() || !password) {
        toast.error("Please enter both email and password.");
        return;
      }
      setLoading(true);
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });
      if (error) {
        toast.error(formatAuthError(error));
      } else {
        toast.success("Welcome back!");
        goNext();
      }
      setLoading(false);
      return;
    }

    const validation = validateRegistrationInput({
      fullName,
      email,
      password,
      confirmPassword,
      agreedToTerms,
    });

    if (!validation.isValid) {
      setFieldErrors(validation.errors);
      const firstError = Object.values(validation.errors)[0];
      toast.error(firstError);
      return;
    }

    setLoading(true);
    const pendingRef = (referralCode || sessionStorage.getItem("lk_referral_code") || "").trim().toUpperCase();
    const normalizedEmail = email.trim().toLowerCase();

    const { data, error } = await supabase.auth.signUp({
      email: normalizedEmail,
      password,
      options: {
        data: {
          full_name: fullName.trim(),
          ...(pendingRef ? { pending_referral_code: pendingRef } : {}),
        },
        emailRedirectTo: window.location.origin + nextPath,
      },
    });

    if (error) {
      toast.error(formatAuthError(error));
    } else if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      // Supabase returns empty identities array when email already belongs to a confirmed account
      toast.error("An account with this email already exists. Please sign in or reset your password.");
      setIsLogin(true);
      setPassword("");
      setConfirmPassword("");
    } else if (data?.session) {
      await handleClaimReferral();
      toast.success("Account created successfully! Welcome to Leaf & Kernel.");
      goNext();
    } else {
      setVerificationEmail(normalizedEmail);
      setVerificationSent(true);
      toast.success("Verification link sent! Please check your email.");
    }
    setLoading(false);
  };

  const handleResendVerification = async () => {
    if (!verificationEmail) return;
    setResending(true);
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: verificationEmail,
      options: {
        emailRedirectTo: window.location.origin + nextPath,
      },
    });
    if (error) {
      toast.error(formatAuthError(error));
    } else {
      toast.success("New verification link dispatched to your email!");
    }
    setResending(false);
  };

  const handleGoogleLogin = async () => {
    setGoogleLoading(true);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: window.location.origin + nextPath,
        },
      });

      if (error) {
        toast.error(error.message || "Google sign-in failed");
        setGoogleLoading(false);
        return;
      }
    } catch {
      toast.error("Google sign-in failed. Please try again.");
    }
    setGoogleLoading(false);
  };

  const inputClass =
    "w-full px-4 py-3 rounded-lg border border-border bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-secondary/50";

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="container py-16 max-w-md mx-auto">
        <div className="text-center mb-8">
          <Leaf size={40} className="text-secondary mx-auto mb-4" />
          <h1 className="text-3xl font-heading font-bold text-foreground">
            {isLogin ? "Welcome Back" : "Join Leaf & Kernel"}
          </h1>
          <p className="text-muted-foreground mt-2">
            {isLogin ? "Sign in to your account" : "Create your wellness account"}
          </p>
        </div>

        {verificationSent ? (
          <div className="border border-border bg-card rounded-2xl p-8 text-center space-y-5 animate-fade-in shadow-sm">
            <div className="w-16 h-16 rounded-full bg-secondary/10 text-secondary mx-auto flex items-center justify-center">
              <MailCheck size={36} />
            </div>
            <h2 className="text-2xl font-heading font-bold text-foreground">Verify Your Email</h2>
            <p className="text-muted-foreground text-sm leading-relaxed">
              Supabase has been asked to send an activation link to{" "}
              <strong className="text-foreground">{verificationEmail}</strong>. Please check your inbox and spam
              folder, then click the link to activate your account. If it does not arrive within a couple of minutes, use the resend button below.
            </p>
            <div className="pt-2 space-y-3">
              <Button
                variant="outline"
                className="w-full py-2.5 text-sm"
                onClick={handleResendVerification}
                disabled={resending}
              >
                {resending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                Resend verification email
              </Button>
              <button
                type="button"
                onClick={() => {
                  setVerificationSent(false);
                  setIsLogin(true);
                }}
                className="text-sm text-secondary hover:underline block w-full text-center font-medium"
              >
                ← Back to Sign In
              </button>
            </div>
          </div>
        ) : (
          <>
            <Button
              variant="outline"
              className="w-full py-3 mb-4 flex items-center justify-center gap-3 text-base"
              onClick={handleGoogleLogin}
              disabled={googleLoading}
            >
              {googleLoading ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                    fill="#4285F4"
                  />
                  <path
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    fill="#34A853"
                  />
                  <path
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    fill="#FBBC05"
                  />
                  <path
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    fill="#EA4335"
                  />
                </svg>
              )}
              Continue with Google
            </Button>

            <div className="relative my-6">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-border" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-background px-2 text-muted-foreground">Or continue with email</span>
              </div>
            </div>

            <form onSubmit={handleEmailSubmit} className="space-y-4" noValidate>
              {!isLogin && (
                <div>
                  <label htmlFor="auth-full-name" className="block text-sm font-medium text-foreground mb-1">
                    Full Name
                  </label>
                  <input
                    id="auth-full-name"
                    name="fullName"
                    type="text"
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      setFieldErrors((prev) => ({ ...prev, fullName: "" }));
                    }}
                    aria-invalid={!!fieldErrors.fullName}
                    aria-describedby={fieldErrors.fullName ? "auth-full-name-error" : undefined}
                    className={`${inputClass} ${fieldErrors.fullName ? "border-destructive focus:ring-destructive" : ""}`}
                    placeholder="e.g. Ramesh Kumar"
                    required
                  />
                  {fieldErrors.fullName && (
                    <p id="auth-full-name-error" className="text-xs text-destructive mt-1">
                      {fieldErrors.fullName}
                    </p>
                  )}
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-sm font-medium text-foreground mb-1">
                  Email
                </label>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, email: "" }));
                  }}
                  aria-invalid={!!fieldErrors.email}
                  aria-describedby={fieldErrors.email ? "auth-email-error" : undefined}
                  className={`${inputClass} ${fieldErrors.email ? "border-destructive focus:ring-destructive" : ""}`}
                  placeholder="name@example.com"
                  required
                />
                {fieldErrors.email && (
                  <p id="auth-email-error" className="text-xs text-destructive mt-1">
                    {fieldErrors.email}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-sm font-medium text-foreground mb-1">
                  Password
                </label>
                <input
                  id="auth-password"
                  name="password"
                  type="password"
                  autoComplete={isLogin ? "current-password" : "new-password"}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, password: "" }));
                  }}
                  aria-invalid={!!fieldErrors.password}
                  aria-describedby={fieldErrors.password ? "auth-password-error" : undefined}
                  className={`${inputClass} ${fieldErrors.password ? "border-destructive focus:ring-destructive" : ""}`}
                  placeholder={isLogin ? "Enter your password" : "At least 8 chars, letters & numbers"}
                  minLength={isLogin ? 6 : 8}
                  required
                />
                {fieldErrors.password && (
                  <p id="auth-password-error" className="text-xs text-destructive mt-1">
                    {fieldErrors.password}
                  </p>
                )}
              </div>

              {!isLogin && (
                <div>
                  <label htmlFor="auth-confirm-password" className="block text-sm font-medium text-foreground mb-1">
                    Confirm Password
                  </label>
                  <input
                    id="auth-confirm-password"
                    name="confirmPassword"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      setFieldErrors((prev) => ({ ...prev, confirmPassword: "" }));
                    }}
                    aria-invalid={!!fieldErrors.confirmPassword}
                    aria-describedby={fieldErrors.confirmPassword ? "auth-confirm-password-error" : undefined}
                    className={`${inputClass} ${fieldErrors.confirmPassword ? "border-destructive focus:ring-destructive" : ""}`}
                    placeholder="Repeat your password"
                    required
                  />
                  {fieldErrors.confirmPassword && (
                    <p id="auth-confirm-password-error" className="text-xs text-destructive mt-1">
                      {fieldErrors.confirmPassword}
                    </p>
                  )}
                </div>
              )}

              {!isLogin && (
                <div>
                  <label htmlFor="auth-referral" className="block text-sm font-medium text-foreground mb-1">
                    Referral Code <span className="text-muted-foreground font-normal text-xs">(Optional)</span>
                  </label>
                  <input
                    id="auth-referral"
                    name="referralCode"
                    type="text"
                    value={referralCode}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase();
                      setReferralCode(val);
                      if (val) {
                        sessionStorage.setItem("lk_referral_code", val);
                        localStorage.setItem("lk_referral_code", val);
                      } else {
                        sessionStorage.removeItem("lk_referral_code");
                        localStorage.removeItem("lk_referral_code");
                      }
                    }}
                    className={`${inputClass} font-mono uppercase tracking-wider`}
                    placeholder="e.g. LKABC123"
                  />
                </div>
              )}

              {!isLogin && (
                <div>
                  <label htmlFor="auth-terms" className="flex items-start gap-2 text-xs text-muted-foreground cursor-pointer">
                    <input
                      id="auth-terms"
                      name="agreedToTerms"
                      type="checkbox"
                      checked={agreedToTerms}
                      onChange={(e) => {
                        setAgreedToTerms(e.target.checked);
                        setFieldErrors((prev) => ({ ...prev, terms: "" }));
                      }}
                      className="mt-0.5 rounded border-border text-primary focus:ring-primary h-4 w-4"
                    />
                    <span>
                      I agree to the{" "}
                      <Link to="/terms-conditions" className="text-secondary underline hover:opacity-80">
                        Terms &amp; Conditions
                      </Link>{" "}
                      and{" "}
                      <Link to="/privacy-policy" className="text-secondary underline hover:opacity-80">
                        Privacy Policy
                      </Link>
                      .
                    </span>
                  </label>
                  {fieldErrors.terms && <p className="text-xs text-destructive mt-1">{fieldErrors.terms}</p>}
                </div>
              )}

              {isLogin && (
                <div className="text-right">
                  <Link to="/forgot-password" className="text-sm text-secondary hover:underline">
                    Forgot password?
                  </Link>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 bg-primary text-primary-foreground font-semibold rounded-lg hover:bg-forest-light transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Please wait...
                  </>
                ) : isLogin ? (
                  "Sign In"
                ) : (
                  "Create Account"
                )}
              </button>
            </form>

            <p className="text-center mt-6 text-sm text-muted-foreground">
              {isLogin ? "Don't have an account?" : "Already have an account?"}{" "}
              <button
                type="button"
                onClick={() => {
                  setIsLogin(!isLogin);
                  setFieldErrors({});
                }}
                className="text-secondary font-medium hover:underline"
              >
                {isLogin ? "Sign up" : "Sign in"}
              </button>
            </p>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
};

export default Auth;
