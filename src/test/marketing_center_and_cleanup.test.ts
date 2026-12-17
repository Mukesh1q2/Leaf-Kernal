import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn(() => ({
      select: vi.fn().mockResolvedValue({ data: [], error: null }),
      insert: vi.fn().mockResolvedValue({ error: null }),
    })),
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
    },
  },
}));

import { canAccessRoute } from "@/lib/cmsRoles";
import {
  buildTrackedUtmUrl,
  canPerformMarketingAction,
  containsDisallowedHealthClaim,
  hasAnyMarketingCenterAccess,
  normalizeUtmToken,
  type MyMarketingAccess,
} from "@/lib/marketingAccess";
import { generateProductSchema } from "@/lib/seo";
import {
  validateAndBuildFeed,
  generateGoogleMerchantXml,
  generateMetaCatalogCsv,
} from "@/lib/feedGenerator";
import {
  clearEmittedCommerceEventsForTest,
  emitCommerceEvent,
} from "@/lib/commerceEvents";

describe("Marketing Center RBAC, Feature Controls, Privacy & Cleanup Safeguards", () => {
  beforeEach(() => {
    clearEmittedCommerceEventsForTest();
    localStorage.clear();
    sessionStorage.clear();
  });

  describe("1. Master Admin Exclusivity & Scoped Delegation", () => {
    it("blocks non-master admin and editor from /admin/marketing by default", () => {
      expect(canAccessRoute(["admin"], "/admin/marketing", false, false)).toBe(false);
      expect(canAccessRoute(["editor"], "/admin/marketing", false, false)).toBe(false);
      expect(canAccessRoute(["admin"], "/admin/settings/features", false, true)).toBe(false);
    });

    it("allows Master Admin into /admin/marketing and /admin/settings/features", () => {
      expect(canAccessRoute(["admin"], "/admin/marketing", true, false)).toBe(true);
      expect(canAccessRoute(["admin"], "/admin/settings/features", true, false)).toBe(true);
    });

    it("allows delegated editor/admin only for explicitly granted non-expired capabilities", () => {
      expect(canAccessRoute(["editor"], "/admin/marketing", false, true)).toBe(true);
      expect(canAccessRoute(["customer_support"], "/admin/marketing", false, true)).toBe(false);

      const delegatedAccess: MyMarketingAccess = {
        is_master: false,
        roles: ["editor"],
        enabled_flags: { marketing_utm_builder: true, marketing_meta_ads: true },
        delegations: [
          {
            id: "d1",
            user_id: "u1",
            capability_key: "marketing_utm_builder",
            can_read: true,
            can_draft: true,
            can_edit: true,
            can_submit_for_review: true,
            can_publish: false,
            can_delete: false,
            expires_at: new Date(Date.now() + 86_400_000).toISOString(),
            is_active: true,
          },
          {
            id: "d2",
            user_id: "u1",
            capability_key: "marketing_meta_ads",
            can_read: true,
            can_draft: true,
            can_edit: false,
            can_submit_for_review: false,
            can_publish: false,
            can_delete: false,
            // Expired delegation must fail closed
            expires_at: new Date(Date.now() - 60_000).toISOString(),
            is_active: true,
          },
        ],
      };

      expect(hasAnyMarketingCenterAccess(delegatedAccess)).toBe(true);
      expect(
        canPerformMarketingAction({
          access: delegatedAccess,
          capability: "marketing_utm_builder",
          action: "edit",
        })
      ).toBe(true);
      expect(
        canPerformMarketingAction({
          access: delegatedAccess,
          capability: "marketing_utm_builder",
          action: "publish",
        })
      ).toBe(false);
      // Expired delegation is rejected
      expect(
        canPerformMarketingAction({
          access: delegatedAccess,
          capability: "marketing_meta_ads",
          action: "read",
        })
      ).toBe(false);
    });

    it("fails closed when a feature control flag is globally disabled", () => {
      const masterAccess: MyMarketingAccess = {
        is_master: true,
        roles: ["admin"],
        delegations: [],
        enabled_flags: { marketing_utm_builder: false },
      };

      expect(
        canPerformMarketingAction({
          access: masterAccess,
          capability: "marketing_utm_builder",
          action: "edit",
          flags: { marketing_utm_builder: { is_enabled: false } },
        })
      ).toBe(false);
    });
  });

  describe("2. UTM Builder & Compliance Guardrails", () => {
    it("normalizes tokens and blocks quiz/health query injection", () => {
      expect(normalizeUtmToken("Meta Paid!! Social 01")).toBe("meta_paid_social_01");

      const ok = buildTrackedUtmUrl({
        destinationPath: "/product/ashwagandha-capsules",
        source: "Instagram Bio",
        medium: "Social",
        campaign: "Daily Energy",
        content: "Story Card A",
      });
      expect(ok.error).toBeUndefined();
      expect(ok.url).toBe(
        "https://www.leafandkernel.com/product/ashwagandha-capsules?utm_source=instagram_bio&utm_medium=social&utm_campaign=daily_energy&utm_content=story_card_a"
      );

      const quizBlocked = buildTrackedUtmUrl({
        destinationPath: "/quiz?concern=immunity",
        source: "meta",
        medium: "paid_social",
        campaign: "launch",
      });
      expect(quizBlocked.error).toMatch(/quiz parameters/i);

      const healthTermBlocked = buildTrackedUtmUrl({
        destinationPath: "/shop",
        source: "google",
        medium: "cpc",
        campaign: "diabetes_cure_promo",
      });
      expect(healthTermBlocked.error).toMatch(/health quiz goals|symptoms|condition/i);
    });

    it("flags prohibited medical/cure claims in marketing copy", () => {
      expect(containsDisallowedHealthClaim("This tea cures diabetes permanently")).toBe(true);
      expect(containsDisallowedHealthClaim("Pure small-batch Moringa leaf powder for daily greens")).toBe(false);
    });
  });

  describe("3. Privacy, Consent & Event Deduplication", () => {
    it("respects declined consent and deduplicates repeated purchase events by eventId", () => {
      localStorage.setItem("cookie_consent", "declined");
      expect(
        emitCommerceEvent({
          eventName: "purchase",
          eventId: "lk_purchase_ord_1",
          orderId: "ord_1",
          totalValue: 799,
        })
      ).toBe(false);

      localStorage.setItem("cookie_consent", "accepted");
      expect(
        emitCommerceEvent({
          eventName: "purchase",
          eventId: "lk_purchase_ord_1",
          orderId: "ord_1",
          totalValue: 799,
        })
      ).toBe(true);

      // Duplicate emission for the same eventId / order is blocked
      expect(
        emitCommerceEvent({
          eventName: "purchase",
          eventId: "lk_purchase_ord_1",
          orderId: "ord_1",
          totalValue: 799,
        })
      ).toBe(false);
    });
  });

  describe("4. SEO Review Schema & Product Feed Diagnostics", () => {
    it("omits aggregateRating when product has 0 verified reviews", () => {
      const noReviewSchema = generateProductSchema({
        id: "p1",
        name: "Moringa Powder",
        slug: "moringa-powder",
        price: 599,
        rating: 4.8,
        review_count: 0,
      });
      expect(noReviewSchema.aggregateRating).toBeUndefined();

      const verifiedSchema = generateProductSchema({
        id: "p2",
        name: "Ashwagandha Capsules",
        slug: "ashwagandha-capsules",
        price: 699,
        rating: 4.9,
        review_count: 3,
      });
      expect(verifiedSchema.aggregateRating).toEqual({
        "@type": "AggregateRating",
        ratingValue: 4.9,
        reviewCount: 3,
      });
    });

    it("excludes draft/bundle-category items and includes IN shipping & return policy in GMC XML", () => {
      const diag = validateAndBuildFeed([
        {
          id: "p-ok",
          name: "Jumbo Makhana",
          slug: "jumbo-makhana",
          price: 499,
          stock_quantity: 20,
          image_url: "https://www.leafandkernel.com/makhana.jpg",
          is_active: true,
          category_slug: "superfoods",
          category_is_active: true,
        },
        {
          id: "p-bundle-cat",
          name: "Legacy Trio Combo",
          slug: "legacy-trio-combo",
          price: 1099,
          stock_quantity: 5,
          image_url: "https://www.leafandkernel.com/trio.jpg",
          is_active: true,
          category_slug: "bundles",
          category_is_active: false,
        },
      ]);

      expect(diag.totalValid).toBe(1);
      expect(diag.totalExcluded).toBe(1);
      expect(diag.errors[0].issues[0]).toContain("Admin → Bundles");

      const xml = generateGoogleMerchantXml(diag.validItems, true);
      expect(xml).toContain("<g:country>IN</g:country>");
      expect(xml).toContain("<g:return_policy_label>");

      const csv = generateMetaCatalogCsv(diag.validItems, true);
      expect(csv).toContain("Jumbo Makhana");
    });
  });

  describe("5. SQL Migration Safeguards Inspection", () => {
    it("contains non-self approval constraint, protected financial trigger exception, and immutable audit table", () => {
      const sqlPath = path.resolve(
        process.cwd(),
        "supabase/migrations/20261217120000_marketing_center_delegation_cleanup.sql"
      );
      const sql = fs.readFileSync(sqlPath, "utf8");

      expect(sql).toContain("CONSTRAINT chk_marketing_approval_no_self_decision CHECK (reviewed_by IS NULL OR reviewed_by <> requested_by)");
      expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.test_order_cleanup_audit");
      expect(sql).toContain("CREATE OR REPLACE FUNCTION public.check_product_references");
      expect(sql).toContain("CREATE OR REPLACE FUNCTION public.delete_or_archive_product_atomic");
      expect(sql).toContain("CREATE OR REPLACE FUNCTION public.cleanup_pending_test_orders_atomic");
      expect(sql).toContain("trg_prevent_test_order_audit_delete");
      expect(sql).toContain("COALESCE(current_setting('app.master_test_order_cleanup', true), '') = 'true'");
    });
  });
});
