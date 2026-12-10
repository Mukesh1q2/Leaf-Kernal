// Supabase Edge Functions Shared Module: Order Notifications & Gmail API
// Handles HTML sanitization, RFC 2822 MIME formatting, Base64URL encoding,
// Google OAuth 2.0 token exchange, database-backed atomic idempotent delivery,
// customer lifecycle emails, and admin in-app staff notifications.

export interface OrderItemRecord {
  product_name: string;
  quantity: number;
  price: number;
  bundle_name?: string | null;
}

export interface AddressSnapshot {
  name?: string;
  full_name?: string;
  street?: string;
  address_line1?: string;
  address_line2?: string;
  city?: string;
  state?: string;
  pincode?: string;
  phone?: string;
  email?: string;
}

export interface OrderRecord {
  id: string;
  user_id?: string | null;
  total: number;
  subtotal: number;
  shipping?: number;
  discount?: number;
  created_at?: string;
  address_snapshot?: AddressSnapshot | null;
  customer_email_status?: string;
  admin_email_status?: string;
}

export type OrderEmailNotificationType =
  | "customer_confirmation"
  | "admin_notification"
  | "customer_shipping_update"
  | "customer_delivery_update"
  | "customer_cancellation"
  | "customer_refund";

export interface EmailDispatchResult {
  status: "sent" | "failed" | "skipped";
  provider?: "gmail_api" | "resend" | "sendgrid" | "none";
  messageId?: string;
  error?: string;
  reason?: string;
  sent_at?: string;
}

export interface NotificationBatchResult {
  customer: EmailDispatchResult;
  admin: EmailDispatchResult;
}

/**
 * Escapes HTML special characters to prevent markup/XSS injection in transactional emails.
 */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Normalizes both { name, street } and { full_name, address_line1 } address snapshots.
 */
export function normalizeAddressSnapshot(raw?: AddressSnapshot | null) {
  const addr = raw || {};
  return {
    name: (addr.name || addr.full_name || "").trim(),
    email: (addr.email || "").trim(),
    phone: (addr.phone || "").trim(),
    street: (addr.street || addr.address_line1 || "").trim(),
    line2: (addr.address_line2 || "").trim(),
    city: (addr.city || "").trim(),
    state: (addr.state || "").trim(),
    pincode: (addr.pincode || "").trim(),
  };
}

/**
 * Safely encodes a UTF-8 string to RFC 4648 URL-safe Base64 without padding.
 */
export function encodeBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/**
 * Encodes non-ASCII characters in MIME email subject line according to RFC 2047.
 */
export function formatMimeHeaderSubject(subject: string): string {
  if (/[\u0080-\uffff]/.test(subject)) {
    const bytes = new TextEncoder().encode(subject);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return `=?UTF-8?B?${btoa(binary)}?=`;
  }
  return subject;
}

/**
 * Constructs an RFC 2822 compliant MIME email string.
 */
export function createMimeEmail(params: {
  from: string;
  to: string;
  subject: string;
  html: string;
}): string {
  const dateStr = new Date().toUTCString();
  const encodedSubject = formatMimeHeaderSubject(params.subject);

  return [
    `From: ${params.from}`,
    `To: ${params.to}`,
    `Subject: ${encodedSubject}`,
    `Date: ${dateStr}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/html; charset=UTF-8`,
    `Content-Transfer-Encoding: 8bit`,
    ``,
    params.html,
  ].join("\r\n");
}

/**
 * Exchanges Google OAuth 2.0 refresh token for an access token via Google OAuth token endpoint.
 */
export async function fetchGmailAccessToken(config: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}): Promise<string> {
  const params = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: config.refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
  });

  if (!res.ok) {
    const errorBody = await res.text();
    throw new Error(`Gmail OAuth token exchange failed (HTTP ${res.status}): ${errorBody}`);
  }

  const data = await res.json();
  if (!data.access_token) {
    throw new Error("Gmail OAuth response did not contain access_token");
  }

  return data.access_token;
}

/**
 * Sends a raw MIME email via the Gmail REST API over HTTPS.
 */
