import { supabase } from "@/integrations/supabase/client";
import { fetchStoreSettings } from "@/hooks/useStoreSettings";

export interface PincodeVerificationResult {
  available: boolean;
  pincode: string;
  city?: string;
  state?: string;
  cod_available?: boolean;
  estimated_days?: number;
  source: "store_override" | "postal_registry" | "zone_estimate" | "disabled_manual_check" | "invalid";
  isEstimate: boolean;
  verificationRequired?: boolean;
  message?: string;
}

const pincodeCache = new Map<string, PincodeVerificationResult>();

export function clearPincodeCache(): void {
  pincodeCache.clear();
}

export function isValidIndianPincode(pincode: string): boolean {
  return /^[1-9][0-9]{5}$/.test(pincode.trim());
}

export function normalizeIndianMobile(rawPhone: string): string | null {
  let digits = (rawPhone || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function validateAddressFields(input: {
  full_name?: string;
  phone?: string;
  address_line1?: string;
  city?: string;
  state?: string;
  pincode?: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!(input.full_name || "").trim() || (input.full_name || "").trim().length < 2) {
    errors.full_name = "Enter recipient's full name (at least 2 characters).";
  }
  if (!normalizeIndianMobile(input.phone || "")) {
    errors.phone = "Enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.";
  }
  if (!(input.address_line1 || "").trim() || (input.address_line1 || "").trim().length < 5) {
    errors.address_line1 = "Enter house/flat number and street address.";
  }
  if (!(input.city || "").trim()) {
    errors.city = "Enter city / town.";
  }
  if (!(input.state || "").trim()) {
    errors.state = "Enter state / union territory.";
  }
  const cleanPin = (input.pincode || "").replace(/\D/g, "");
  if (!isValidIndianPincode(cleanPin)) {
    errors.pincode = "Enter a valid 6-digit Indian PIN code (cannot start with 0).";
  }
  return errors;
}

export function getZoneFallback(pincode: string): { state: string; days: number } {
  const prefix2 = parseInt(pincode.slice(0, 2), 10);
  if (prefix2 === 11) return { state: "Delhi NCR", days: 2 };
  if (prefix2 >= 12 && prefix2 <= 13) return { state: "Haryana", days: 3 };
  if (prefix2 >= 14 && prefix2 <= 16) return { state: "Punjab / Chandigarh", days: 3 };
  if (prefix2 === 17) return { state: "Himachal Pradesh", days: 4 };
  if (prefix2 >= 18 && prefix2 <= 19) return { state: "Jammu & Kashmir", days: 5 };
  if (prefix2 >= 20 && prefix2 <= 28) return { state: "Uttar Pradesh & Uttarakhand", days: 3 };
  if (prefix2 >= 30 && prefix2 <= 34) return { state: "Rajasthan", days: 4 };
  if (prefix2 >= 36 && prefix2 <= 39) return { state: "Gujarat", days: 4 };
  if (prefix2 >= 40 && prefix2 <= 44) return { state: "Maharashtra & Goa", days: 3 };
  if (prefix2 >= 45 && prefix2 <= 49) return { state: "Madhya Pradesh & Chhattisgarh", days: 4 };
  if (prefix2 >= 50 && prefix2 <= 53) return { state: "Andhra Pradesh & Telangana", days: 4 };
  if (prefix2 >= 56 && prefix2 <= 59) return { state: "Karnataka", days: 4 };
  if (prefix2 >= 60 && prefix2 <= 64) return { state: "Tamil Nadu & Puducherry", days: 4 };
  if (prefix2 >= 67 && prefix2 <= 69) return { state: "Kerala", days: 4 };
  if (prefix2 >= 70 && prefix2 <= 74) return { state: "West Bengal", days: 4 };
  if (prefix2 >= 75 && prefix2 <= 77) return { state: "Odisha", days: 5 };
  if (prefix2 >= 78 && prefix2 <= 79) return { state: "Assam & North East", days: 6 };
  if (prefix2 >= 80 && prefix2 <= 85) return { state: "Bihar & Jharkhand", days: 4 };
  return { state: "India", days: 5 };
}

export async function verifyDeliveryPincode(rawPincode: string): Promise<PincodeVerificationResult> {
  const cleanPin = (rawPincode || "").trim();
  if (!isValidIndianPincode(cleanPin)) {
    return {
      available: false,
      pincode: cleanPin,
      source: "invalid",
      isEstimate: false,
      message: "Please enter a valid 6-digit Indian PIN code (cannot start with 0).",
    };
  }

  // 0. Check global pincode verification switch before consulting cache
  try {
    const settings = await fetchStoreSettings();
    if (settings.pincode_check_enabled === false) {
      const zone = getZoneFallback(cleanPin);
      return {
        available: true,
        pincode: cleanPin,
        city: zone.state,
        state: "Manual Verification",
        cod_available: true,
        estimated_days: zone.days,
        source: "disabled_manual_check",
        isEstimate: true,
        verificationRequired: true,
        message:
          "PIN verification check is currently paused — your address will be saved and delivery serviceability will be confirmed manually by staff.",
      };
    }
  } catch {
    // Fall through if site_settings is temporarily unreachable
  }

  if (pincodeCache.has(cleanPin)) {
    return pincodeCache.get(cleanPin)!;
  }

  // 1. Check store-configured serviceability overrides first
  try {
    const { data: dbData } = await supabase
      .from("serviceable_pincodes" as any)
      .select("*")
      .eq("pincode", cleanPin)
      .maybeSingle();

    if (dbData) {
      const res: PincodeVerificationResult = {
        available: true,
        pincode: cleanPin,
        city: (dbData as any).city || "Your City",
        state: (dbData as any).state || "India",
        cod_available: (dbData as any).cod_available ?? true,
        estimated_days: (dbData as any).estimated_days || 3,
        source: "store_override",
        isEstimate: false,
      };
      pincodeCache.set(cleanPin, res);
      return res;
    }
  } catch {
    // Fall through cleanly to postal registry
  }

  // 2. Query official India Post PIN registry (gives real city/state for autofill & catches invalid PINs)
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const apiRes = await fetch(`https://api.postalpincode.in/pincode/${cleanPin}`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (apiRes.ok) {
      const json = await apiRes.json();
      if (
        Array.isArray(json) &&
        json[0]?.Status === "Success" &&
        Array.isArray(json[0]?.PostOffice) &&
        json[0].PostOffice.length > 0
      ) {
        const po = json[0].PostOffice[0];
        const city = po.District || po.Block || po.Circle || "Your City";
        const state = po.State || "India";
        const zone = getZoneFallback(cleanPin);

        const res: PincodeVerificationResult = {
          available: true,
          pincode: cleanPin,
          city,
          state,
          cod_available: true,
          estimated_days: zone.days,
          source: "postal_registry",
          isEstimate: false,
        };
        pincodeCache.set(cleanPin, res);
        return res;
      }

      if (Array.isArray(json) && json[0]?.Status === "Error") {
        const res: PincodeVerificationResult = {
          available: false,
          pincode: cleanPin,
          source: "postal_registry",
          isEstimate: false,
          message: "PIN code not found in India Post registry. Please double-check your 6 digits.",
        };
        pincodeCache.set(cleanPin, res);
        return res;
      }
    }
  } catch {
    // Network/timeout fallback below (clearly labeled as estimate, NOT cached permanently)
  }

  // 3. Clearly labeled zone estimate only when live lookup is unreachable
  const zone = getZoneFallback(cleanPin);
  return {
    available: true,
    pincode: cleanPin,
    city: zone.state,
    state: "Estimated Region",
    cod_available: true,
    estimated_days: zone.days,
    source: "zone_estimate",
    isEstimate: true,
    message: "Live postal lookup unavailable — showing estimated zone timeline. Final courier serviceability is confirmed at dispatch.",
  };
}
