import { supabase } from "@/integrations/supabase/client";

export type DeliveryStage =
  | "placed"
  | "packed"
  | "shipped"
  | "out_for_delivery"
  | "delivered"
  | "returned";

export interface BigshipCheckpoint {
  location: string | null;
  tag: string;
  order_status: string;
  checkpoint_time: string;
  message: string;
}

export interface BigshipTrackingData {
  CustomGlobalOrderId?: string;
  order_place_time?: string;
  tracking_number: string;
  courier_name?: string;
  courier_image?: string;
  tag?: string;
  order_status?: string;
  latest_checkpoint_time?: string;
  date_expected_delivery?: string;
  date_promised_delivery?: string;
  last_scan?: string;
  checkpoints?: BigshipCheckpoint[];
}

export interface BigshipTrackingResult {
  success: boolean;
  orderId?: string;
  trackingNumber?: string;
  carrier?: string;
  courierImage?: string;
  rawStatus?: string;
  mappedStatus?: DeliveryStage;
  latestCheckpointTime?: string;
  estimatedDelivery?: string | null;
  promisedDelivery?: string | null;
  lastScan?: string;
  currentLocation?: string;
  latestMessage?: string;
  checkpoints: BigshipCheckpoint[];
  directTrackingUrl: string;
  error?: string;
}

const BIGSHIP_PUBLIC_TRACKING_URL =
  import.meta.env.VITE_BIGSHIP_TRACKING_API_URL ||
  "https://tracking.bigship.direct/api/show-tracking";

/**
 * Maps Bigship courier statuses / tags to Leaf & Kernel standard delivery lifecycle stages
 */
export function mapBigshipStatus(statusOrTag?: string | null): DeliveryStage {
  if (!statusOrTag) return "placed";
  const s = statusOrTag.toLowerCase().trim();

  if (s.includes("rto") || s.includes("undelivered") || s.includes("lost") || s.includes("return")) {
    return "returned";
  }
  if (s.includes("delivered")) {
    return "delivered";
  }
  if (s.includes("out for delivery") || s.includes("out_for_delivery") || s.includes("out for pickup")) {
    return "out_for_delivery";
  }
  if (s.includes("in-transit") || s.includes("in transit") || s.includes("intransit") || s.includes("shipped") || s.includes("hub") || s.includes("picked")) {
    return "shipped";
  }
  if (s.includes("pickup") || s.includes("manifest") || s.includes("packed") || s.includes("ready")) {
    return "packed";
  }
  return "placed";
}

/**
 * Fetches live shipment tracking info from Bigship
 */
export async function fetchBigshipTracking(
  trackingId: string,
  segment: "domestic" | "hyperlocal" | "international" = "domestic",
  type: "awb" | "lr" = "awb"
): Promise<BigshipTrackingResult> {
  const cleanAwb = (trackingId || "").trim();
  const directTrackingUrl = `https://app.bigship.direct/shipment-tracking`;

  if (!cleanAwb) {
    return {
      success: false,
      error: "Tracking ID / AWB cannot be empty.",
      checkpoints: [],
      directTrackingUrl,
    };
  }

  const queryUrl = `${BIGSHIP_PUBLIC_TRACKING_URL}?track_segment=${segment}&track_type=${type}&track_value=${encodeURIComponent(cleanAwb)}`;

  try {
    const res = await fetch(queryUrl, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
    });

    if (res.status === 404) {
      return {
        success: false,
        error: `Shipment #${cleanAwb} is being processed or was not found in Bigship system yet.`,
        checkpoints: [],
        directTrackingUrl,
      };
    }

    if (!res.ok) {
      return {
        success: false,
        error: `Tracking service responded with status ${res.status}.`,
        checkpoints: [],
        directTrackingUrl,
      };
    }

    const payload = await res.json();
    const data: BigshipTrackingData | undefined = payload?.data;

    if (!data || (!data.tracking_number && !data.CustomGlobalOrderId)) {
      return {
        success: false,
        error: payload?.message || "No tracking details available for this shipment.",
        checkpoints: [],
        directTrackingUrl,
      };
    }

    const checkpoints = Array.isArray(data.checkpoints) ? [...data.checkpoints] : [];
    // Sort checkpoints descending by timestamp (newest first)
    checkpoints.sort((a, b) => {
      const timeA = new Date(a.checkpoint_time).getTime() || 0;
      const timeB = new Date(b.checkpoint_time).getTime() || 0;
      return timeB - timeA;
    });

    const latestCheckpoint = checkpoints[0];
    const rawStatus = data.tag || data.order_status || latestCheckpoint?.tag || "IN-TRANSIT";
    const mappedStatus = mapBigshipStatus(rawStatus);

    const estimatedDelivery =
      data.date_expected_delivery?.trim() ||
      data.date_promised_delivery?.trim() ||
      null;

    return {
      success: true,
      orderId: data.CustomGlobalOrderId,
      trackingNumber: data.tracking_number || cleanAwb,
      carrier: data.courier_name || "Bigship Express",
      courierImage: data.courier_image,
      rawStatus,
      mappedStatus,
      latestCheckpointTime: data.latest_checkpoint_time || latestCheckpoint?.checkpoint_time,
      estimatedDelivery,
      promisedDelivery: data.date_promised_delivery || null,
      lastScan: data.last_scan,
      currentLocation: latestCheckpoint?.location || undefined,
      latestMessage: latestCheckpoint?.message || data.order_status,
      checkpoints,
      directTrackingUrl,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to connect to Bigship tracking service.",
      checkpoints: [],
      directTrackingUrl,
    };
  }
}

/**
 * Synchronizes Bigship live status into Supabase via the authenticated track-shipment Edge Function.
 * Works for both staff and verified order owners while enforcing DB-side AWB integrity & milestone emails.
 */
export async function syncBigshipToDelivery(
  orderId: string,
  trackingId?: string
): Promise<{ success: boolean; data?: BigshipTrackingResult; error?: string }> {
  try {
    const { data, error } = await supabase.functions.invoke("track-shipment", {
      body: {
        order_id: orderId,
        awb: trackingId?.trim() || undefined,
        sync: true,
      },
    });

    if (error || !data?.success) {
      return {
        success: false,
        error: data?.error || error?.message || "Failed to sync shipment from Bigship.",
        data: data || undefined,
      };
    }

    return { success: true, data: data as BigshipTrackingResult };
  } catch (err: any) {
    return { success: false, error: err?.message || "Sync failed." };
  }
}

