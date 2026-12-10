// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  encodeBase64Url,
  formatMimeHeaderSubject,
  createMimeEmail,
  fetchGmailAccessToken,
  sendGmailMessage,
  buildCustomerOrderEmailHtml,
  buildAdminOrderEmailHtml,
  buildLifecycleEmail,
  sendEmailViaConfiguredProvider,
  processOrderEmailNotifications,
  sendOrderLifecycleNotification,
  type OrderRecord,
  type OrderItemRecord,
} from "../../supabase/functions/_shared/order-notifications.ts";

describe("Gmail API & Order Notification Engine", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  // --------------------------------------------------------------------------
  // 1. MIME Formatting & Base64URL Encoding Tests
  // --------------------------------------------------------------------------
  describe("MIME Formatting & RFC 4648 Base64URL Encoding", () => {
    it("should encode Unicode, special symbols (₹), and emojis to URL-safe Base64 without padding", () => {
      const rawText = "Leaf & Kernel: Total ₹1,299.00 🎉 - Authentic Superfoods";
      const encoded = encodeBase64Url(rawText);

      // Must be RFC 4648 URL safe: no '+', no '/', no '=' padding
      expect(encoded).not.toContain("+");
      expect(encoded).not.toContain("/");
      expect(encoded).not.toContain("=");

      // Decoding should restore the original Unicode string
      const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
      const padLen = (4 - (base64.length % 4)) % 4;
      const padded = base64 + "=".repeat(padLen);
      const decodedBuffer = Buffer.from(padded, "base64");
      const decoded = new TextDecoder().decode(decodedBuffer);

      expect(decoded).toBe(rawText);
    });

    it("should format subject header according to RFC 2047 when containing non-ASCII characters", () => {
      const asciiSubject = "Order Confirmed - Leaf & Kernel #12345678";
      expect(formatMimeHeaderSubject(asciiSubject)).toBe(asciiSubject);

      const unicodeSubject = "🛒 Order Confirmed! Total ₹999.00";
      const formatted = formatMimeHeaderSubject(unicodeSubject);
      expect(formatted).toMatch(/^=\?UTF-8\?B\?.+\?=$/);
    });

    it("should construct a valid RFC 2822 MIME message with necessary headers", () => {
      const mime = createMimeEmail({
        from: "Leaf & Kernel <customercare@leafandkernel.com>",
        to: "buyer@example.com",
        subject: "Order Confirmed #ABCDEF12",
        html: "<p>Thank you for your order!</p>",
      });

      expect(mime).toContain("From: Leaf & Kernel <customercare@leafandkernel.com>");
      expect(mime).toContain("To: buyer@example.com");
      expect(mime).toContain("Subject: Order Confirmed #ABCDEF12");
      expect(mime).toContain("MIME-Version: 1.0");
      expect(mime).toContain("Content-Type: text/html; charset=UTF-8");
      expect(mime).toContain("<p>Thank you for your order!</p>");
    });
  });

  // --------------------------------------------------------------------------
  // 2. Google OAuth 2.0 Token Exchange Tests
  // --------------------------------------------------------------------------
  describe("Google OAuth 2.0 Token Exchange", () => {
    it("should exchange refresh token for an access token via POST https://oauth2.googleapis.com/token", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          access_token: "mock_google_oauth_access_token_xyz123",
          expires_in: 3599,
          token_type: "Bearer",
        }),
      } as any);

      const token = await fetchGmailAccessToken({
        clientId: "test-client-id.apps.googleusercontent.com",
        clientSecret: "test-client-secret-12345",
        refreshToken: "test-refresh-token-67890",
      });

      expect(token).toBe("mock_google_oauth_access_token_xyz123");
      expect(global.fetch).toHaveBeenCalledWith(
        "https://oauth2.googleapis.com/token",
        expect.objectContaining({
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
        })
      );
    });

    it("should throw an informative error without exposing secrets when OAuth fails", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }),
      } as any);

      await expect(
        fetchGmailAccessToken({
          clientId: "client-id",
          clientSecret: "my_super_secret_never_leak_this",
          refreshToken: "expired_token",
        })
      ).rejects.toThrow(/Gmail OAuth token exchange failed \(HTTP 400\)/);
    });
  });

  // --------------------------------------------------------------------------
  // 3. Gmail API Message Dispatch Tests
  // --------------------------------------------------------------------------
  describe("Gmail API HTTPS Message Dispatch", () => {
    it("should POST raw RFC 2822 payload to Gmail API send endpoint and return message ID", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          id: "gmail_msg_18b9c2409f8",
          threadId: "gmail_thread_18b9c2409f8",
          labelIds: ["SENT"],
        }),
      } as any);

      const result = await sendGmailMessage({
        accessToken: "valid_access_token",
        rawMime: "From: customercare@leafandkernel.com\r\nTo: buyer@example.com\r\n\r\nHello",
      });

      expect(result.id).toBe("gmail_msg_18b9c2409f8");
      expect(global.fetch).toHaveBeenCalledWith(
        "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
        expect.objectContaining({
          method: "POST",
          headers: {
            "Authorization": "Bearer valid_access_token",
            "Content-Type": "application/json",
          },
        })
      );
    });

    it("should throw a clear error when Gmail API rejects with 403 or 429", async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        text: async () => "Insufficient Permission: Request had insufficient authentication scopes.",
      } as any);

      await expect(
        sendGmailMessage({
          accessToken: "scoped_token",
          rawMime: "dummy",
        })
      ).rejects.toThrow(/Gmail API send failed \(HTTP 403\)/);
    });
  });

  // --------------------------------------------------------------------------
  // 4. Template Content & Security Verification
  // --------------------------------------------------------------------------
  describe("Email Templates & Security Boundary", () => {
    const mockOrder: OrderRecord = {
      id: "e10a26b2-6581-424a-9ad9-90bc02d5a3ef",
      subtotal: 1040,
      shipping: 0,
      discount: 100,
      total: 940,
      created_at: "2026-11-14T10:00:00Z",
      address_snapshot: {
        name: "Aarav Sharma",
        email: "aarav@example.com",
        phone: "+91 9876543210",
        street: "42 Lotus Enclave, 2nd Cross",
        city: "Bengaluru",
        state: "Karnataka",
        pincode: "560001",
      },
    };

    const mockItems: OrderItemRecord[] = [
      { product_name: "Ashwagandha Gold 500g", quantity: 2, price: 390 },
      { product_name: "Makhana Super-Crunch 200g", quantity: 1, price: 260 },
    ];

    it("customer template should include order ID, items, prices, address, and tracking link", () => {
      const html = buildCustomerOrderEmailHtml({
        order: mockOrder,
        items: mockItems,
        paymentId: "pay_live_test999",
        siteUrl: "https://www.leafandkernel.com",
      });

      expect(html).toContain("E10A26B2"); // Short ID
      expect(html).toContain("Ashwagandha Gold 500g");
      expect(html).toContain("Makhana Super-Crunch 200g");
      expect(html).toContain("₹940.00");
      expect(html).toContain("42 Lotus Enclave");
      expect(html).toContain("https://www.leafandkernel.com/track/e10a26b2-6581-424a-9ad9-90bc02d5a3ef");
    });

    it("admin template should include order summary but NEVER expose secrets or signatures", () => {
      const html = buildAdminOrderEmailHtml({
        order: mockOrder,
        items: mockItems,
        paymentId: "pay_live_test999",
        siteUrl: "https://www.leafandkernel.com",
      });

      expect(html).toContain("E10A26B2");
      expect(html).toContain("Aarav Sharma");
      expect(html).toContain("aarav@example.com");
      expect(html).toContain("+91 9876543210");
      expect(html).toContain("₹940.00");
      expect(html).toContain("pay_live_test999");
      expect(html).toContain("/admin/orders");

      // STRICT SECURITY CHECKS: Never expose internal secrets
      expect(html).not.toContain("RAZORPAY_KEY_SECRET");
      expect(html).not.toContain("WEBHOOK_SECRET");
      expect(html).not.toContain("signature");
      expect(html).not.toContain("client_secret");
      expect(html).not.toContain("refresh_token");
      // Admin line total must multiply quantity * price (2 * 390 = 780.00)
      expect(html).toContain("₹780.00");
    });

    it("should HTML-escape unsafe customer or product strings to prevent injection", () => {
      const xssOrder: OrderRecord = {
        ...mockOrder,
        address_snapshot: {
          ...mockOrder.address_snapshot,
          name: `<script>alert("xss")</script> & Co`,
          street: `<img src=x onerror=alert(1)>`,
        },
      };
      const xssItems: OrderItemRecord[] = [
        { product_name: `<b onclick="evil()">Turmeric</b>`, quantity: 1, price: 250 },
      ];

      const customerHtml = buildCustomerOrderEmailHtml({
        order: xssOrder,
        items: xssItems,
        paymentId: "pay_safe_1",
        siteUrl: "https://www.leafandkernel.com",
      });
      const adminHtml = buildAdminOrderEmailHtml({
        order: xssOrder,
        items: xssItems,
        paymentId: "pay_safe_1",
        siteUrl: "https://www.leafandkernel.com",
      });

      expect(customerHtml).not.toContain("<script>");
      expect(customerHtml).not.toContain("<img src=x");
      expect(customerHtml).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; Co");
      expect(adminHtml).not.toContain("<script>");
      expect(adminHtml).toContain("&lt;b onclick=&quot;evil()&quot;&gt;Turmeric&lt;/b&gt;");
    });
  });

  // --------------------------------------------------------------------------
  // 5. Provider Precedence & Missing Credentials
  // --------------------------------------------------------------------------
  describe("Provider Precedence & Missing Credentials Handling", () => {
    it("should return failure without throwing when no email provider credentials exist", async () => {
      // Mock Deno.env to return undefined for all email secrets
      const originalDeno = (globalThis as any).Deno;
      (globalThis as any).Deno = {
        env: {
          get: (key: string) => undefined,
        },
      };

      const result = await sendEmailViaConfiguredProvider({
        to: "customer@example.com",
        fromName: "Leaf & Kernel",
        fromEmail: "customercare@leafandkernel.com",
        subject: "Order Confirmed",
        html: "<p>Order details</p>",
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain("Missing email provider credentials");

      (globalThis as any).Deno = originalDeno;
    });
  });

  // --------------------------------------------------------------------------
  // 6. Database Idempotency, Duplicate Events & Partial Retries
  // --------------------------------------------------------------------------
  describe("Database Idempotency & Delivery Resilience", () => {
    function createMockSupabase(initialState: {
      order: any;
      items: any[];
      dispatches: any[];
    }) {
      const state = {
        order: { ...initialState.order },
        items: [...initialState.items],
        dispatches: [...initialState.dispatches],
      };

      return {
        from: (table: string) => {
          if (table === "orders") {
            return {
              select: () => ({
                eq: (col: string, val: any) => ({
                  single: async () => ({ data: state.order, error: null }),
                }),
              }),
              update: (updates: any) => ({
                eq: (col: string, val: any) => {
                  Object.assign(state.order, updates);
                  return Promise.resolve({ data: state.order, error: null });
                },
              }),
            };
          }
          if (table === "order_items") {
            return {
              select: () => ({
                eq: (col: string, val: any) => Promise.resolve({ data: state.items, error: null }),
              }),
            };
          }
          if (table === "order_email_dispatches") {
            return {
              select: () => ({
                eq: (col: string, val: any) => Promise.resolve({ data: state.dispatches, error: null }),
              }),
              upsert: async (record: any) => {
                const existingIdx = state.dispatches.findIndex(
                  (d) => d.order_id === record.order_id && d.notification_type === record.notification_type
                );
                if (existingIdx >= 0) {
                  state.dispatches[existingIdx] = { ...state.dispatches[existingIdx], ...record };
                } else {
                  state.dispatches.push({ ...record });
                }
                return { data: record, error: null };
              },
            };
          }
          throw new Error(`Unexpected table: ${table}`);
        },
        _state: state,
      };
    }

    it("should send customer & admin emails on initial payment verification", async () => {
      // Mock Deno.env with Gmail API credentials
      const originalDeno = (globalThis as any).Deno;
      (globalThis as any).Deno = {
        env: {
          get: (key: string) => {
            if (key === "GMAIL_CLIENT_ID") return "mock_client_id";
            if (key === "GMAIL_CLIENT_SECRET") return "mock_client_secret";
            if (key === "GMAIL_REFRESH_TOKEN") return "mock_refresh_token";
            if (key === "GMAIL_USER_EMAIL") return "customercare@leafandkernel.com";
            if (key === "ADMIN_NOTIFICATION_EMAIL") return "customercare@leafandkernel.com";
            if (key === "SITE_URL") return "https://www.leafandkernel.com";
            return undefined;
          },
        },
      };

      // Mock Google OAuth & Gmail send endpoints
      global.fetch = vi.fn().mockImplementation((url: string) => {
        if (url === "https://oauth2.googleapis.com/token") {
          return Promise.resolve({
            ok: true,
            json: async () => ({ access_token: "mock_access_token_123" }),
          });
        }
        if (url === "https://gmail.googleapis.com/gmail/v1/users/me/messages/send") {
          return Promise.resolve({
            ok: true,
            json: async () => ({ id: `msg_${Math.random().toString(36).substring(2, 9)}` }),
          });
        }
        return Promise.reject(new Error(`Unexpected fetch URL: ${url}`));
      });

      const mockSupabase = createMockSupabase({
        order: {
          id: "order-test-uuid-1",
          total: 899,
          subtotal: 899,
          shipping: 0,
          discount: 0,
          created_at: new Date().toISOString(),
          customer_email_status: "pending",
          admin_email_status: "pending",
          address_snapshot: { name: "Rohan", email: "rohan@example.com" },
        },
        items: [{ product_name: "Superfood Mix", quantity: 1, price: 899 }],
        dispatches: [],
      });

      const results = await processOrderEmailNotifications({
        orderId: "order-test-uuid-1",
        recipientEmail: "rohan@example.com",
        paymentId: "pay_test_001",
        supabase: mockSupabase as any,
      });

      expect(results.customer.status).toBe("sent");
      expect(results.customer.provider).toBe("gmail_api");
      expect(results.admin.status).toBe("sent");
      expect(results.admin.provider).toBe("gmail_api");

      // Verify DB was updated
      expect(mockSupabase._state.order.customer_email_status).toBe("sent");
      expect(mockSupabase._state.order.admin_email_status).toBe("sent");
      expect(mockSupabase._state.dispatches).toHaveLength(2);

      // -----------------------------------------------------------------------
      // Idempotency: Webhook arrives later for the same paid order
      // -----------------------------------------------------------------------
      const duplicateResults = await processOrderEmailNotifications({
        orderId: "order-test-uuid-1",
        recipientEmail: "rohan@example.com",
        paymentId: "pay_test_001",
        supabase: mockSupabase as any,
      });

      // Both should be skipped without sending duplicate emails
      expect(duplicateResults.customer.status).toBe("skipped");
      expect(duplicateResults.customer.reason).toBe("already_sent");
      expect(duplicateResults.admin.status).toBe("skipped");
      expect(duplicateResults.admin.reason).toBe("already_sent");

      // Dispatches table should still only have 2 records
      expect(mockSupabase._state.dispatches).toHaveLength(2);

      (globalThis as any).Deno = originalDeno;
    });

    it("should handle partial failures: retry failed admin notification without resending already-sent customer email", async () => {
      const originalDeno = (globalThis as any).Deno;
      (globalThis as any).Deno = {
        env: {
          get: (key: string) => {
            if (key === "GMAIL_CLIENT_ID") return "mock_client_id";
            if (key === "GMAIL_CLIENT_SECRET") return "mock_client_secret";
            if (key === "GMAIL_REFRESH_TOKEN") return "mock_refresh_token";
            if (key === "GMAIL_USER_EMAIL") return "customercare@leafandkernel.com";
            if (key === "ADMIN_NOTIFICATION_EMAIL") return "customercare@leafandkernel.com";
            if (key === "SITE_URL") return "https://www.leafandkernel.com";
            return undefined;
          },
        },
      };

      let sendCallCount = 0;
      global.fetch = vi.fn().mockImplementation((url: string) => {
        if (url === "https://oauth2.googleapis.com/token") {
          return Promise.resolve({
            ok: true,
            json: async () => ({ access_token: "mock_access_token_123" }),
          });
        }
        if (url === "https://gmail.googleapis.com/gmail/v1/users/me/messages/send") {
          sendCallCount++;
          // First send (customer) succeeds; Second send (admin) fails with 503
          if (sendCallCount === 1) {
            return Promise.resolve({
              ok: true,
              json: async () => ({ id: "msg_customer_ok_111" }),
            });
          }
          return Promise.resolve({
            ok: false,
            status: 503,
            text: async () => "Service Unavailable",
          });
        }
        return Promise.reject(new Error(`Unexpected fetch URL: ${url}`));
      });

      const mockSupabase = createMockSupabase({
        order: {
          id: "order-test-uuid-2",
          total: 500,
          subtotal: 500,
          customer_email_status: "pending",
          admin_email_status: "pending",
          address_snapshot: { name: "Priya", email: "priya@example.com" },
        },
        items: [{ product_name: "Moringa Powder", quantity: 1, price: 500 }],
        dispatches: [],
      });

      // 1. Initial run: customer succeeds, admin fails
      const run1 = await processOrderEmailNotifications({
        orderId: "order-test-uuid-2",
        recipientEmail: "priya@example.com",
        paymentId: "pay_test_002",
        supabase: mockSupabase as any,
      });

      expect(run1.customer.status).toBe("sent");
      expect(run1.admin.status).toBe("failed");
      expect(mockSupabase._state.order.customer_email_status).toBe("sent");
      expect(mockSupabase._state.order.admin_email_status).toBe("failed");

      // 2. Retry run (e.g. from Webhook after temporary service recovery):
      // Now Gmail send endpoint recovers and returns 200 OK
      global.fetch = vi.fn().mockImplementation((url: string) => {
        if (url === "https://oauth2.googleapis.com/token") {
          return Promise.resolve({
            ok: true,
            json: async () => ({ access_token: "mock_access_token_123" }),
          });
        }
        if (url === "https://gmail.googleapis.com/gmail/v1/users/me/messages/send") {
          return Promise.resolve({
            ok: true,
            json: async () => ({ id: "msg_admin_retry_ok_222" }),
          });
        }
        return Promise.reject(new Error(`Unexpected fetch URL: ${url}`));
      });

      const run2 = await processOrderEmailNotifications({
        orderId: "order-test-uuid-2",
        recipientEmail: "priya@example.com",
        paymentId: "pay_test_002",
        supabase: mockSupabase as any,
      });

      // Customer email must be skipped (already sent)
      expect(run2.customer.status).toBe("skipped");
      expect(run2.customer.reason).toBe("already_sent");

      // Admin email must be retried and now succeed!
      expect(run2.admin.status).toBe("sent");
      expect(run2.admin.messageId).toBe("msg_admin_retry_ok_222");
      expect(mockSupabase._state.order.admin_email_status).toBe("sent");

      (globalThis as any).Deno = originalDeno;
    });

    it("should skip sending when claim_order_email_dispatch RPC reports another worker is in_flight", async () => {
      const originalDeno = (globalThis as any).Deno;
      (globalThis as any).Deno = {
        env: {
          get: (key: string) => {
            if (key === "GMAIL_CLIENT_ID") return "mock_client_id";
            if (key === "GMAIL_CLIENT_SECRET") return "mock_client_secret";
            if (key === "GMAIL_REFRESH_TOKEN") return "mock_refresh_token";
            if (key === "GMAIL_USER_EMAIL") return "customercare@leafandkernel.com";
            if (key === "ADMIN_NOTIFICATION_EMAIL") return "customercare@leafandkernel.com";
            return undefined;
          },
        },
      };

      const fetchSpy = vi.fn();
      global.fetch = fetchSpy;

      const baseMock = createMockSupabase({
        order: {
          id: "order-concurrent-uuid",
          total: 900,
          subtotal: 900,
          customer_email_status: "pending",
          admin_email_status: "pending",
          address_snapshot: { name: "Rohan", email: "rohan@example.com" },
        },
        items: [{ product_name: "Spirulina", quantity: 1, price: 900 }],
        dispatches: [],
      });

      const rpcMock = {
        ...baseMock,
        rpc: async (fnName: string) => {
          if (fnName === "claim_order_email_dispatch") {
            return { data: [{ outcome: "in_flight" }], error: null };
          }
          return { data: null, error: null };
        },
      };

      const result = await processOrderEmailNotifications({
        orderId: "order-concurrent-uuid",
        recipientEmail: "rohan@example.com",
        paymentId: "pay_concurrent_1",
        supabase: rpcMock as any,
      });

      expect(result.customer.status).toBe("skipped");
      expect(result.customer.reason).toBe("in_flight");
      expect(result.admin.status).toBe("skipped");
      expect(result.admin.reason).toBe("in_flight");
      expect(fetchSpy).not.toHaveBeenCalled();

      (globalThis as any).Deno = originalDeno;
    });

    it("should build and idempotently dispatch customer lifecycle updates (shipped & refund)", async () => {
      const originalDeno = (globalThis as any).Deno;
      (globalThis as any).Deno = {
        env: {
          get: (key: string) => {
            if (key === "GMAIL_CLIENT_ID") return "mock_client_id";
            if (key === "GMAIL_CLIENT_SECRET") return "mock_client_secret";
            if (key === "GMAIL_REFRESH_TOKEN") return "mock_refresh_token";
            if (key === "GMAIL_USER_EMAIL") return "customercare@leafandkernel.com";
            if (key === "SITE_URL") return "https://www.leafandkernel.com";
            return undefined;
          },
        },
      };

      global.fetch = vi.fn().mockImplementation((url: string) => {
        if (url === "https://oauth2.googleapis.com/token") {
          return Promise.resolve({ ok: true, json: async () => ({ access_token: "tok" }) });
        }
        if (url === "https://gmail.googleapis.com/gmail/v1/users/me/messages/send") {
          return Promise.resolve({ ok: true, json: async () => ({ id: "msg_lifecycle_1" }) });
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });

      const dispatches: any[] = [];
      const lifecycleSupabase = {
        from: (table: string) => {
          if (table === "orders") {
            return {
              select: () => ({
                eq: () => ({
                  single: async () => ({
                    data: {
                      id: "ord-life-1234",
                      total: 1200,
                      subtotal: 1200,
                      address_snapshot: { full_name: "Meera", email: "meera@example.com" },
                    },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === "order_email_dispatches") {
            return {
              select: () => ({
                eq: () => ({
                  eq: async (_c: string, notifType: string) => ({
                    data: dispatches.filter((d) => d.notification_type === notifType),
                    error: null,
                  }),
                }),
              }),
              upsert: async (rec: any) => {
                const idx = dispatches.findIndex((d) => d.notification_type === rec.notification_type);
                if (idx >= 0) dispatches[idx] = rec;
                else dispatches.push(rec);
                return { data: rec, error: null };
              },
            };
          }
          throw new Error(`Unexpected table ${table}`);
        },
      };

      const shippingTemplate = buildLifecycleEmail({
        order: { id: "ord-life-1234", total: 1200, subtotal: 1200, address_snapshot: { full_name: "Meera", email: "meera@example.com" } },
        eventType: "customer_shipping_update",
        siteUrl: "https://www.leafandkernel.com",
        trackingId: "AWB998877",
        carrier: "Delhivery",
      });
      expect(shippingTemplate.subject).toContain("Has Shipped");
      expect(shippingTemplate.html).toContain("AWB998877");
      expect(shippingTemplate.html).toContain("Delhivery");

      const firstShip = await sendOrderLifecycleNotification({
        orderId: "ord-life-1234",
        eventType: "customer_shipping_update",
        trackingId: "AWB998877",
        carrier: "Delhivery",
        supabase: lifecycleSupabase,
      });
      expect(firstShip.status).toBe("sent");

      const duplicateShip = await sendOrderLifecycleNotification({
        orderId: "ord-life-1234",
        eventType: "customer_shipping_update",
        trackingId: "AWB998877",
        carrier: "Delhivery",
        supabase: lifecycleSupabase,
      });
      expect(duplicateShip.status).toBe("skipped");
      expect(duplicateShip.reason).toBe("already_sent");

      (globalThis as any).Deno = originalDeno;
    });
  });
});

