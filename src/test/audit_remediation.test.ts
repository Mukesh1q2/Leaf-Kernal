import { describe, it, expect, beforeEach } from "vitest";
import { sanitizeHtml } from "../lib/sanitizeHtml";
import { toDateTimeLocalInput, fromDateTimeLocalInput } from "../lib/dateTimeLocal";
import { filterOrdersByDateRange } from "../lib/adminReports";
import { calculateDashboardMetricsFromRawData } from "../lib/dashboardMetrics";
import { validateAndBuildFeed } from "../lib/feedGenerator";
import { saveRevision, getRevisions } from "../lib/revisions";

describe("Audit Remediation Helpers & Regressions", () => {
  describe("sanitizeHtml", () => {
    it("strips scripts, event handlers, and javascript URLs while preserving safe markup", () => {
      const dirty = `<p>Pure <strong>Ashwagandha</strong> <script>alert(1)</script><img src=x onerror="evil()"><a href="javascript:alert(2)" target="_blank">Bad</a><a href="https://leafandkernel.com/shop" target="_blank">Shop</a></p>`;
      const clean = sanitizeHtml(dirty);

      expect(clean).not.toContain("<script");
      expect(clean).not.toContain("onerror");
      expect(clean).not.toContain("javascript:");
      expect(clean).toContain("<strong>Ashwagandha</strong>");
      expect(clean).toContain('href="https://leafandkernel.com/shop"');
      expect(clean).toContain('rel="noopener noreferrer"');
    });
  });

  describe("dateTimeLocal conversion", () => {
    it("roundtrips local datetime input to ISO UTC without truncating timezone offset", () => {
      const localInput = "2026-12-15T18:45";
      const iso = fromDateTimeLocalInput(localInput);
      expect(iso).toBeTruthy();
      expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/);
      expect(toDateTimeLocalInput(iso)).toBe(localInput);
    });

    it("handles null or invalid dates safely", () => {
      expect(toDateTimeLocalInput(null)).toBe("");
      expect(toDateTimeLocalInput("not-a-date")).toBe("");
      expect(fromDateTimeLocalInput("")).toBeNull();
    });
  });

  describe("IST date filtering and dashboard metrics", () => {
    it("filters YYYY-MM-DD date ranges accurately using Asia/Kolkata (+05:30) day boundaries", () => {
      // 2026-10-20T20:00:00Z is 2026-10-21 01:30 AM IST
      const orders = [
        { id: "early-ist-21", status: "confirmed", subtotal: 500, total: 500, created_at: "2026-10-20T20:00:00Z" },
        { id: "ist-20", status: "confirmed", subtotal: 500, total: 500, created_at: "2026-10-20T18:00:00Z" },
      ];
      const res21 = filterOrdersByDateRange(orders, "2026-10-21", "2026-10-21");
      expect(res21.map((o) => o.id)).toEqual(["early-ist-21"]);
    });

    it("accounts for refunded orders cleanly in dashboard metrics", () => {
      const orders = [
        { id: "o1", status: "confirmed", total: 1000, created_at: "2026-11-10T10:00:00Z" },
        { id: "o2", status: "refunded", total: 400, created_at: "2026-11-10T12:00:00Z" },
      ];
      const metrics = calculateDashboardMetricsFromRawData(orders, [], [], 0, 2, 1, 0, []);
      expect(metrics.refunds).toBe(400);
      expect(metrics.returnedOrdersCount).toBe(1);
      expect(metrics.unreadInquiriesCount).toBe(2);
    });
  });

  describe("feedGenerator relative image resolution", () => {
    it("resolves root-relative product images to absolute HTTPS site URLs", () => {
      const feed = validateAndBuildFeed([
        {
          id: "p1",
          name: "Tulsi Drops",
          slug: "tulsi-drops",
          price: 299,
          stock_quantity: 12,
          image_url: "/images/tulsi.png",
          is_active: true,
        },
      ]);
      expect(feed.totalValid).toBe(1);
      expect(feed.validItems[0].imageLink).toBe("https://leafandkernel.com/images/tulsi.png");
    });
  });

  describe("CMS revisions retention", () => {
    beforeEach(() => {
      const store: Record<string, string> = {};
      (globalThis as any).localStorage = {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => {
          store[k] = v;
        },
        removeItem: (k: string) => {
          delete store[k];
        },
      };
    });

    it("keeps newest revisions when capped at 200 entries", () => {
      for (let i = 1; i <= 205; i++) {
        saveRevision("product", "prod-cap", `Version ${i}`, { version: i });
      }
      const kept = getRevisions("product", "prod-cap");
      expect(kept.length).toBe(200);
      expect(kept[0].title).toBe("Version 205");
      expect(kept[kept.length - 1].title).toBe("Version 6");
    });
  });
});