export async function sendGmailMessage(params: {
  accessToken: string;
  rawMime: string;
}): Promise<{ id: string; threadId?: string }> {
  const base64Url = encodeBase64Url(params.rawMime);

  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${params.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ raw: base64Url }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gmail API send failed (HTTP ${res.status}): ${errText}`);
  }

  const json = await res.json();
  return { id: json.id, threadId: json.threadId };
}

function renderShippingBlockHtml(addr: ReturnType<typeof normalizeAddressSnapshot>): string {
  if (!addr.street && !addr.city && !addr.pincode && !addr.phone) {
    return `<p style="margin: 0; font-size: 13px; color: #718096;">Shipping address details unavailable on file.</p>`;
  }
  const cityStatePin = [addr.city, addr.state].filter(Boolean).join(", ") +
    (addr.pincode ? ` - ${escapeHtml(addr.pincode)}` : "");
  return `
    <p style="margin: 0; font-size: 13px; line-height: 1.5; color: #4a5568;">
      ${addr.street ? `${escapeHtml(addr.street)}<br>` : ""}
      ${addr.line2 ? `${escapeHtml(addr.line2)}<br>` : ""}
      ${cityStatePin ? `${cityStatePin}<br>` : ""}
      Phone: ${escapeHtml(addr.phone || "—")}
    </p>`;
}

/**
 * Builds HTML template for Customer Order Confirmation.
 */
export function buildCustomerOrderEmailHtml(params: {
  order: OrderRecord;
  items: OrderItemRecord[];
  paymentId: string;
  siteUrl: string;
}): string {
  const { order, items, paymentId, siteUrl } = params;
  const addr = normalizeAddressSnapshot(order.address_snapshot);
  const customerName = escapeHtml(addr.name || "Valued Customer");
  const shortOrderId = escapeHtml(order.id.slice(0, 8).toUpperCase());
  const trackingUrl = `${siteUrl.replace(/\/+$/, "")}/track/${encodeURIComponent(order.id)}${addr.email ? `?email=${encodeURIComponent(addr.email)}` : ""}`;

  const itemsHtml = (items || [])
    .map((item) => {
      const qty = Number(item.quantity || 1);
      const lineTotal = Number(item.price || 0) * qty;
      return `
      <tr>
        <td style="padding: 10px 0; border-bottom: 1px solid #f0ede6; font-size: 14px; color: #2d3748;">
          <strong>${escapeHtml(item.product_name || "Superfood Product")}</strong>
          ${item.bundle_name ? `<div style="font-size: 11px; color: #718096;">Part of ${escapeHtml(item.bundle_name)}</div>` : ""}
        </td>
        <td style="padding: 10px 0; border-bottom: 1px solid #f0ede6; font-size: 14px; color: #4a5568; text-align: center;">
          × ${qty}
        </td>
        <td style="padding: 10px 0; border-bottom: 1px solid #f0ede6; font-size: 14px; color: #1b3b22; text-align: right; font-weight: 600;">
          ₹${lineTotal.toFixed(2)}
        </td>
      </tr>`;
    })
    .join("");

  const subtotal = Number(order.subtotal || 0).toFixed(2);
  const shipping = Number(order.shipping || 0);
  const discount = Number(order.discount || 0);
  const total = Number(order.total || 0).toFixed(2);
  const orderDate = order.created_at
    ? new Date(order.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
    : new Date().toLocaleDateString("en-IN");

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Order Confirmed - Leaf &amp; Kernel</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #faf8f5; margin: 0; padding: 24px; color: #2d3748;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e2dcd2;">
    <tr>
      <td style="background-color: #1b3b22; padding: 28px; text-align: center;">
        <h1 style="color: #ffffff; margin: 0; font-size: 24px; font-weight: 700; letter-spacing: 0.5px;">LEAF &amp; KERNEL</h1>
        <p style="color: #d4af37; margin: 4px 0 0 0; font-size: 12px; letter-spacing: 1.5px; text-transform: uppercase;">UVEDIQ · Plant-Powered Ayurvedic Superfoods</p>
      </td>
    </tr>
    <tr>
      <td style="padding: 32px 28px 20px 28px;">
        <div style="background-color: #f4f8f4; border-left: 4px solid #1b3b22; padding: 16px 20px; border-radius: 4px; margin-bottom: 24px;">
          <p style="margin: 0; font-size: 16px; color: #1b3b22; font-weight: 600;">✓ Payment Verified &amp; Order Confirmed</p>
          <p style="margin: 4px 0 0 0; font-size: 13px; color: #4a5568;">Order ID: <strong>#${shortOrderId}</strong> · Date: ${escapeHtml(orderDate)} · Payment ID: ${escapeHtml(paymentId)}</p>
        </div>
        <p style="font-size: 15px; line-height: 1.6; margin: 0 0 16px 0;">Dear ${customerName},</p>
        <p style="font-size: 14px; line-height: 1.6; margin: 0 0 24px 0; color: #4a5568;">
          Thank you for choosing Leaf &amp; Kernel! We have received your payment, and your authentic Ayurvedic superfoods are now being prepared for doorstep dispatch.
        </p>
        <h3 style="font-size: 15px; margin: 0 0 12px 0; color: #1b3b22; border-bottom: 2px solid #1b3b22; padding-bottom: 6px;">Order Summary</h3>
        <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom: 20px;">
          ${itemsHtml}
          <tr>
            <td colspan="2" style="padding-top: 12px; font-size: 13px; color: #718096; text-align: right;">Subtotal:</td>
            <td style="padding-top: 12px; font-size: 13px; color: #2d3748; text-align: right; font-weight: 500;">₹${subtotal}</td>
          </tr>
          ${discount > 0
      ? `<tr>
                  <td colspan="2" style="padding-top: 4px; font-size: 13px; color: #38a169; text-align: right;">Discount:</td>
                  <td style="padding-top: 4px; font-size: 13px; color: #38a169; text-align: right; font-weight: 500;">-₹${discount.toFixed(2)}</td>
                </tr>`
      : ""
    }
          <tr>
            <td colspan="2" style="padding-top: 4px; font-size: 13px; color: #718096; text-align: right;">Shipping:</td>
            <td style="padding-top: 4px; font-size: 13px; color: #2d3748; text-align: right; font-weight: 500;">${shipping === 0 ? "FREE" : "₹" + shipping.toFixed(2)}</td>
          </tr>
          <tr>
            <td colspan="2" style="padding-top: 8px; font-size: 16px; color: #1b3b22; text-align: right; font-weight: 700;">Total Paid:</td>
            <td style="padding-top: 8px; font-size: 16px; color: #1b3b22; text-align: right; font-weight: 700;">₹${total}</td>
          </tr>
        </table>
        <div style="background-color: #faf8f5; border: 1px solid #e2dcd2; border-radius: 8px; padding: 16px; margin-bottom: 28px;">
          <p style="margin: 0 0 6px 0; font-size: 13px; font-weight: 600; color: #1b3b22; text-transform: uppercase; letter-spacing: 0.5px;">Shipping Address</p>
          ${renderShippingBlockHtml(addr)}
        </div>
        <div style="text-align: center; margin: 32px 0 20px 0;">
          <a href="${trackingUrl}" style="background-color: #1b3b22; color: #ffffff; text-decoration: none; padding: 13px 28px; border-radius: 6px; font-size: 14px; font-weight: 600; display: inline-block;">
            Track Your Shipment Online →
          </a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="background-color: #f7f5f0; padding: 24px; border-top: 1px solid #e2dcd2; text-align: center; font-size: 11px; color: #718096; line-height: 1.6;">
        <p style="margin: 0 0 4px 0;"><strong>LEAF AND KERNEL SUPERFOODS COMPANY</strong> (Brand: UVEDIQ)</p>
        <p style="margin: 0 0 4px 0;">Shop No. 4, Ground Floor, F-8/25, Sector 15, Rohini, New Delhi – 110089, India</p>
        <p style="margin: 0;">Need assistance? Reply to this email or contact <a href="mailto:customercare@leafandkernel.com" style="color: #1b3b22;">customercare@leafandkernel.com</a></p>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Builds HTML template for Admin New Order Notification.
 * Strictly excludes private keys, secrets, and raw webhook signatures.
 */
export function buildAdminOrderEmailHtml(params: {
  order: OrderRecord;
  items: OrderItemRecord[];
  paymentId: string;
  siteUrl: string;
}): string {
  const { order, items, paymentId, siteUrl } = params;
  const addr = normalizeAddressSnapshot(order.address_snapshot);
  const shortOrderId = escapeHtml(order.id.slice(0, 8).toUpperCase());
  const adminDashboardUrl = `${siteUrl.replace(/\/+$/, "")}/admin/orders`;
  const orderDate = order.created_at
    ? new Date(order.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
    : new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

  const itemsHtml = (items || [])
    .map((item) => {
      const qty = Number(item.quantity || 1);
      const lineTotal = Number(item.price || 0) * qty;
      return `
      <tr>
        <td style="padding: 8px 0; border-bottom: 1px solid #eee; font-size: 13px;">${escapeHtml(item.product_name || "Product")}</td>
        <td style="padding: 8px 0; border-bottom: 1px solid #eee; font-size: 13px; text-align: center;">× ${qty}</td>
        <td style="padding: 8px 0; border-bottom: 1px solid #eee; font-size: 13px; text-align: right; font-weight: 600;">₹${lineTotal.toFixed(2)}</td>
      </tr>`;
    })
    .join("");

  const formattedAddress = [addr.street, addr.line2, addr.city, addr.state, addr.pincode]
    .filter(Boolean)
    .map(escapeHtml)
    .join(", ");

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>New Order #${shortOrderId} Received</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f7f9fa; margin: 0; padding: 20px; color: #2d3748;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; border: 1px solid #e2e8f0; overflow: hidden;">
    <tr>
      <td style="background-color: #1b3b22; padding: 20px 24px; color: #ffffff;">
        <h2 style="margin: 0; font-size: 20px;">🛒 New Paid Order Received</h2>
        <p style="margin: 4px 0 0 0; font-size: 13px; color: #d4af37;">Order ID: #${shortOrderId} · ${escapeHtml(orderDate)} IST</p>
      </td>
    </tr>
    <tr>
      <td style="padding: 24px;">
        <div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; padding: 12px 16px; margin-bottom: 20px;">
          <p style="margin: 0; font-size: 14px; color: #166534; font-weight: 600;">Payment Successful via Razorpay</p>
          <p style="margin: 4px 0 0 0; font-size: 12px; color: #15803d;">Payment ID: <code>${escapeHtml(paymentId)}</code> · Total Amount: <strong>₹${Number(order.total).toFixed(2)}</strong></p>
        </div>

        <h3 style="font-size: 14px; margin: 0 0 8px 0; color: #1b3b22; text-transform: uppercase;">Customer Details</h3>
        <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom: 20px; font-size: 13px; color: #4a5568;">
          <tr><td style="padding: 3px 0; width: 100px; font-weight: 600;">Name:</td><td>${escapeHtml(addr.name || "—")}</td></tr>
          <tr><td style="padding: 3px 0; font-weight: 600;">Email:</td><td><a href="mailto:${escapeHtml(addr.email)}" style="color: #1b3b22;">${escapeHtml(addr.email || "—")}</a></td></tr>
          <tr><td style="padding: 3px 0; font-weight: 600;">Phone:</td><td>${escapeHtml(addr.phone || "—")}</td></tr>
          <tr><td style="padding: 3px 0; font-weight: 600; vertical-align: top;">Shipping To:</td><td>${formattedAddress || "—"}</td></tr>
        </table>

        <h3 style="font-size: 14px; margin: 0 0 8px 0; color: #1b3b22; text-transform: uppercase;">Line Items</h3>
        <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom: 20px;">
          <thead>
            <tr style="border-bottom: 2px solid #e2e8f0; font-size: 12px; color: #718096; text-align: left;">
              <th style="padding-bottom: 6px;">Product</th>
              <th style="padding-bottom: 6px; text-align: center;">Qty</th>
              <th style="padding-bottom: 6px; text-align: right;">Total</th>
            </tr>
          </thead>
          <tbody>
            ${itemsHtml}
          </tbody>
        </table>

        <div style="text-align: center; margin-top: 24px;">
          <a href="${adminDashboardUrl}" style="background-color: #1b3b22; color: #ffffff; text-decoration: none; padding: 10px 24px; border-radius: 6px; font-size: 13px; font-weight: 600; display: inline-block;">
            Open in Admin Orders Portal →
          </a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="background-color: #f8fafc; padding: 14px 24px; border-top: 1px solid #e2e8f0; font-size: 11px; color: #94a3b8; text-align: center;">
        Leaf &amp; Kernel Automated Store Notifications · Internal Admin Notice
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Builds customer lifecycle emails for shipped, delivered, cancelled, and refunded events.
 */
export function buildLifecycleEmail(params: {
  order: OrderRecord;
  eventType: Exclude<OrderEmailNotificationType, "customer_confirmation" | "admin_notification">;
  siteUrl: string;
  trackingId?: string | null;
  carrier?: string | null;
  reason?: string | null;
  refundAmount?: number | null;
}): { subject: string; html: string } {
  const { order, eventType, siteUrl, trackingId, carrier, reason, refundAmount } = params;
  const addr = normalizeAddressSnapshot(order.address_snapshot);
  const customerName = escapeHtml(addr.name || "Valued Customer");
  const shortOrderId = escapeHtml(order.id.slice(0, 8).toUpperCase());
  const trackingUrl = `${siteUrl.replace(/\/+$/, "")}/track/${encodeURIComponent(order.id)}${addr.email ? `?email=${encodeURIComponent(addr.email)}` : ""}`;

  let subject = `Update on Your UVEDIQ Order #${shortOrderId}`;
  let heading = "Order Update";
  let bodyCopy = "";

  if (eventType === "customer_shipping_update") {
    subject = `Your UVEDIQ Order #${shortOrderId} Has Shipped!`;
    heading = "🚚 Your Order Is On the Way";
    bodyCopy = `Great news! Your order <strong>#${shortOrderId}</strong> has been dispatched${carrier ? ` via <strong>${escapeHtml(carrier)}</strong>` : ""}.${trackingId ? ` Your AWB tracking number is <strong style="font-family: monospace;">${escapeHtml(trackingId)}</strong>.` : ""}`;
  } else if (eventType === "customer_delivery_update") {
    subject = `Delivered: Your UVEDIQ Order #${shortOrderId}`;
    heading = "✅ Your Order Has Been Delivered";
    bodyCopy = `Your order <strong>#${shortOrderId}</strong> has been delivered. We hope you enjoy your UVEDIQ plant-powered superfoods!`;
  } else if (eventType === "customer_cancellation") {
    subject = `Order Cancelled: #${shortOrderId} - Leaf & Kernel`;
    heading = "Order Cancelled";
    bodyCopy = `Your order <strong>#${shortOrderId}</strong> has been cancelled.${reason ? ` Reason: ${escapeHtml(reason)}.` : ""} If a payment was captured, your refund will be processed to the original payment method within 5–10 business days.`;
  } else if (eventType === "customer_refund") {
    const amt = Number(refundAmount ?? order.total ?? 0).toFixed(2);
    subject = `Refund Processed for Order #${shortOrderId} - Leaf & Kernel`;
    heading = "💳 Refund Processed";
    bodyCopy = `A refund of <strong>₹${amt}</strong> for order <strong>#${shortOrderId}</strong> has been processed by Razorpay. Please allow 5–7 business days for your bank or UPI provider to credit the funds.`;
  }

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #faf8f5; margin: 0; padding: 24px; color: #2d3748;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e2dcd2;">
    <tr>
      <td style="background-color: #1b3b22; padding: 24px; text-align: center;">
        <h1 style="color: #ffffff; margin: 0; font-size: 22px; font-weight: 700;">LEAF &amp; KERNEL</h1>
        <p style="color: #d4af37; margin: 4px 0 0 0; font-size: 11px; letter-spacing: 1.5px; text-transform: uppercase;">UVEDIQ · Superfood Wellness</p>
      </td>
    </tr>
    <tr>
      <td style="padding: 28px;">
        <h2 style="margin: 0 0 12px 0; font-size: 18px; color: #1b3b22;">${heading}</h2>
        <p style="font-size: 14px; line-height: 1.6; margin: 0 0 12px 0;">Dear ${customerName},</p>
        <p style="font-size: 14px; line-height: 1.6; color: #4a5568; margin: 0 0 24px 0;">${bodyCopy}</p>
        <div style="text-align: center; margin: 24px 0;">
          <a href="${trackingUrl}" style="background-color: #1b3b22; color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 6px; font-size: 14px; font-weight: 600; display: inline-block;">
            View Order Status →
          </a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="background-color: #f7f5f0; padding: 18px; border-top: 1px solid #e2dcd2; text-align: center; font-size: 11px; color: #718096;">
        LEAF AND KERNEL SUPERFOODS COMPANY · <a href="mailto:customercare@leafandkernel.com" style="color: #1b3b22;">customercare@leafandkernel.com</a>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html };
}

