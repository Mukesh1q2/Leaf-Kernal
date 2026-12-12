import { sendOrderLifecycleNotification } from "./order-notifications.ts";

export interface LiveBigshipCheckpoint {
  location?: string | null;
  tag?: string | null;
  order_status?: string | null;
  checkpoint_time?: string | null;
  message?: string | null;
}

export interface LiveBigshipTrackingData {
  success: true;
  orderId: string | null;
  trackingNumber: string;
  carrier: string;
  courierImage: string | null;
  rawStatus: string;
  mappedStatus: string;
  latestCheckpointTime: string | null;
  estimatedDelivery: string | null;
  promisedDelivery: string | null;
  lastScan: string | null;
  currentLocation: string | null;
  latestMessage: string | null;
  checkpoints: LiveBigshipCheckpoint[];
  directTrackingUrl: string;
}

export function mapBigshipTrackingStatus(statusOrTag?: string | null): string {
  if (!statusOrTag) return "placed";
  const s = statusOrTag.toLowerCase().trim();
  if (s.includes("rto") || s.includes("undelivered") || s.includes("lost") || s.includes("return")) {
    return "returned";
  }
  if (s.includes("delivered")) return "delivered";
  if (s.includes("out for delivery") || s.includes("out_for_delivery") || s.includes("out for pickup")) {
    return "out_for_delivery";
  }
  if (s.includes("delay") || s.includes("stuck") || s.includes("exception")) return "delayed";
  if (
    s.includes("in-transit") ||
    s.includes("in transit") ||
    s.includes("intransit") ||
    s.includes("shipped") ||
    s.includes("hub") ||
    s.includes("picked")
  ) {
    return "shipped";
  }
  if (s.includes("pickup") || s.includes("manifest") || s.includes("packed") || s.includes("ready")) {
    return "packed";
  }
  return "placed";
}

export async function fetchLiveBigshipTracking(
  awb: string,
  orderId?: string | null
): Promise<
  | LiveBigshipTrackingData
  | { success: false; statusCode: number; error: string; awb: string }
> {
  const bigshipUrl = `https://tracking.bigship.direct/api/show-tracking?track_segment=domestic&track_type=awb&track_value=${encodeURIComponent(
    awb
  )}`;
  const bigshipRes = await fetch(bigshipUrl, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "User-Agent": "LeafKernelEdgeFunction/1.0",
    },
  });

  if (bigshipRes.status === 404) {
    return { success: false, statusCode: 404, awb, error: "Shipment not found in Bigship system yet." };
  }

  if (!bigshipRes.ok) {
    return {
      success: false,
      statusCode: 502,
      awb,
      error: `Bigship service error (HTTP ${bigshipRes.status}).`,
    };
  }

  const payload = await bigshipRes.json().catch(() => null);
  const data = payload?.data;

  if (!data) {
    return {
      success: false,
      statusCode: 502,
      awb,
      error: payload?.message || "Invalid response from Bigship tracking service.",
    };
  }

  const checkpoints: LiveBigshipCheckpoint[] = Array.isArray(data.checkpoints) ? [...data.checkpoints] : [];
  checkpoints.sort((a, b) => {
    const timeA = new Date(a.checkpoint_time || 0).getTime() || 0;
    const timeB = new Date(b.checkpoint_time || 0).getTime() || 0;
    return timeB - timeA;
  });

  const latestCheckpoint = checkpoints[0];
  const rawStatus = String(data.tag || data.order_status || latestCheckpoint?.tag || "IN-TRANSIT");
  const mappedStatus = mapBigshipTrackingStatus(rawStatus);
  const estimatedDelivery =
    String(data.date_expected_delivery || "").trim() ||
    String(data.date_promised_delivery || "").trim() ||
    null;

  return {
    success: true,
    orderId: data.CustomGlobalOrderId || orderId || null,
    trackingNumber: String(data.tracking_number || awb),
    carrier: String(data.courier_name || "Bigship Express"),
    courierImage: data.courier_image ? String(data.courier_image) : null,
    rawStatus,
    mappedStatus,
    latestCheckpointTime: data.latest_checkpoint_time || latestCheckpoint?.checkpoint_time || null,
    estimatedDelivery,
    promisedDelivery: data.date_promised_delivery ? String(data.date_promised_delivery) : null,
    lastScan: data.last_scan ? String(data.last_scan) : null,
    currentLocation: latestCheckpoint?.location ? String(latestCheckpoint.location) : null,
    latestMessage: latestCheckpoint?.message ? String(latestCheckpoint.message) : data.order_status || null,
    checkpoints,
    directTrackingUrl: "https://app.bigship.direct/shipment-tracking",
  };
}

export async function persistLiveBigshipTracking(params: {
  supabase: any;
  orderId: string;
  trackingResult: LiveBigshipTrackingData;
  existingDeliveryStatus?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const { supabase, orderId, trackingResult, existingDeliveryStatus } = params;

  const timelineEntries = trackingResult.checkpoints.map((cp) => ({
    status: mapBigshipTrackingStatus(cp.tag || cp.order_status),
    timestamp: cp.checkpoint_time,
    location: cp.location,
    message: cp.message,
  }));

  const updateData: Record<string, unknown> = {
    carrier: trackingResult.carrier,
    status: trackingResult.mappedStatus,
    timeline: timelineEntries,
    updated_at: new Date().toISOString(),
  };
  if (trackingResult.estimatedDelivery) {
    updateData.estimated_delivery = trackingResult.estimatedDelivery;
  }

  const { error: delUpdateErr } = await supabase
    .from("deliveries")
    .update(updateData)
    .eq("order_id", orderId);

  if (delUpdateErr) {
    return { ok: false, error: delUpdateErr.message };
  }

  if (trackingResult.mappedStatus === "delivered") {
    await supabase.from("orders").update({ status: "delivered" }).eq("id", orderId);
    if (existingDeliveryStatus !== "delivered") {
      await sendOrderLifecycleNotification({
        orderId,
        eventType: "customer_delivery_update",
        trackingId: trackingResult.trackingNumber,
        carrier: trackingResult.carrier,
        supabase,
      });
    }
  } else if (["shipped", "out_for_delivery"].includes(trackingResult.mappedStatus)) {
    const { data: o } = await supabase.from("orders").select("status").eq("id", orderId).maybeSingle();
    if (o && ["placed", "confirmed", "packed"].includes(o.status)) {
      await supabase.from("orders").update({ status: "shipped" }).eq("id", orderId);
    }
    if (!["shipped", "out_for_delivery", "delivered"].includes(existingDeliveryStatus || "")) {
      await sendOrderLifecycleNotification({
        orderId,
        eventType: "customer_shipping_update",
        trackingId: trackingResult.trackingNumber,
        carrier: trackingResult.carrier,
        supabase,
      });
    }
  }

  return { ok: true };
}
