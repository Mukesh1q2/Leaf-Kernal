import { useState } from "react";
import { MapPin, Check, X, Loader2, Truck, ShieldCheck, Info } from "lucide-react";
import { useStoreSettings } from "@/hooks/useStoreSettings";
import { verifyDeliveryPincode, type PincodeVerificationResult } from "@/lib/pincodeService";

const PincodeChecker = () => {
  const { settings } = useStoreSettings();
  const [pincode, setPincode] = useState("");
  const [result, setResult] = useState<PincodeVerificationResult | null>(null);
  const [loading, setLoading] = useState(false);

  const checkPincode = async () => {
    setLoading(true);
    try {
      const res = await verifyDeliveryPincode(pincode);
      setResult(res);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            aria-label="Delivery PIN code"
            value={pincode}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "").slice(0, 6);
              setPincode(v);
              if (v.length < 6) setResult(null);
            }}
            onKeyDown={(e) => e.key === "Enter" && checkPincode()}
            placeholder="Enter 6-digit PIN code"
            className="w-full pl-9 pr-3 py-2 border border-border rounded-lg bg-background text-foreground text-sm font-mono tracking-wider focus:outline-none focus:ring-2 focus:ring-primary/20"
            maxLength={6}
          />
        </div>
        <button
          type="button"
          onClick={checkPincode}
          disabled={pincode.length !== 6 || loading}
          className="px-4 py-2 text-sm font-medium bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors disabled:opacity-50 flex items-center gap-1.5"
        >
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Checking...</span>
            </>
          ) : (
            "Check"
          )}
        </button>
      </div>

      {result && (
        <div
          className={`flex items-start gap-2.5 p-3 rounded-lg text-sm transition-all ${
            !result.available
              ? "bg-red-500/10 text-red-900 dark:text-red-200 border border-red-500/30"
              : result.source === "disabled_manual_check" || result.isEstimate
              ? "bg-amber-500/10 text-amber-900 dark:text-amber-200 border border-amber-500/30"
              : "bg-green-500/10 text-green-900 dark:text-green-200 border border-green-500/30"
          }`}
        >
          {!result.available ? (
            <>
              <X className="h-4 w-4 mt-0.5 text-red-600 dark:text-red-400 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="font-medium text-xs sm:text-sm">
                  {result.message || "Sorry, we don't deliver to this pincode yet"}
                </p>
                <p className="text-xs opacity-80 mt-0.5">
                  Try a nearby PIN code or contact customer care for assistance.
                </p>
              </div>
            </>
          ) : (
            <>
              {result.source === "disabled_manual_check" || result.isEstimate ? (
                <Info className="h-4 w-4 mt-0.5 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : (
                <Check className="h-4 w-4 mt-0.5 text-green-600 dark:text-green-400 shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-xs sm:text-sm">
                  {result.source === "disabled_manual_check"
                    ? "Manual serviceability check enabled"
                    : result.isEstimate
                    ? `Estimated zone delivery (${result.city})`
                    : `Delivery available to ${result.city}${result.state && result.state !== result.city ? `, ${result.state}` : ""}`}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs opacity-90">
                  <span className="flex items-center gap-1">
                    <Truck className="h-3.5 w-3.5" /> Est. {result.estimated_days}–{Number(result.estimated_days) + 2} business days
                  </span>
                  <span className="flex items-center gap-1">
                    <ShieldCheck className="h-3.5 w-3.5" />{" "}
                    {settings.cod_enabled && result.cod_available !== false
                      ? "COD & Prepaid Available"
                      : "Prepaid Orders Available"}
                  </span>
                </div>
                {result.isEstimate && result.message && (
                  <p className="text-[11px] opacity-85 mt-1">{result.message}</p>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default PincodeChecker;