export function detectConfiguredProviderName(): "gmail_api" | "resend" | "sendgrid" {
  if (
    Deno.env.get("GMAIL_CLIENT_ID") &&
    Deno.env.get("GMAIL_CLIENT_SECRET") &&
    Deno.env.get("GMAIL_REFRESH_TOKEN")
  ) {
    return "gmail_api";
  }
  if (Deno.env.get("RESEND_API_KEY")) return "resend";
  if (Deno.env.get("SENDGRID_API_KEY")) return "sendgrid";
  return "gmail_api";
}

/**
 * Dispatches an email via the best available email provider:
 * Gmail API -> Resend API -> SendGrid API.
 */
export async function sendEmailViaConfiguredProvider(params: {
  to: string;
  fromName: string;
  fromEmail: string;
  subject: string;
  html: string;
}): Promise<{ success: boolean; provider: "gmail_api" | "resend" | "sendgrid"; messageId?: string; error?: string }> {
  const gmailClientId = Deno.env.get("GMAIL_CLIENT_ID");
  const gmailClientSecret = Deno.env.get("GMAIL_CLIENT_SECRET");
  const gmailRefreshToken = Deno.env.get("GMAIL_REFRESH_TOKEN");

  if (gmailClientId && gmailClientSecret && gmailRefreshToken) {
    try {
      const accessToken = await fetchGmailAccessToken({
        clientId: gmailClientId,
        clientSecret: gmailClientSecret,
        refreshToken: gmailRefreshToken,
      });

      const rawMime = createMimeEmail({
        from: `${params.fromName} <${params.fromEmail}>`,
        to: params.to,
        subject: params.subject,
        html: params.html,
      });

      const result = await sendGmailMessage({
        accessToken,
        rawMime,
      });

      return {
        success: true,
        provider: "gmail_api",
        messageId: result.id,
      };
    } catch (err: any) {
      console.error("[GMAIL API ERROR]", err.message);
      return {
        success: false,
        provider: "gmail_api",
        error: err.message,
      };
    }
  }

  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  if (resendApiKey) {
    try {
      const fromAddress = Deno.env.get("RESEND_FROM_EMAIL") ||
        (Deno.env.get("RESEND_DOMAIN_VERIFIED") === "true"
          ? `${params.fromName} <${params.fromEmail}>`
          : "Leaf & Kernel <onboarding@resend.dev>");

      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [params.to],
          subject: params.subject,
          html: params.html,
        }),
      });

      if (!res.ok) {
        const errorText = await res.text();
        return { success: false, provider: "resend", error: `Resend API HTTP ${res.status}: ${errorText}` };
      }

      const json = await res.json();
      return { success: true, provider: "resend", messageId: json.id };
    } catch (err: any) {
      return { success: false, provider: "resend", error: err.message };
    }
  }

  const sendgridApiKey = Deno.env.get("SENDGRID_API_KEY");
  if (sendgridApiKey) {
    try {
      const res = await fetch("https://api.sendgrid.com/v3/mail/send", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${sendgridApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: params.to }] }],
          from: { email: params.fromEmail, name: params.fromName },
          subject: params.subject,
          content: [{ type: "text/html", value: params.html }],
        }),
      });

      if (!res.ok) {
        const errorText = await res.text();
        return { success: false, provider: "sendgrid", error: `SendGrid HTTP ${res.status}: ${errorText}` };
      }

      return { success: true, provider: "sendgrid", messageId: res.headers.get("x-message-id") || "sent" };
    } catch (err: any) {
      return { success: false, provider: "sendgrid", error: err.message };
    }
  }

  return {
    success: false,
    provider: "gmail_api",
    error: "Missing email provider credentials. Configure GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, and GMAIL_REFRESH_TOKEN in Supabase Secrets.",
  };
}

