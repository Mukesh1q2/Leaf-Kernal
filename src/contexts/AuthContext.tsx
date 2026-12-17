import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

interface AuthContextType {
  session: Session | null;
  user: User | null;
  loading: boolean;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  loading: true,
  signOut: async () => {},
});

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const tryClaimPendingReferral = async (nextUser: User) => {
      if (typeof window === "undefined") return;
      const fromStorage =
        sessionStorage.getItem("lk_referral_code") || localStorage.getItem("lk_referral_code");
      const fromMeta =
        typeof nextUser.user_metadata?.pending_referral_code === "string"
          ? nextUser.user_metadata.pending_referral_code.trim().toUpperCase()
          : "";
      const pendingCode = fromStorage || fromMeta;
      if (pendingCode) {
        sessionStorage.removeItem("lk_referral_code");
        localStorage.removeItem("lk_referral_code");
        try {
          await supabase.rpc("claim_referral", { p_code: pendingCode });
          if (fromMeta) {
            await supabase.auth.updateUser({ data: { pending_referral_code: null } });
          }
        } catch {
          // Ignore silently if already claimed or invalid
        }
      }
    };

    const applySession = (nextSession: Session | null) => {
      if (!active) return;
      setSession(nextSession);
      const nextUser = nextSession?.user ?? null;
      setUser((prev) => {
        if (!prev && !nextUser) return prev;
        if (
          prev &&
          nextUser &&
          prev.id === nextUser.id &&
          prev.email === nextUser.email &&
          prev.updated_at === nextUser.updated_at
        ) {
          return prev;
        }
        return nextUser;
      });
      if (nextUser) {
        void tryClaimPendingReferral(nextUser);
      }
      setLoading(false);
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      applySession(nextSession);
    });

    supabase.auth.getSession().then(({ data: { session: initialSession } }) => {
      applySession(initialSession);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider value={{ session, user, loading, signOut }}>
      {children}
    </AuthContext.Provider>
  );
};
