import { useEffect, useState } from "react";
import { Eye, X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";

export function useCmsPreviewAccess(): { isPreviewRequested: boolean; isAuthorizedPreview: boolean; checked: boolean } {
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const isPreviewRequested = searchParams.get("preview") === "true";
  const [isAuthorizedPreview, setIsAuthorizedPreview] = useState(false);
  const [checked, setChecked] = useState(!isPreviewRequested);

  useEffect(() => {
    if (!isPreviewRequested || !user) {
      setIsAuthorizedPreview(false);
      setChecked(true);
      return;
    }
    let mounted = true;
    setChecked(false);
    supabase
      .rpc("has_cms_access", { _user_id: user.id })
      .then(({ data, error }) => {
        if (mounted) {
          setIsAuthorizedPreview(!error && Boolean(data));
          setChecked(true);
        }
      });
    return () => {
      mounted = false;
    };
  }, [isPreviewRequested, user]);

  return { isPreviewRequested, isAuthorizedPreview, checked };
}

export const DraftPreviewBanner = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { isAuthorizedPreview } = useCmsPreviewAccess();

  if (searchParams.get("preview") !== "true" || !isAuthorizedPreview) return null;

  const exitPreview = () => {
    searchParams.delete("preview");
    setSearchParams(searchParams);
  };

  return (
    <div className="bg-amber-600 text-white px-4 py-2 text-xs md:text-sm font-medium flex items-center justify-between shadow-md sticky top-0 z-[60]">
      <div className="flex items-center gap-2">
        <Eye className="h-4 w-4 animate-pulse shrink-0" />
        <span>
          <strong>DRAFT PREVIEW MODE:</strong> You are viewing unpublished content. Changes are not live to public customers.
        </span>
      </div>
      <button
        type="button"
        onClick={exitPreview}
        className="flex items-center gap-1 bg-black/20 hover:bg-black/40 text-white px-2.5 py-1 rounded transition-colors shrink-0 ml-2"
      >
        <X className="h-3.5 w-3.5" /> Exit Preview
      </button>
    </div>
  );
};