/**
 * Resolves customer email from explicit arg, address_snapshot, or auth.users via admin API.
 */
async function resolveCustomerEmail(supabase: any, order: OrderRecord, explicitEmail?: string): Promise<string | undefined> {
  const fromSnap = (order.address_snapshot as any)?.email;
  if (explicitEmail && explicitEmail.trim()) return explicitEmail.trim();
  if (fromSnap && String(fromSnap).trim()) return String(fromSnap).trim();
  if (order.user_id && supabase?.auth?.admin?.getUserById) {
    try {
      const { data } = await supabase.auth.admin.getUserById(order.user_id);
      if (data?.user?.email) return data.user.email;
    } catch {
      // Non-fatal
    }
  }
  return undefined;
}

/**
 * Claims an atomic email dispatch lock via Postgres RPC when available, falling back cleanly for unit test mocks.
 */
async function claimDispatchLock(params: {
  supabase: any;
  orderId: string;
  notificationType: OrderEmailNotificationType;
  recipientEmail: string;
  existingRecord?: any;
  orderAlreadySent?: boolean;
}): Promise<{ outcome: "claimed" | "already_sent" | "in_flight"; messageId?: string; sent_at?: string; attempts?: number }> {
  const { supabase, orderId, notificationType, recipientEmail, existingRecord, orderAlreadySent } = params;
  const provider = detectConfiguredProviderName();

  if (typeof supabase?.rpc === "function") {
    try {
      const { data, error } = await supabase.rpc("claim_order_email_dispatch", {
        p_order_id: orderId,
        p_notification_type: notificationType,
        p_recipient_email: recipientEmail,
        p_provider: provider,
      });

      if (!error && Array.isArray(data) && data[0]) {
        return {
          outcome: data[0].outcome,
          messageId: data[0].message_id || undefined,
          sent_at: data[0].sent_at || undefined,
          attempts: data[0].attempts || 1,
        };
      }
    } catch {
      // Fall back to direct check if mock/older schema lacks RPC
    }
  }

  if (existingRecord?.status === "sent" || orderAlreadySent) {
    return {
      outcome: "already_sent",
      messageId: existingRecord?.message_id,
      sent_at: existingRecord?.sent_at,
    };
  }

  return {
    outcome: "claimed",
    attempts: (existingRecord?.attempts || 0) + 1,
  };
}

