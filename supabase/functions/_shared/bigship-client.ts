/**
 * Bigship Unified Outbound API Client & Automated Ekart Booking Engine
 *
 * Implements https://api.bigship.direct/api/outbound/*:
 *  1. POST api/outbound/login
 *  2. GET  api/outbound/get-warehouse-list
 *  3. GET  api/outbound/get-payment-mode
 *  4. POST api/outbound/create-order (segment_type: domestic_b2c)
 *  5. POST api/outbound/courier-wise-shipment-cost
 *  6. POST api/outbound/place-order (multipart/form-data for domestic_b2c)
 *  7. GET  api/outbound/order-shipment-details
 *  8. GET  api/outbound/download-shipment-documents
 */

export interface BigshipRateOption {
  courierId: number;
  courierName: string;
  courierType?: string;
  planName?: string;
  freight: number;
  tat?: number | string | null;
  courierImage?: string | null;
  raw?: Record<string, unknown>;
}

export type BigshipCourierPreference = "ekart_cheapest" | "ekart_only" | "cheapest_any";

export interface BigshipCredentialStatus {
  hasAccessKey: boolean;
  hasUsername: boolean;
  hasPassword: boolean;
  readyForAutoBooking: boolean;
  missingSecrets: string[];
  baseUrl: string;
}

export interface BigshipBookingResult {
  success: boolean;
  alreadyBooked?: boolean;
  orderId: string;
  customGlobalOrderId?: string | null;
  awb?: string | null;
  carrier?: string | null;
  courierId?: number | null;
  rate?: number | null;
  fallbackUsed?: boolean;
  error?: string;
  availableRates?: BigshipRateOption[];
}

let cachedToken: { token: string; expiresAtMs: number } | null = null;

function readEnv(key: string): string | undefined {
  const denoObj = (globalThis as any).Deno;
  if (denoObj?.env?.get) {
    return denoObj.env.get(key);
  }
  return undefined;
}

export function getBigshipBaseUrl(): string {
  const configured = readEnv("BIGSHIP_API_URL")?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall through to default host
    }
  }
  return "https://api.bigship.direct";
}

export function getBigshipCredentialStatus(): BigshipCredentialStatus {
  const hasAccessKey = Boolean(readEnv("BIGSHIP_ACCESS_KEY")?.trim());
  const hasUsername = Boolean(readEnv("BIGSHIP_USERNAME")?.trim());
  const hasPassword = Boolean(readEnv("BIGSHIP_PASSWORD")?.trim());
  const missingSecrets: string[] = [];
  if (!hasAccessKey) missingSecrets.push("BIGSHIP_ACCESS_KEY");
  if (!hasUsername) missingSecrets.push("BIGSHIP_USERNAME");
  if (!hasPassword) missingSecrets.push("BIGSHIP_PASSWORD");

  return {
    hasAccessKey,
    hasUsername,
    hasPassword,
    readyForAutoBooking: missingSecrets.length === 0,
    missingSecrets,
    baseUrl: getBigshipBaseUrl(),
  };
}

export function normalizeRateOption(raw: any): BigshipRateOption | null {
  const courierId = Number(raw?.courierId ?? raw?.courier_partner_id);
  const courierName = String(raw?.courierName || "").trim();
  const rawCost = raw?.total ?? raw?.total_freight ?? raw?.totalCharge ?? raw?.base_freight ?? raw?.courierCharge;
  const freight = Number(rawCost);

  if (!Number.isFinite(courierId) || courierId <= 0 || !courierName || !Number.isFinite(freight) || freight < 0) {
    return null;
  }

  return {
    courierId,
    courierName,
    courierType: raw?.courierType ? String(raw.courierType) : undefined,
    planName: raw?.planName ? String(raw.planName) : undefined,
    freight,
    tat: raw?.tat ?? null,
    courierImage: raw?.courierImage ? String(raw.courierImage) : null,
    raw,
  };
}

