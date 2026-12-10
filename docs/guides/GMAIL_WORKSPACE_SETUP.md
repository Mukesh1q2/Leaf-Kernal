# Google Workspace Gmail API Setup Guide for Order Notifications
**Leaf & Kernel Superfoods (`customercare@leafandkernel.com`)**

This guide provides step-by-step instructions for authorizing the store's Google Workspace mailbox (`customercare@leafandkernel.com`) to send transactional order confirmations and admin notifications directly from Supabase Edge Functions over HTTPS.

---

## 1. Architectural Highlights

- **Direct HTTPS REST API**: Uses `https://gmail.googleapis.com/gmail/v1/users/me/messages/send`. No SMTP ports, no third-party email relays, and no credentials committed to git or exposed to browser bundles.
- **Server-Side Google OAuth 2.0**: The Edge Function exchanges an offline `refresh_token` for short-lived access tokens via `https://oauth2.googleapis.com/token`.
- **Database-Backed Idempotency**: Order dispatches are tracked in PostgreSQL (`public.order_email_dispatches` and `public.orders`). Duplicate webhook and payment verification callbacks are safely skipped, while partial failures can be retried independently without sending duplicate emails to the buyer.
- **Security Isolation**: Customer emails receive order line items, address, and live tracking links. Admin emails receive order details and fulfillment links, while private payment signatures, webhook secrets, and API credentials are systematically filtered out.

---

## 2. Google Cloud Platform Setup Instructions