/**
 * Inserts in-app notifications idempotently for admin/customer_support staff.
 */
export async function notifyAdminStaffInApp(params: {
  supabase: any;
  orderId: string;
  type: string;
  title: string;
  message: string;
  link?: string;
  metadata?: Record<string, any>;
}) {
  const { supabase, orderId, type, title, message, link, metadata } = params;
  try {
    const { data: staffRows, error } = await supabase
      .from("user_roles")
      .select("user_id")
      .in("role", ["admin", "customer_support"]);

    if (error || !staffRows || staffRows.length === 0) return;

    const staffIds = Array.from(new Set(staffRows.map((r: any) => r.user_id).filter(Boolean)));
    for (const staffId of staffIds) {
      const { data: existing } = await supabase
        .from("notifications")
        .select("id")
        .eq("user_id", staffId)
        .eq("type", type)
        .contains("metadata", { order_id: orderId })
        .maybeSingle();

      if (existing) continue;

      await supabase.from("notifications").insert({
        user_id: staffId,
        type,
        title,
        message,
        link: link || "/admin/orders",
        metadata: { order_id: orderId, ...(metadata || {}) },
      });
    }
  } catch (err) {
    console.warn("[STAFF NOTIFY] Failed to insert admin staff in-app alert:", err);
  }
}