export function selectPreferredBigshipCourier(
  rawRates: any[],
  preference: BigshipCourierPreference = "ekart_cheapest",
  explicitCourierId?: number | null
): { selected: BigshipRateOption; fallbackUsed: boolean; sortedRates: BigshipRateOption[] } {
  const normalized = (Array.isArray(rawRates) ? rawRates : [])
    .map(normalizeRateOption)
    .filter((r): r is BigshipRateOption => r !== null);

  if (normalized.length === 0) {
    throw new Error("Bigship returned no serviceable couriers for this destination PIN and package weight.");
  }

  const sortedRates = [...normalized].sort((a, b) => {
    if (a.freight !== b.freight) return a.freight - b.freight;
    const tatA = Number(a.tat) || 99;
    const tatB = Number(b.tat) || 99;
    return tatA - tatB;
  });

  if (explicitCourierId && Number.isFinite(explicitCourierId)) {
    const exact = sortedRates.find((r) => r.courierId === Number(explicitCourierId));
    if (exact) {
      return { selected: exact, fallbackUsed: false, sortedRates };
    }
  }

  const ekartOptions = sortedRates.filter((r) => /ekart/i.test(r.courierName));

  if (preference === "ekart_only") {
    if (ekartOptions.length === 0) {
      throw new Error("Ekart is not serviceable for this destination PIN/weight on Bigship.");
    }
    return { selected: ekartOptions[0], fallbackUsed: false, sortedRates };
  }

  if (preference === "ekart_cheapest") {
    if (ekartOptions.length > 0) {
      return { selected: ekartOptions[0], fallbackUsed: false, sortedRates };
    }
    return { selected: sortedRates[0], fallbackUsed: true, sortedRates };
  }

  return { selected: sortedRates[0], fallbackUsed: false, sortedRates };
}

