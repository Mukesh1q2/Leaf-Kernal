# Leaf & Kernel Marketing Center, Feature Safeguards & Cleanup Guide

## 1. Access & Security Model

- **Master Admin Exclusivity by Default:** `/admin/marketing` and all 10 new controls (`marketing_overview`, `marketing_utm_builder`, `marketing_creatives`, `marketing_seo`, `marketing_product_feed`, `marketing_social_organic`, `marketing_meta_ads`, `marketing_google_ads`, `master_product_deletion`, `master_test_order_cleanup`) are restricted to `is_master = true` by default. Even a standard `admin` role cannot enter `/admin/marketing` without an active delegated permission row.
- **Granular Feature Controls:** Master Admin can toggle any feature in `/admin/settings/features`. Disabling a feature immediately blocks both the UI and database RPC / Edge Function execution. `/admin/settings/features` always remains accessible to Master Admin so disabled features can be re-enabled.
- **Least-Privilege Delegations & Non-Self Approvals:** Master Admin can grant expiring, revocable, per-capability permissions (`read`, `draft`, `edit`, `submit_for_review`, `publish`, `delete`) to non-master `admin`, `editor`, or `content_manager` accounts under **Marketing Center → Access & Approvals**. Sensitive actions (campaign publishing, ad spend changes, organic publishing, product deletion, test-order cleanup) require an approved `marketing_approval_requests` row where `reviewed_by <> requested_by` (enforced by PostgreSQL `CHECK` constraint).

## 2. Privacy & External Data Shared Per Platform

Leaf & Kernel enforces privacy-first conversion tracking:
- **Consent Gating:** `ConsentBanner.tsx` persists `localStorage.cookie_consent` (`"accepted"` or `"declined"`). Visitors can update preferences anytime from the footer **Privacy & Analytics** button.
- **Health Quiz Isolation:** Quiz answers, wellness concerns, and symptom/goal selections are **never** emitted into URLs, UTM tags, GA4 events, Meta Pixel/CAPI payloads, or ad audiences.
- **Transaction Deduplication:** Browser and server `purchase` events share the deterministic event ID `lk_purchase_<order_id>`.

| Platform | Required Supabase Edge Function Secrets | Data Sent (When Enabled & Consented) | Blocked / Never Sent |
|---|---|---|---|
| **GA4 Tag & Measurement Protocol** | `VITE_GA_MEASUREMENT_ID` (frontend tag), `GA4_MEASUREMENT_ID`, `GA4_API_SECRET` | Page path (query stripped on `/quiz`), anonymized `view_item`, `add_to_cart`, `remove_from_cart`, `begin_checkout`, `add_shipping_info`, `add_payment_info`, `purchase` (`INR`, order ID) | Emails, phones, street addresses, quiz answers, ad personalization signals (`allow_ad_personalization_signals: false`) |
| **Meta Pixel & Conversions API** | `META_PIXEL_ID`, `META_CAPI_ACCESS_TOKEN` (optional `META_TEST_EVENT_CODE`) | Server-verified `Purchase` / `Refund` with `event_id = lk_purchase_<order_id>`, total INR value, currency | Customer PII (`email`, `phone`, `address`), health quiz traits, custom health audiences |
| **Google Merchant Center** | `GOOGLE_GMC_MERCHANT_ID`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_REFRESH_TOKEN` | Active non-bundle product ID, title, cleaned description, canonical URL, HTTPS image, INR price, INR shipping rate, return policy label | Draft products, out-of-stock/inactive categories, synthetic review ratings |
| **Meta Paid Ads & IG/FB Organic** | `META_AD_ACCOUNT_ID`, `META_PAGE_ID`, `IG_BUSINESS_ACCOUNT_ID`, `META_SYSTEM_USER_TOKEN` | Approved campaign/creative metadata, compliance-checked copy | Unsupported cure/medical claims, quiz audiences, billing/card info (kept in Meta Business Suite) |
| **Google Ads** | `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CUSTOMER_ID`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_REFRESH_TOKEN` | Campaign name, budget cap, landing URL, verified store conversion goals | Customer PII, unapproved product feeds, billing credentials |

## 3. Master Admin Product Deletion & Test-Order Cleanup

### Safe Individual Product Deletion (`Admin → Products`)
- Bulk deletion of products has been removed from the toolbar to prevent accidental history loss.
- Clicking Trash runs `check_product_references(product_id)` across `order_items`, `bundle_items`, `product_reviews`, `subscriptions`, `marketing_campaigns`, and `inventory_movements`.
- If any protected record references the product, permanent deletion is blocked both in UI and PostgreSQL (`23503`), and staff are guided to **Safe Deactivate / Archive (Draft)**.
- Unreferenced products require typing the exact product name and optional audit reason; delegates must hold an approved `product_delete` approval request from a higher-privileged reviewer.

### Pending Test-Order Cleanup (`Admin → Orders → Test-Order Cleanup`)
- Pending customer checkouts are never auto-classified as test orders.
- Eligible records must be explicitly tagged **Confirmed Test Order** (`tag_test_order`), still have `status = 'pending'`, no captured Razorpay payment (`stripe_session_id` empty or unpaid `order_...`), no `refund_id`, no Bigship/tracking data (`deliveries`), and zero dispatched emails.
- Executing `cleanup_pending_test_orders_atomic` writes an immutable PII-free row to `test_order_cleanup_audit` and `admin_activity_log`, sends **no** customer/admin emails and issues **no** refunds.

## 4. Manual Production Deployment Checklist (Owner Action Required)

1. Apply database migration to Supabase (`zqumclyhsgzjolbgfcwa`):
   - `supabase/migrations/20261217120000_marketing_center_delegation_cleanup.sql`
2. Deploy updated Edge Functions:
   - `marketing-ops`
   - `verify-razorpay-payment`
   - `razorpay-webhook`
3. Configure desired platform secrets in **Supabase Dashboard → Edge Functions → Secrets** (e.g., `META_PIXEL_ID`, `META_CAPI_ACCESS_TOKEN`, `META_TEST_EVENT_CODE`, `GA4_MEASUREMENT_ID`, `GA4_API_SECRET`, `GOOGLE_GMC_MERCHANT_ID`, etc.) and verify Meta App Review (`ads_management`, `pages_manage_posts`, `instagram_content_publish`) / Google Ads developer token approval before submitting live campaigns.
4. Deploy frontend after pushing/merging the reviewed `codex/marketing-center-and-cleanup` branch.