/**
 * Idempotently processes both customer order confirmation and admin notification emails.
 */
export async function processOrderEmailNotifications(params: {
  orderId: string;
  recipientEmail?: string;
  paymentId: string;
  supabase: any;
}): Promise<NotificationBatchResult> {
  const { orderId, recipientEmail, paymentId, supabase } = params;

  const { data: order, error: orderErr } = await supabase
    .from("orders")
    .select("id, user_id, total, subtotal, shipping, discount, created_at, address_snapshot, customer_email_status, admin_email_status")
    .eq("id", orderId)
    .single();

  if (orderErr || !order) {
    console.error(`[ORDER EMAIL] Cannot fetch order ${orderId}:`, orderErr?.message);
    const failResult: EmailDispatchResult = {
      status: "failed",
      error: `Order ${orderId} not found in database`,
    };
    return { customer: failResult, admin: failResult };
  }

  const { data: items } = await supabase
    .from("order_items")
    .select("product_name, quantity, price, bundle_name")
    .eq("order_id", orderId);

  const siteUrl = Deno.env.get("SITE_URL") || "https://www.leafandkernel.com";
  const senderEmail = Deno.env.get("GMAIL_USER_EMAIL") || "customercare@leafandkernel.com";
  const adminRecipient = Deno.env.get("ADMIN_NOTIFICATION_EMAIL") || Deno.env.get("GMAIL_ADMIN_NOTIFICATION_EMAIL") || "customercare@leafandkernel.com";
  const customerEmail = await resolveCustomerEmail(supabase, order, recipientEmail);
  const shortOrderId = orderId.slice(0, 8).toUpperCase();

  const { data: existingDispatches } = await supabase
    .from("order_email_dispatches")
    .select("notification_type, status, attempts, sent_at, message_id")
    .eq("order_id", orderId);

  const dispatchMap = new Map<string, any>(
    (existingDispatches || []).map((d: any) => [d.notification_type, d])
  );

  let customerResult: EmailDispatchResult = { status: "skipped", reason: "no_recipient" };
  let adminResult: EmailDispatchResult = { status: "skipped", reason: "not_configured" };

  // A. Customer Order Confirmation
  if (!customerEmail) {
    console.warn(`[ORDER EMAIL] Order ${shortOrderId} has no customer recipient email.`);
    customerResult = { status: "skipped", reason: "no_customer_email" };
  } else {
    const existingCustomerDispatch = dispatchMap.get("customer_confirmation");
    const claim = await claimDispatchLock({
      supabase,
      orderId,
      notificationType: "customer_confirmation",
      recipientEmail: customerEmail,
      existingRecord: existingCustomerDispatch,
      orderAlreadySent: order.customer_email_status === "sent",
    });

    if (claim.outcome === "already_sent" || claim.outcome === "in_flight") {
      console.log(`[ORDER EMAIL] Customer confirmation for #${shortOrderId} was already sent at ${claim.sent_at || "earlier"}. Skipping.`);
      customerResult = {
        status: "skipped",
        reason: claim.outcome === "in_flight" ? "in_flight" : "already_sent",
        messageId: claim.messageId,
        sent_at: claim.sent_at,
      };
    } else {
      const html = buildCustomerOrderEmailHtml({
        order,
        items: items || [],
        paymentId,
        siteUrl,
      });

      const sendResult = await sendEmailViaConfiguredProvider({
        to: customerEmail,
        fromName: "Leaf & Kernel",
        fromEmail: senderEmail,
        subject: `Order Confirmed! Your UVEDIQ Order #${shortOrderId}`,
        html,
      });

      if (sendResult.success) {
        const sentAt = new Date().toISOString();
        await supabase.from("order_email_dispatches").upsert(
          {
            order_id: orderId,
            notification_type: "customer_confirmation",
            recipient_email: customerEmail,
            status: "sent",
            provider: sendResult.provider,
            message_id: sendResult.messageId || null,
            error_message: null,
            sent_at: sentAt,
            attempts: claim.attempts || 1,
            updated_at: sentAt,
          },
          { onConflict: "order_id,notification_type" }
        );

        await supabase.from("orders").update({
          customer_email_status: "sent",
          customer_email_sent_at: sentAt,
          customer_email_error: null,
        }).eq("id", orderId);

        console.log(`[ORDER EMAIL] Customer confirmation sent for #${shortOrderId} via ${sendResult.provider} (Msg: ${sendResult.messageId})`);
        customerResult = {
          status: "sent",
          provider: sendResult.provider,
          messageId: sendResult.messageId,
          sent_at: sentAt,
        };
      } else {
        const attempts = claim.attempts || (existingCustomerDispatch?.attempts || 0) + 1;
        await supabase.from("order_email_dispatches").upsert(
          {
            order_id: orderId,
            notification_type: "customer_confirmation",
            recipient_email: customerEmail,
            status: "failed",
            provider: sendResult.provider,
            error_message: sendResult.error || "Unknown delivery failure",
            attempts,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "order_id,notification_type" }
        );

        await supabase.from("orders").update({
          customer_email_status: "failed",
          customer_email_error: sendResult.error || "Delivery failed",
        }).eq("id", orderId);

        console.error(`[ORDER EMAIL FAILED] Customer confirmation failed for #${shortOrderId}:`, sendResult.error);
        customerResult = {
          status: "failed",
          provider: sendResult.provider,
          error: sendResult.error,
        };
      }
    }
  }

  // B. Admin New Order Notification
  if (!adminRecipient) {
    adminResult = { status: "skipped", reason: "no_admin_recipient" };
  } else {
    const existingAdminDispatch = dispatchMap.get("admin_notification");
    const claim = await claimDispatchLock({
      supabase,
      orderId,
      notificationType: "admin_notification",
      recipientEmail: adminRecipient,
      existingRecord: existingAdminDispatch,
      orderAlreadySent: order.admin_email_status === "sent",
    });

    if (claim.outcome === "already_sent" || claim.outcome === "in_flight") {
      console.log(`[ORDER EMAIL] Admin notification for #${shortOrderId} was already sent. Skipping.`);
      adminResult = {
        status: "skipped",
        reason: claim.outcome === "in_flight" ? "in_flight" : "already_sent",
        messageId: claim.messageId,
        sent_at: claim.sent_at,
      };
    } else {
      const addr = normalizeAddressSnapshot(order.address_snapshot);
      const customerName = addr.name || "Customer";
      const totalAmount = Number(order.total || 0).toFixed(2);
      const adminHtml = buildAdminOrderEmailHtml({
        order,
        items: items || [],
        paymentId,
        siteUrl,
      });

      const sendResult = await sendEmailViaConfiguredProvider({
        to: adminRecipient,
        fromName: "Leaf & Kernel Orders",
        fromEmail: senderEmail,
        subject: `🛒 [NEW ORDER] #${shortOrderId} - ₹${totalAmount} by ${customerName}`,
        html: adminHtml,
      });

      if (sendResult.success) {
        const sentAt = new Date().toISOString();
        await supabase.from("order_email_dispatches").upsert(
          {
            order_id: orderId,
            notification_type: "admin_notification",
            recipient_email: adminRecipient,
            status: "sent",
            provider: sendResult.provider,
            message_id: sendResult.messageId || null,
            error_message: null,
            sent_at: sentAt,
            attempts: claim.attempts || 1,
            updated_at: sentAt,
          },
          { onConflict: "order_id,notification_type" }
        );

        await supabase.from("orders").update({
          admin_email_status: "sent",
          admin_email_sent_at: sentAt,
          admin_email_error: null,
        }).eq("id", orderId);

        console.log(`[ORDER EMAIL] Admin notification sent for #${shortOrderId} to ${adminRecipient} via ${sendResult.provider}`);
        adminResult = {
          status: "sent",
          provider: sendResult.provider,
          messageId: sendResult.messageId,
          sent_at: sentAt,
        };
      } else {
        const attempts = claim.attempts || (existingAdminDispatch?.attempts || 0) + 1;
        await supabase.from("order_email_dispatches").upsert(
          {
            order_id: orderId,
            notification_type: "admin_notification",
            recipient_email: adminRecipient,
            status: "failed",
            provider: sendResult.provider,
            error_message: sendResult.error || "Admin delivery failure",
            attempts,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "order_id,notification_type" }
        );

        await supabase.from("orders").update({
          admin_email_status: "failed",
          admin_email_error: sendResult.error || "Admin delivery failed",
        }).eq("id", orderId);

        console.error(`[ORDER EMAIL FAILED] Admin notification failed for #${shortOrderId}:`, sendResult.error);
        adminResult = {
          status: "failed",
          provider: sendResult.provider,
          error: sendResult.error,
        };
      }
    }
  }

  return { customer: customerResult, admin: adminResult };
}