export function formatBigshipUtcDate(isoOrDate?: string | Date | null): string {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  const target = Number.isNaN(d.getTime()) ? new Date() : d;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}-${pad(target.getUTCDate())} ${pad(
    target.getUTCHours()
  )}:${pad(target.getUTCMinutes())}:${pad(target.getUTCSeconds())}`;
}

export interface ParcelDimensionFallback {
  weightKg: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
}

export interface ComputedParcelDimensions {
  weightKg: number;
  totalGrams: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
}

/**
 * Compute total parcel weight (kg) and bounding box dimensions (cm) from order items
 * using each product's weight_grams, length_cm, width_cm, height_cm (stacking along each
 * item's slimmest axis for multi-item parcels while preserving single-item dimensions).
 */
export function calculateOrderParcelDimensions(
  orderItems: Array<{
    product_id?: string | null;
    bundle_id?: string | null;
    quantity?: number | null;
    product?: {
      weight_grams?: number | null;
      length_cm?: number | null;
      width_cm?: number | null;
      height_cm?: number | null;
    } | null;
    bundle?: {
      weight_grams?: number | null;
      length_cm?: number | null;
      width_cm?: number | null;
      height_cm?: number | null;
      bundle_items?: Array<{ product_id?: string | null; quantity?: number | null }> | null;
    } | null;
  }>,
  fallback: ParcelDimensionFallback
): ComputedParcelDimensions {
  const safeFallbackWeightGrams = Math.max(100, Math.round((Number(fallback.weightKg) || 0.25) * 1000));
  const safeFallbackL = Math.max(1, Math.round(Number(fallback.lengthCm) || 15));
  const safeFallbackW = Math.max(1, Math.round(Number(fallback.breadthCm) || 12));
  const safeFallbackH = Math.max(1, Math.round(Number(fallback.heightCm) || 8));

  const rawItems = Array.isArray(orderItems) ? orderItems : [];
  if (rawItems.length === 0) {
    return {
      weightKg: Math.max(0.1, Math.round((safeFallbackWeightGrams / 1000) * 100) / 100),
      totalGrams: safeFallbackWeightGrams,
      lengthCm: safeFallbackL,
      breadthCm: safeFallbackW,
      heightCm: safeFallbackH,
    };
  }

  // Group bundle-attributed line items once per bundle using the bundle's actual packed dimensions/weight
  const items: Array<{
    quantity: number;
    product?: {
      weight_grams?: number | null;
      length_cm?: number | null;
      width_cm?: number | null;
      height_cm?: number | null;
    } | null;
  }> = [];
  const handledBundles = new Set<string>();

  for (const item of rawItems) {
    if (item.bundle_id && item.bundle?.weight_grams && item.bundle.length_cm) {
      if (handledBundles.has(item.bundle_id)) continue;
      handledBundles.add(item.bundle_id);
      const biMatch = (item.bundle.bundle_items || []).find((bi) => bi.product_id === item.product_id);
      const perBundleQty = Math.max(1, Number(biMatch?.quantity) || 1);
      const bundleCount = Math.max(1, Math.round((Number(item.quantity) || 1) / perBundleQty));
      items.push({
        quantity: bundleCount,
        product: {
          weight_grams: item.bundle.weight_grams,
          length_cm: item.bundle.length_cm,
          width_cm: item.bundle.width_cm,
          height_cm: item.bundle.height_cm,
        },
      });
    } else {
      items.push({
        quantity: Math.max(1, Number(item.quantity) || 1),
        product: item.product,
      });
    }
  }

  let totalUnits = 0;
  let totalGrams = 0;
  let singleItemDims: [number, number, number] | null = null;
  let maxLongest = 0;
  let maxMedium = 0;
  let stackedThickness = 0;

  for (const item of items) {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const prod = item.product;
    const itemGrams =
      prod?.weight_grams && Number(prod.weight_grams) > 0
        ? Number(prod.weight_grams)
        : safeFallbackWeightGrams;
    const l = prod?.length_cm && Number(prod.length_cm) > 0 ? Number(prod.length_cm) : safeFallbackL;
    const w = prod?.width_cm && Number(prod.width_cm) > 0 ? Number(prod.width_cm) : safeFallbackW;
    const h = prod?.height_cm && Number(prod.height_cm) > 0 ? Number(prod.height_cm) : safeFallbackH;

    totalUnits += qty;
    totalGrams += itemGrams * qty;
    singleItemDims = [Math.max(1, Math.round(l)), Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];

    const sorted = [l, w, h].sort((a, b) => b - a);
    maxLongest = Math.max(maxLongest, sorted[0]);
    maxMedium = Math.max(maxMedium, sorted[1]);
    stackedThickness += sorted[2] * qty;
  }

  if (totalUnits === 1 && singleItemDims) {
    return {
      weightKg: Math.max(0.1, Math.round((totalGrams / 1000) * 100) / 100),
      totalGrams,
      lengthCm: singleItemDims[0],
      breadthCm: singleItemDims[1],
      heightCm: singleItemDims[2],
    };
  }

  return {
    weightKg: Math.max(0.1, Math.round((totalGrams / 1000) * 100) / 100),
    totalGrams,
    lengthCm: Math.max(1, Math.round(maxLongest)),
    breadthCm: Math.max(1, Math.round(stackedThickness)),
    heightCm: Math.max(1, Math.round(maxMedium)),
  };
}

export function sanitizeIndianPhone10(rawPhone?: string | null): string {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length >= 10) return digits.slice(-10);
  return digits.padEnd(10, "0");
}

function toPdfAscii(val: unknown): string {
  return String(val ?? "")
    .replace(/₹/g, "Rs.")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapePdfLiteral(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/**
 * Generates a compact, standards-compliant single-page PDF invoice (PDF 1.4)
 * for Bigship's multipart `InvoiceData` requirement during `place-order`.
 */
export function buildBigshipInvoicePdf(params: {
  invoiceNo: string;
  orderDate: string;
  customerName: string;
  shippingAddress: string;
  items: Array<{ name: string; quantity: number; price: number }>;
  totalAmount: number;
  gstin?: string;
}): Uint8Array {
  const cleanGstin = toPdfAscii(params.gstin || "07AANFL1400G1ZO");
  const lines: string[] = [
    "LEAF & KERNEL SUPERFOODS CO. (UVEDIQ)",
    `GSTIN: ${cleanGstin}`,
    `Tax Invoice: ${toPdfAscii(params.invoiceNo)}`,
    `Order Date (UTC): ${toPdfAscii(params.orderDate)}`,
    `Customer: ${toPdfAscii(params.customerName).slice(0, 70)}`,
    `Ship To: ${toPdfAscii(params.shippingAddress).slice(0, 82)}`,
    "--------------------------------------------------------------------",
  ];

  const safeItems = Array.isArray(params.items) && params.items.length > 0
    ? params.items.slice(0, 12)
    : [{ name: "UVEDIQ Superfood Order", quantity: 1, price: params.totalAmount }];

  for (const item of safeItems) {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const lineAmt = (Number(item.price) || 0) * qty;
    lines.push(
      `${toPdfAscii(item.name).slice(0, 44)}  x${qty}  = Rs. ${lineAmt.toFixed(2)}`
    );
  }

  lines.push("--------------------------------------------------------------------");
  lines.push(`Total Paid: Rs. ${Number(params.totalAmount || 0).toFixed(2)}`);

  const textOps: string[] = ["BT", "/F1 11 Tf", "50 750 Td", "16 TL"];
  lines.forEach((line, idx) => {
    const safe = escapePdfLiteral(line);
    if (idx === 0) {
      textOps.push(`(${safe}) Tj`);
    } else {
      textOps.push(`T* (${safe}) Tj`);
    }
  });
  textOps.push("ET");

  const streamContent = textOps.join("\n");
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(body.length);
    body += obj;
  }

  const xrefOffset = body.length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new TextEncoder().encode(body + xref + trailer);
}

export async function loginBigship(): Promise<string> {
  if (cachedToken && cachedToken.expiresAtMs > Date.now() + 120_000) {
    return cachedToken.token;
  }

  const creds = getBigshipCredentialStatus();
  if (!creds.readyForAutoBooking) {
    throw new Error(`Bigship API credentials missing: ${creds.missingSecrets.join(", ")}`);
  }

  const username = readEnv("BIGSHIP_USERNAME")!.trim();
  const password = readEnv("BIGSHIP_PASSWORD")!.trim();
  const accessKey = readEnv("BIGSHIP_ACCESS_KEY")!.trim();

  const res = await fetch(`${creds.baseUrl}/api/outbound/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": "LeafKernelEdgeFunction/1.0",
    },
    body: JSON.stringify({
      username,
      password,
      access_key: accessKey,
    }),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload?.status || !payload?.data?.token) {
    throw new Error(payload?.message || `Bigship login failed (HTTP ${res.status})`);
  }

  const expStr = payload.data.tokenExpiringAt ? Date.parse(String(payload.data.tokenExpiringAt)) : NaN;
  const expiresAtMs = Number.isFinite(expStr) ? expStr : Date.now() + 30 * 60_000;

  cachedToken = {
    token: String(payload.data.token),
    expiresAtMs,
  };

  return cachedToken.token;
}

