import { useEffect, useState, useCallback, createContext, useContext, useRef } from "react";
import { useNavigate, useLocation, Outlet } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import {
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import AdminSidebar from "./AdminSidebar";
import ErrorBoundary from "@/components/ErrorBoundary";
import { SESSION_TIMEOUT_MS } from "@/pages/admin/AdminLogin";
import { useToast } from "@/hooks/use-toast";
import {
  canAccessRoute,
  hasAnyCmsRole,
  getPrimaryRoleBadge,
} from "@/lib/cmsRoles";
import {
  fetchMyMarketingAccess,
  hasAnyMarketingCenterAccess,
  type MyMarketingAccess,
} from "@/lib/marketingAccess";

export interface CmsAuthContextType {
  roles: string[];
  isAdmin: boolean;
  isEditor: boolean;
  isContentManager: boolean;
  isInventoryManager: boolean;
  isCustomerSupport: boolean;
  isModerator: boolean;
  isMaster: boolean;
  marketingAccess: MyMarketingAccess | null;
  refreshMarketingAccess: () => Promise<void>;
}

const CmsAuthContext = createContext<CmsAuthContextType>({
  roles: [],
  isAdmin: false,
  isEditor: false,
  isContentManager: false,
  isInventoryManager: false,
  isCustomerSupport: false,
  isModerator: false,
  isMaster: false,
  marketingAccess: null,
  refreshMarketingAccess: async () => {},
});

export const useCmsAuth = () => useContext(CmsAuthContext);

const AdminLayout = () => {
  const { user, loading: authLoading } = useAuth();
  const [userRoles, setUserRoles] = useState<string[]>([]);
  const [isMaster, setIsMaster] = useState(false);
  const [marketingAccess, setMarketingAccess] = useState<MyMarketingAccess | null>(null);
  const [checkingRoles, setCheckingRoles] = useState(true);
  const [roleError, setRoleError] = useState<string | null>(null);
  const verifiedUserIdRef = useRef<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();

  const checkSessionTimeout = useCallback(() => {
    const start = localStorage.getItem("admin_session_start");
    if (start && Date.now() - parseInt(start, 10) > SESSION_TIMEOUT_MS) {
      localStorage.removeItem("admin_session_start");
      supabase.auth.signOut();
      navigate("/admin/login", { replace: true });
      return true;
    }
    return false;
  }, [navigate]);

  useEffect(() => {
    const interval = setInterval(checkSessionTimeout, 60_000);
    return () => clearInterval(interval);
  }, [checkSessionTimeout]);

  const userId = user?.id ?? null;

  const verifyRoles = useCallback(async () => {
    if (!userId) {
      verifiedUserIdRef.current = null;
      setUserRoles([]);
      setIsMaster(false);
      setRoleError(null);
      setCheckingRoles(false);
      return;
    }

    if (checkSessionTimeout()) return;

    // Avoid full-screen flicker if the same verified user re-renders from token refresh
    if (verifiedUserIdRef.current !== userId) {
      setCheckingRoles(true);
    }
    setRoleError(null);

    try {
      const { data: roles, error } = await supabase
        .from("user_roles")
        .select("role, is_master")
        .eq("user_id", userId);

      if (error) {
        setRoleError(error.message || "Could not verify CMS permissions.");
        setCheckingRoles(false);
        return;
      }

      const roleList = (roles || []).map((r) => r.role);
      const hasMasterFlag = (roles || []).some((r) => r.is_master);

      verifiedUserIdRef.current = userId;
      setUserRoles(roleList);
      setIsMaster(hasMasterFlag);

      if (hasAnyCmsRole(roleList)) {
        const mAccess = await fetchMyMarketingAccess();
        // Ensure local master flag merges gracefully if RPC migration is pending
        setMarketingAccess({
          ...mAccess,
          is_master: mAccess.is_master || hasMasterFlag,
          roles: mAccess.roles.length > 0 ? mAccess.roles : roleList,
        });
      }
      setCheckingRoles(false);
    } catch {
      setRoleError("Network issue while verifying CMS permissions.");
      setCheckingRoles(false);
    }
  }, [userId, checkSessionTimeout]);

  useEffect(() => {
    if (!authLoading) {
      void verifyRoles();
    }
  }, [authLoading, verifyRoles]);

  const hasAccess = hasAnyCmsRole(userRoles);
  const isAdmin = userRoles.includes("admin");
  const isEditor = userRoles.includes("editor") || userRoles.includes("content_manager");
  const isContentManager = userRoles.includes("content_manager");
  const isInventoryManager = userRoles.includes("inventory_manager");
  const isCustomerSupport = userRoles.includes("customer_support");
  const isModerator = userRoles.includes("moderator");

  // Handle route protection
  useEffect(() => {
    if (checkingRoles || authLoading || roleError) return;

    if (!hasAccess) {
      navigate("/admin/login", { replace: true });
      return;
    }

    // Granular route permission check
    const hasDelegatedMarketing = isMaster || hasAnyMarketingCenterAccess(marketingAccess);
    const allowed = canAccessRoute(userRoles, location.pathname, isMaster, hasDelegatedMarketing);
    if (!allowed) {
      toast({
        title: "Permission Denied",
        description: "Your role does not have permission to access this section.",
        variant: "destructive",
      });
      navigate("/admin", { replace: true });
    }
  }, [hasAccess, userRoles, isMaster, marketingAccess, checkingRoles, authLoading, roleError, location.pathname, navigate, toast]);

  const refreshMarketingAccess = useCallback(async () => {
    const mAccess = await fetchMyMarketingAccess();
    setMarketingAccess({
      ...mAccess,
      is_master: mAccess.is_master || isMaster,
    });
  }, [isMaster]);

  if (authLoading || checkingRoles) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-pulse text-muted-foreground">Verifying CMS access...</div>
      </div>
    );
  }

  if (roleError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-md w-full p-6 rounded-xl border border-border bg-card text-center space-y-4">
          <h2 className="font-heading font-semibold text-lg text-foreground">Unable to Verify Admin Access</h2>
          <p className="text-sm text-muted-foreground">{roleError}</p>
          <button
            type="button"
            onClick={() => verifyRoles()}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-primary text-primary-foreground hover:bg-forest-light transition-colors"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!hasAccess) return null;

  const roleBadge = getPrimaryRoleBadge(userRoles, isMaster);

  return (
    <CmsAuthContext.Provider
      value={{
        roles: userRoles,
        isAdmin,
        isEditor,
        isContentManager,
        isInventoryManager,
        isCustomerSupport,
        isModerator,
        isMaster,
        marketingAccess,
        refreshMarketingAccess,
      }}
    >
      <SidebarProvider>
        <div className="min-h-screen flex w-full">
          <AdminSidebar />
          <main className="flex-1 min-w-0 overflow-auto">
            <header className="h-14 border-b border-border flex items-center justify-between px-4 bg-background sticky top-0 z-40">
              <div className="flex items-center">
                <SidebarTrigger className="mr-4" />
                <h1 className="font-heading font-semibold text-foreground">
                  {isAdmin ? "Admin Dashboard" : `${roleBadge} Dashboard`}
                </h1>
              </div>
              <div className="text-xs px-2.5 py-1 rounded-full font-medium border bg-muted/60 text-muted-foreground">
                {roleBadge}
              </div>
            </header>
            <div className="p-6">
              <ErrorBoundary scope="admin">
                <Outlet
                  context={{
                    roles: userRoles,
                    isAdmin,
                    isEditor,
                    isContentManager,
                    isInventoryManager,
                    isCustomerSupport,
                    isModerator,
                    isMaster,
                    marketingAccess,
                    refreshMarketingAccess,
                  }}
                />
              </ErrorBoundary>
            </div>
          </main>
        </div>
      </SidebarProvider>
    </CmsAuthContext.Provider>
  );
};

export default AdminLayout;