/**
 * Idempotently dispatches customer lifecycle emails (shipped, delivered, cancelled, refunded).
 */
export async function sendOrderLifecycleNotification(params: {
  orderId: string;
  eventType: Exclude<OrderEmailNotificationType, "customer_confirmation" | "admin_notification">;
  recipientEmail?: string;
  trackingId?: string | null;
  carrier?: string | null;
  reason?: string | null;
  refundAmount?: number | null;
  supabase: any;
}): Promise<EmailDispatchResult> {
  const { orderId, eventType, recipientEmail, trackingId, carrier, reason, refundAmount, supabase } = params;

  const { data: order, error: orderErr } = await supabase
    .from("orders")
    .select("id, user_id, total, subtotal, shipping, discount, created_at, address_snapshot")
    .eq("id", orderId)
    .single();

  if (orderErr || !order) {
    return { status: "failed", error: `Order ${orderId} not found` };
  }

  const customerEmail = await resolveCustomerEmail(supabase, order, recipientEmail);
  if (!customerEmail) {
    return { status: "skipped", reason: "no_customer_email" };
  }

  const { data: existingDispatches } = await supabase
    .from("order_email_dispatches")
    .select("notification_type, status, attempts, sent_at, message_id")
    .eq("order_id", orderId)
    .eq("notification_type", eventType);

  const existingRecord = existingDispatches?.[0];
  const claim = await claimDispatchLock({
    supabase,
    orderId,
    notificationType: eventType,
    recipientEmail: customerEmail,
    existingRecord,
    orderAlreadySent: existingRecord?.status === "sent",
  });

  if (claim.outcome === "already_sent" || claim.outcome === "in_flight") {
    return {
      status: "skipped",
      reason: claim.outcome === "in_flight" ? "in_flight" : "already_sent",
      messageId: claim.messageId,
      sent_at: claim.sent_at,
    };
  }

  const siteUrl = Deno.env.get("SITE_URL") || "https://www.leafandkernel.com";
  const senderEmail = Deno.env.get("GMAIL_USER_EMAIL") || "customercare@leafandkernel.com";
  const { subject, html } = buildLifecycleEmail({
    order,
    eventType,
    siteUrl,
    trackingId,
    carrier,
    reason,
    refundAmount,
  });

  const sendResult = await sendEmailViaConfiguredProvider({
    to: customerEmail,
    fromName: "Leaf & Kernel",
    fromEmail: senderEmail,
    subject,
    html,
  });

  if (sendResult.success) {
    const sentAt = new Date().toISOString();
    await supabase.from("order_email_dispatches").upsert(
      {
        order_id: orderId,
        notification_type: eventType,
        recipient_email: customerEmail,
        status: "sent",
        provider: sendResult.provider,
        message_id: sendResult.messageId || null,
        error_message: null,
        sent_at: sentAt,
        attempts: claim.attempts || 1,
        updated_at: sentAt,
      },
      { onConflict: "order_id,notification_type" }
    );
    return {
      status: "sent",
      provider: sendResult.provider,
      messageId: sendResult.messageId,
      sent_at: sentAt,
    };
  }

  await supabase.from("order_email_dispatches").upsert(
    {
      order_id: orderId,
      notification_type: eventType,
      recipient_email: customerEmail,
      status: "failed",
      provider: sendResult.provider,
      error_message: sendResult.error || "Delivery failure",
      attempts: claim.attempts || 1,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "order_id,notification_type" }
  );

  return {
    status: "failed",
    provider: sendResult.provider,
    error: sendResult.error,
  };
}