### Step 1: Open Google Cloud Console
1. In your browser, navigate to [Google Cloud Console](https://console.cloud.google.com).
2. Ensure you are signed in under your Google Workspace administrator or customer care account: **`customercare@leafandkernel.com`**.

### Step 2: Create or Select a Project
1. On the top navigation bar, click the **Project Selector** dropdown.
2. Click **New Project** (or select your existing production project, e.g. `leaf-kernel`).
3. Set the Project Name: **`leaf-kernel-notifications`**.
4. Set the Organization: **`leafandkernel.com`** (if prompted).
5. Click **Create** and ensure the project is active.

### Step 3: Enable the Gmail API
1. Open the left menu and navigate to **APIs & Services > Library** (or go to `https://console.cloud.google.com/apis/library`).
2. In the search bar, search for **`Gmail API`**.
3. Select **Gmail API** from the results and click **Enable**.

### Step 4: Configure OAuth Consent Screen
1. Navigate to **APIs & Services > OAuth consent screen** (`https://console.cloud.google.com/apis/credentials/consent`).
2. Choose **User Type**:
   - **Internal** (*Highly Recommended for Google Workspace*): Restricts authorization to `@leafandkernel.com` accounts and skips Google's public verification process.
   - **External**: If using testing mode, remember to add `customercare@leafandkernel.com` to the Test Users list.
3. Click **Create** and complete App Information:
   - **App name**: `Leaf & Kernel Store Notifications`
   - **User support email**: `customercare@leafandkernel.com`
   - **Developer contact email**: `customercare@leafandkernel.com`
4. Click **Save and Continue**.
5. In the **Scopes** section:
   - Click **Add or Remove Scopes**.
   - Search for and select: `https://www.googleapis.com/auth/gmail.send` (*Send messages on your behalf*).
   - Click **Update** and then **Save and Continue**.

### Step 5: Create OAuth 2.0 Client Credentials
1. Navigate to **APIs & Services > Credentials** (`https://console.cloud.google.com/apis/credentials`).
2. Click **+ Create Credentials > OAuth client ID**.
3. Set **Application type**: **Web application**.
4. Set **Name**: `Leaf & Kernel Supabase Dispatcher`.
5. Under **Authorized redirect URIs**, add:
   - `https://developers.google.com/oauthplayground` (useful for generating the initial offline refresh token).
6. Click **Create**.
7. Note down your **Client ID** (ends with `.apps.googleusercontent.com`) and **Client Secret**.

### Step 6: Generate the Offline Refresh Token
To allow Supabase Edge Functions to send emails autonomously without requiring manual browser logins:

1. Open [Google OAuth 2.0 Playground](https://developers.google.com/oauthplayground) in a browser tab.
2. In the upper right corner, click the **Gear icon (OAuth 2.0 configuration)**:
   - Check the box: **Use your own OAuth credentials**.
   - Enter your **OAuth Client ID**.
   - Enter your **OAuth Client secret**.
   - Close the configuration panel.
3. Under **Step 1: Select & authorize APIs**:
   - In the input box, enter: `https://www.googleapis.com/auth/gmail.send`.
   - Click **Authorize APIs**.
4. In the Google sign-in prompt:
   - Select **`customercare@leafandkernel.com`**.
   - Click **Allow** to authorize the permission.
5. In **Step 2: Exchange authorization code for tokens**:
   - Click the blue **Exchange authorization code for tokens** button.
6. Copy the resulting **Refresh token** (starts with `1//...`).
   *Note: Treat this refresh token as a private server credential.*

---

## 3. Supabase Edge Functions Secret Configuration

Once you have your credentials, configure them in Supabase production. **Never commit these values to git.**

### Required Secret Keys

| Secret Name | Description | Example / Recommended Value |
| :--- | :--- | :--- |
| `GMAIL_CLIENT_ID` | Google OAuth Client ID | `xxxxxxxxxxxx-xxxxxxxx.apps.googleusercontent.com` |
| `GMAIL_CLIENT_SECRET` | Google OAuth Client Secret | `GOCSPX-xxxxxxxxxxxxxxxxxxxx` |
| `GMAIL_REFRESH_TOKEN` | Authorized offline refresh token | `1//xxxxxxxxxxxxxxxxxxxxxxxxxxxx` |
| `GMAIL_USER_EMAIL` | Sender mailbox address | `customercare@leafandkernel.com` |
| `ADMIN_NOTIFICATION_EMAIL` | Destination for new order alerts | `customercare@leafandkernel.com` |
| `SITE_URL` | Base storefront URL for tracking links | `https://www.leafandkernel.com` |

### Setting Secrets via Supabase CLI
```bash
npx supabase secrets set \
  GMAIL_CLIENT_ID="your-client-id.apps.googleusercontent.com" \
  GMAIL_CLIENT_SECRET="your-client-secret" \
  GMAIL_REFRESH_TOKEN="your-refresh-token" \
  GMAIL_USER_EMAIL="customercare@leafandkernel.com" \
  ADMIN_NOTIFICATION_EMAIL="customercare@leafandkernel.com" \
  SITE_URL="https://www.leafandkernel.com"
```

*(Alternatively, configure these via **Supabase Dashboard > Project Settings > Edge Functions > Secrets**).*

---

## 4. Database Migration & Audit Table

The idempotency layer creates `public.order_email_dispatches` and attaches tracking columns to `public.orders`.

Apply the migration when deploying to your database:
```bash
npx supabase db push
```
Or run the SQL file in Supabase SQL Editor:
- `supabase/migrations/20261114220000_order_email_notifications_and_idempotency.sql`

### Tracking Delivery in the Database
Staff and administrators can query delivery statuses anytime:
```sql
SELECT 
  o.id AS order_id,
  o.total,
  o.customer_email_status,
  o.customer_email_sent_at,
  o.customer_email_error,
  o.admin_email_status,
  o.admin_email_sent_at,
  d.provider,
  d.message_id
FROM public.orders o
LEFT JOIN public.order_email_dispatches d ON d.order_id = o.id
ORDER BY o.created_at DESC;
```

---

## 5. Verification & Testing

Verify that all unit and integration tests pass locally:
```bash
npm test src/test/gmail_order_notifications.test.ts
```

All 12 test scenarios verify:
1. RFC 4648 URL-safe Base64 encoding and RFC 2047 MIME subject formatting.
2. Google OAuth 2.0 token exchange and error recovery.
3. HTTPS message dispatch to `https://gmail.googleapis.com/gmail/v1/users/me/messages/send`.
4. Idempotency against duplicate webhook / payment-verification calls.
5. Partial failure retry handling (retrying failed admin notifications without duplicating sent customer emails).
6. Clear delivery failure logging when credentials are unset.