async function bigshipRequest(
  path: string,
  options: {
    method?: "GET" | "POST";
    token: string;
    jsonBody?: unknown;
    formData?: FormData;
  }
): Promise<any> {
  const baseUrl = getBigshipBaseUrl();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${options.token}`,
    Accept: "application/json",
    "User-Agent": "LeafKernelEdgeFunction/1.0",
  };

  let body: BodyInit | undefined;
  if (options.formData) {
    body = options.formData;
  } else if (options.jsonBody !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.jsonBody);
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || "GET",
    headers,
    body,
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || payload?.status === false) {
    const validationErrors = payload?.errors
      ? ` (${Object.values(payload.errors).flat().join("; ")})`
      : "";
    throw new Error((payload?.message || `Bigship API error HTTP ${res.status}`) + validationErrors);
  }

  return payload;
}

export async function listBigshipWarehouses(token: string): Promise<any[]> {
  const segments = ["local", "domestic_b2c", "hyperlocal"];
  for (const seg of segments) {
    try {
      const res = await bigshipRequest(
        `/api/outbound/get-warehouse-list?page=1&perPage=25&segment_type=${encodeURIComponent(seg)}&status=1`,
        { method: "GET", token }
      );
      const list = res?.data?.warehouse;
      if (Array.isArray(list) && list.length > 0) {
        return list;
      }
    } catch {
      // Try next segment_type
    }
  }
  return [];
}

export async function resolveBigshipPaymentModeId(token: string, isCod: boolean): Promise<number> {
  try {
    const res = await bigshipRequest(`/api/outbound/get-payment-mode?segment_type=domestic_b2c`, {
      method: "GET",
      token,
    });
    const list = Array.isArray(res?.data) ? res.data : [];
    const targetName = isCod ? "cod" : "prepaid";
    const found = list.find((m: any) => String(m?.paymentModeName || "").toLowerCase().includes(targetName));
    if (found?.paymentModeId) {
      return Number(found.paymentModeId);
    }
  } catch {
    // Fallback to standard Bigship paymentModeIds (1 = Prepaid, 2 = COD)
  }
  return isCod ? 2 : 1;
}

export function buildBigshipDomesticB2cPayload(params: {
  order: any;
  orderItems: any[];
  warehouseId: number;
  paymentModeId: number;
  packageWeightKg: number;
  packageLengthCm: number;
  packageBreadthCm: number;
  packageHeightCm: number;
}) {
  const { order, orderItems } = params;
  const addr = (order.address_snapshot || {}) as Record<string, any>;
  const isCod = params.paymentModeId === 2;
  const invoiceNo = `LK-${String(order.id).slice(0, 8).toUpperCase()}`;

  const rawItems = Array.isArray(orderItems) && orderItems.length > 0
    ? orderItems
    : [{ product_name: "UVEDIQ Superfood Order", quantity: 1, price: Number(order.total || order.subtotal || 1) }];

  // Scale line item unit prices cleanly so Bigship validation
  // (MasterOrderInvoiceAmount === sum(products[].totalAmount)) matches payable total.
  const rawSub = rawItems.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 1), 0);
  const targetTotal = Math.max(1, Number(order.total || order.subtotal || rawSub || 1));
  const scaleFactor = rawSub > 0 ? targetTotal / rawSub : 1;

  let runningSum = 0;
  const products = rawItems.map((item, idx) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    let lineTotal: number;
    if (idx === rawItems.length - 1) {
      lineTotal = Math.max(1, Math.round((targetTotal - runningSum) * 100) / 100);
    } else {
      lineTotal = Math.max(1, Math.round(Number(item.price || 0) * qty * scaleFactor * 100) / 100);
      runningSum += lineTotal;
    }
    const unitAmount = Math.round((lineTotal / qty) * 100) / 100;
    return {
      productName: String(item.product_name || "Wellness Product").slice(0, 120),
      hsn: "2106",
      qty: String(qty),
      amount: String(unitAmount),
      totalAmount: lineTotal,
      collectableAmount: isCod ? lineTotal : 0,
      categoryId: "1",
    };
  });

  const masterInvoiceAmount = Math.round(products.reduce((s, p) => s + Number(p.totalAmount), 0) * 100) / 100;
  const line1 = String(addr.address_line1 || addr.address || "Address Line 1").trim();
  const line2 = String(addr.address_line2 || "").trim();

  return {
    segment_type: "domestic_b2c",
    MasterOrderPickUpLocation: params.warehouseId,
    MasterOrderReturnLocation: params.warehouseId,
    MasterOrderDate: formatBigshipUtcDate(order.created_at),
    MasterOrderPaymentMode: params.paymentModeId,
    OrderInvoiceNo: invoiceNo,
    MasterOrderInvoiceAmount: masterInvoiceAmount,
    MasterOrderShippingEmail: addr.email ? String(addr.email).trim() : "",
    MasterOrderShippingName: String(addr.full_name || addr.name || "Customer").trim(),
    MasterOrderShippingMobileNo: sanitizeIndianPhone10(addr.phone),
    MasterOrderShippingAddress: line1,
    MasterOrderShippingAddress2: line2,
    MasterOrderShippingLandmark: String(addr.landmark || "NA").trim(),
    MasterOrderShippingZipCode: String(addr.pincode || "").replace(/\D/g, "").slice(0, 6),
    MasterOrderShippingCountry: "India",
    MasterOrderShippingState: String(addr.state || "").trim(),
    MasterOrderShippingCity: String(addr.city || "").trim(),
    totalNumOfBoxes: 1,
    boxes: [
      {
        weight_unit: "kg",
        dimension_unit: "cm",
        noOfBoxes: 1,
        dimensions: [
          {
            length: Math.max(1, Math.round(params.packageLengthCm)),
            breadth: Math.max(1, Math.round(params.packageBreadthCm)),
            height: Math.max(1, Math.round(params.packageHeightCm)),
            weight: Math.max(0.1, Number(params.packageWeightKg) || 0.5),
          },
        ],
        products,
      },
    ],
  };
}

export async function getBigshipCourierRates(token: string, customGlobalOrderId: string): Promise<BigshipRateOption[]> {
  const res = await bigshipRequest(`/api/outbound/courier-wise-shipment-cost`, {
    method: "POST",
    token,
    jsonBody: { MasterCustomOrderId: customGlobalOrderId },
  });
  const rates = res?.data?.calculatedRates || [];
  return rates.map(normalizeRateOption).filter((r: BigshipRateOption | null): r is BigshipRateOption => r !== null);
}

export async function downloadBigshipDocument(
  token: string,
  customGlobalOrderId: string,
  documentType: "label" | "manifest" | "invoice" | "ewaybill"
): Promise<{ url: string; fileExtension: string }> {
  const query = new URLSearchParams({
    CustomGlobalOrderId: customGlobalOrderId,
    document_type: documentType,
  });
  const res = await bigshipRequest(`/api/outbound/download-shipment-documents?${query.toString()}`, {
    method: "GET",
    token,
  });

  const url = res?.data?.AttachmentData;
  if (!url) {
    throw new Error(res?.message || `Bigship ${documentType} document is not available yet.`);
  }

  return {
    url: String(url),
    fileExtension: String(res?.data?.File_extention || "application/pdf"),
  };
}

export async function bookOrderOnBigship(params: {
  supabase: any;
  orderId: string;
  explicitCourierId?: number | null;
  forceRetry?: boolean;
  actorUserId?: string | null;
}): Promise<BigshipBookingResult> {
  const { supabase, orderId } = params;

  try {
    // 1. Load order, items, existing delivery record, and Bigship settings
    const [{ data: order, error: orderErr }, { data: orderItems }, { data: existingDelivery }, { data: settingsRows }] =
      await Promise.all([
        supabase
          .from("orders")
          .select("id, user_id, status, subtotal, shipping, discount, total, created_at, address_snapshot, stripe_session_id")
          .eq("id", orderId)
          .maybeSingle(),
        supabase
          .from("order_items")
          .select("id, product_id, bundle_id, product_name, price, quantity, product:products(weight_grams, length_cm, width_cm, height_cm), bundle:product_bundles(weight_grams, length_cm, width_cm, height_cm, bundle_items(product_id, quantity))")
          .eq("order_id", orderId),
        supabase
          .from("deliveries")
          .select("id, tracking_id, carrier, status, timeline, bigship_order_id, bigship_courier_id, bigship_rate, bigship_sync_status")
          .eq("order_id", orderId)
          .maybeSingle(),
        supabase
          .from("site_settings")
          .select("key, value")
          .in("key", [
            "bigship_auto_dispatch",
            "bigship_courier_mode",
            "bigship_warehouse_id",
            "bigship_package_weight_kg",
            "bigship_package_length_cm",
            "bigship_package_breadth_cm",
            "bigship_package_height_cm",
            "bigship_risk_type_id",
            "gstin",
          ]),
      ]);

    if (orderErr || !order) {
      return { success: false, orderId, error: orderErr?.message || "Order not found." };
    }

    if (["cancelled", "refunded", "pending"].includes(order.status)) {
      return {
        success: false,
        orderId,
        error: `Cannot create Bigship shipment while order status is "${order.status}".`,
      };
    }

    if (
      !params.forceRetry &&
      existingDelivery?.bigship_sync_status === "booked" &&
      existingDelivery?.tracking_id &&
      existingDelivery?.bigship_order_id
    ) {
      return {
        success: true,
        alreadyBooked: true,
        orderId,
        customGlobalOrderId: existingDelivery.bigship_order_id,
        awb: existingDelivery.tracking_id,
        carrier: existingDelivery.carrier,
        courierId: existingDelivery.bigship_courier_id,
        rate: existingDelivery.bigship_rate,
      };
    }

    const settings = new Map((settingsRows || []).map((r: any) => [r.key, r.value]));
    const preference = (settings.get("bigship_courier_mode") || "ekart_cheapest") as BigshipCourierPreference;
    const configuredWarehouseId = Number(
      readEnv("BIGSHIP_WAREHOUSE_ID") || settings.get("bigship_warehouse_id") || 0
    );
    const fallbackParcel: ParcelDimensionFallback = {
      weightKg: Math.max(0.1, Number(settings.get("bigship_package_weight_kg")) || 0.25),
      lengthCm: Math.max(1, Number(settings.get("bigship_package_length_cm")) || 15),
      breadthCm: Math.max(1, Number(settings.get("bigship_package_breadth_cm")) || 12),
      heightCm: Math.max(1, Number(settings.get("bigship_package_height_cm")) || 8),
    };
    const parcel = calculateOrderParcelDimensions(orderItems || [], fallbackParcel);
    const weightKg = parcel.weightKg;
    const lengthCm = parcel.lengthCm;
    const breadthCm = parcel.breadthCm;
    const heightCm = parcel.heightCm;
    const riskTypeId = String(settings.get("bigship_risk_type_id") || "2");

    // 2. Authenticate with Bigship
    const token = await loginBigship();

    // 3. Ensure pickup warehouse ID
    let warehouseId = Number.isFinite(configuredWarehouseId) && configuredWarehouseId > 0 ? configuredWarehouseId : 0;
    if (!warehouseId) {
      const warehouses = await listBigshipWarehouses(token);
      if (warehouses.length > 0 && warehouses[0]?.warehouseId) {
        warehouseId = Number(warehouses[0].warehouseId);
      }
    }
    if (!warehouseId) {
      throw new Error("No active Bigship pickup warehouse found. Configure Pickup Warehouse ID in Admin Settings.");
    }

    // 4. Create Bigship Draft Order (if not already drafted in a prior partial run)
    let customGlobalOrderId = existingDelivery?.bigship_order_id ? String(existingDelivery.bigship_order_id) : "";
    if (!customGlobalOrderId) {
      const isCod = !String(order.stripe_session_id || "").startsWith("pay_");
      const paymentModeId = await resolveBigshipPaymentModeId(token, isCod);
      const createPayload = buildBigshipDomesticB2cPayload({
        order,
        orderItems: orderItems || [],
        warehouseId,
        paymentModeId,
        packageWeightKg: weightKg,
        packageLengthCm: lengthCm,
        packageBreadthCm: breadthCm,
        packageHeightCm: heightCm,
      });

      const created = await bigshipRequest(`/api/outbound/create-order`, {
        method: "POST",
        token,
        jsonBody: createPayload,
      });

      customGlobalOrderId = String(created?.data?.CustomGlobalOrderId || "").trim();
      if (!customGlobalOrderId) {
        throw new Error(created?.message || "Bigship create-order succeeded without returning CustomGlobalOrderId.");
      }

      // Persist draft order ID immediately to prevent duplicate drafts on retry
      await supabase.from("deliveries").upsert(
        {
          order_id: orderId,
          status: existingDelivery?.status || "placed",
          bigship_order_id: customGlobalOrderId,
          bigship_sync_status: "draft_created",
          bigship_error: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "order_id" }
      );
    }

    // 5. Fetch courier rates & pick cheapest Ekart (with fallback to cheapest if configured)
    const rateRes = await bigshipRequest(`/api/outbound/courier-wise-shipment-cost`, {
      method: "POST",
      token,
      jsonBody: { MasterCustomOrderId: customGlobalOrderId },
    });
    const rawRates = rateRes?.data?.calculatedRates || [];
    const { selected, fallbackUsed, sortedRates } = selectPreferredBigshipCourier(
      rawRates,
      preference,
      params.explicitCourierId
    );

    // 6. Place / Manifest Order on Bigship (multipart/form-data for domestic_b2c)
    // Always attach a generated PDF invoice as InvoiceData when invoiceType="uploaded",
    // because Bigship validates "Invoice file data is mandatory." in production.
    const addrSnap = (order.address_snapshot || {}) as Record<string, any>;
    const invoiceNo = `LK-${String(order.id).slice(0, 8).toUpperCase()}`;
    const invoicePdfBytes = buildBigshipInvoicePdf({
      invoiceNo,
      orderDate: formatBigshipUtcDate(order.created_at),
      customerName: String(addrSnap.full_name || addrSnap.name || "Customer"),
      shippingAddress: [
        addrSnap.address_line1 || addrSnap.address,
        addrSnap.address_line2,
        addrSnap.city,
        addrSnap.state,
        addrSnap.pincode,
      ]
        .filter(Boolean)
        .join(", "),
      items: (orderItems || []).map((it: any) => ({
        name: String(it.product_name || "Wellness Product"),
        quantity: Number(it.quantity) || 1,
        price: Number(it.price) || 0,
      })),
      totalAmount: Number(order.total || order.subtotal || 0),
      gstin: settings.get("gstin") || "07AANFL1400G1ZO",
    });

    const formData = new FormData();
    formData.append("MasterCustomOrderId", customGlobalOrderId);
    formData.append("courierId", String(selected.courierId));
    formData.append("invoiceType", "uploaded");
    formData.append(
      "InvoiceData",
      new Blob([invoicePdfBytes], { type: "application/pdf" }),
      `${invoiceNo}.pdf`
    );
    formData.append("riskTypeId", riskTypeId);

    const placeRes = await bigshipRequest(`/api/outbound/place-order`, {
      method: "POST",
      token,
      formData,
    });

    let awb = String(placeRes?.data?.awb_assigned || "").trim();
    if (!awb) {
      // Fallback: check order-shipment-details in case AWB is allocated asynchronously
      try {
        const detailRes = await bigshipRequest(
          `/api/outbound/order-shipment-details?MasterCustomOrderId=${encodeURIComponent(customGlobalOrderId)}`,
          { method: "GET", token }
        );
        awb = String(detailRes?.data?.getOrderDetails?.AwbNumber || "").trim();
      } catch {
        // Leave reference_number fallback if AWB pending allocation
      }
    }

    const trackingValue = awb || (placeRes?.data?.reference_number ? String(placeRes.data.reference_number) : "");
    const nowIso = new Date().toISOString();
    const existingTimeline = Array.isArray(existingDelivery?.timeline) ? existingDelivery.timeline : [];
    const nextTimeline = [
      ...existingTimeline,
      {
        status: "packed",
        timestamp: nowIso,
        message: `Booked on Bigship (#${customGlobalOrderId}) via ${selected.courierName} (₹${selected.freight.toFixed(2)})${
          trackingValue ? ` — AWB: ${trackingValue}` : ""
        }`,
      },
    ];

    await supabase.from("deliveries").upsert(
      {
        order_id: orderId,
        tracking_id: trackingValue || existingDelivery?.tracking_id || null,
        carrier: selected.courierName,
        status: "packed",
        bigship_order_id: customGlobalOrderId,
        bigship_courier_id: selected.courierId,
        bigship_rate: selected.freight,
        bigship_sync_status: "booked",
        bigship_error: null,
        bigship_booked_at: nowIso,
        timeline: nextTimeline,
        updated_at: nowIso,
      },
      { onConflict: "order_id" }
    );

    if (params.actorUserId) {
      await supabase.from("admin_activity_log").insert({
        admin_id: params.actorUserId,
        action: "bigship_book",
        entity_type: "delivery",
        entity_id: orderId,
        details: {
          customGlobalOrderId,
          awb: trackingValue,
          courier: selected.courierName,
          courierId: selected.courierId,
          rate: selected.freight,
          fallbackUsed,
        },
      });
    }

    return {
      success: true,
      orderId,
      customGlobalOrderId,
      awb: trackingValue,
      carrier: selected.courierName,
      courierId: selected.courierId,
      rate: selected.freight,
      fallbackUsed,
      availableRates: sortedRates,
    };
  } catch (err: any) {
    const errMsg = err instanceof Error ? err.message : String(err || "Bigship automation error");
    try {
      await supabase.from("deliveries").upsert(
        {
          order_id: orderId,
          bigship_sync_status: "failed",
          bigship_error: errMsg.slice(0, 500),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "order_id" }
      );
    } catch {
      // Ignore secondary DB failure while surfacing error
    }
    return {
      success: false,
      orderId,
      error: errMsg,
    };
  }
}

export interface BigshipCancelResult {
  success: boolean;
  skipped?: boolean;
  orderId: string;
  customGlobalOrderId?: string | null;
  error?: string;
}

/**
 * Cancels an already-booked shipment on Bigship (before Rider-Assigned pickup).
 * Non-fatal to DB cancellation: surfaces detailed error if Bigship rejects cancellation.
 */
export async function cancelOrderOnBigship(params: {
  supabase: any;
  orderId: string;
  actorUserId?: string | null;
}): Promise<BigshipCancelResult> {
  const { supabase, orderId } = params;
  try {
    const { data: delivery } = await supabase
      .from("deliveries")
      .select("id, bigship_order_id, bigship_sync_status, tracking_id, carrier, status, timeline")
      .eq("order_id", orderId)
      .maybeSingle();

    if (!delivery?.bigship_order_id || delivery.bigship_sync_status === "cancelled") {
      return { success: true, skipped: true, orderId };
    }

    const customGlobalOrderId = String(delivery.bigship_order_id).trim();
    const credStatus = getBigshipCredentialStatus();
    if (!credStatus.readyForAutoBooking) {
      return {
        success: false,
        orderId,
        customGlobalOrderId,
        error: `Bigship credentials missing: ${credStatus.missingSecrets.join(", ")}`,
      };
    }

    const token = await loginBigship();
    await bigshipRequest(`/api/outbound/cancel-order`, {
      method: "POST",
      token,
      jsonBody: { CustomGlobalOrderId: customGlobalOrderId },
    });

    const nowIso = new Date().toISOString();
    const existingTimeline = Array.isArray(delivery.timeline) ? delivery.timeline : [];
    await supabase
      .from("deliveries")
      .update({
        status: "returned",
        bigship_sync_status: "cancelled",
        bigship_error: null,
        timeline: [
          ...existingTimeline,
          {
            status: "returned",
            timestamp: nowIso,
            message: `Cancelled shipment on Bigship (#${customGlobalOrderId})`,
          },
        ],
        updated_at: nowIso,
      })
      .eq("order_id", orderId);

    if (params.actorUserId) {
      await supabase.from("admin_activity_log").insert({
        admin_id: params.actorUserId,
        action: "bigship_cancel",
        entity_type: "delivery",
        entity_id: orderId,
        details: {
          customGlobalOrderId,
          awb: delivery.tracking_id || null,
          carrier: delivery.carrier || null,
        },
      });
    }

    return {
      success: true,
      orderId,
      customGlobalOrderId,
    };
  } catch (err: any) {
    const errMsg = err instanceof Error ? err.message : String(err || "Bigship cancel-order failed");
    try {
      await supabase
        .from("deliveries")
        .update({
          bigship_error: errMsg.slice(0, 500),
          updated_at: new Date().toISOString(),
        })
        .eq("order_id", orderId);
    } catch {
      // Ignore secondary DB failure while surfacing error
    }
    return {
      success: false,
      orderId,
      error: errMsg,
    };
  }
}
