# GALEYR TOURS TRAVEL AND CARGO AGENCY — WhatsApp Business Cloud API Setup & Deployment Guide

This document explains how to configure Meta WhatsApp Business Cloud API credentials, register your webhook, deploy the full-stack application to production, and verify end-to-end messaging for **GALEYR TOURS TRAVEL AND CARGO AGENCY** (`+252674222042`, Phone Number ID `1503235312875389`).

---

## 1. Required Server Environment Variables

Add these variables to your production hosting environment (Cloud Run, Railway, Render, Fly.io, or `.env` on your server — **never commit secrets to GitHub or expose them in client code**):

```env
WHATSAPP_ACCESS_TOKEN=<Your Permanent Meta System User Access Token>
WHATSAPP_PHONE_NUMBER_ID=1503235312875389
WHATSAPP_BUSINESS_ACCOUNT_ID=<Your Meta WhatsApp Business Account ID (WABA ID)>
WHATSAPP_VERIFY_TOKEN=<Strong random string you choose, e.g. galeyr_wa_verify_2026_...>
META_APP_SECRET=<Meta App Dashboard -> App Settings -> Basic -> App Secret>
```

Keep existing required server environment variables configured as well:
- `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`
- `MFA_ENCRYPTION_KEY`, `SESSION_IDLE_MINUTES`

### How to obtain the Meta values:
1. Open [Meta for Developers](https://developers.facebook.com/) and select your WhatsApp Business App.
2. **META_APP_SECRET**: Go to **App Settings → Basic → App Secret** (click Show).
3. **WHATSAPP_PHONE_NUMBER_ID** & **WHATSAPP_BUSINESS_ACCOUNT_ID**: Go to **WhatsApp → API Setup** (`1503235312875389` is already configured as the default Phone Number ID for `+252674222042`). Copy your **WhatsApp Business Account ID (WABA ID)** from the same screen.
4. **WHATSAPP_ACCESS_TOKEN**: In **Meta Business Settings → System Users**, create an Admin System User, assign your WhatsApp App + WhatsApp Account with `whatsapp_business_messaging` and `whatsapp_business_management` permissions, and generate a **non-expiring System User Token** (temporary 24-hour test tokens expire after 1 day).

---

## 2. Meta Webhook Configuration

Once your Node.js/Express backend is deployed behind HTTPS:

1. In **Meta for Developers → Your App → WhatsApp → Configuration**, locate **Webhook** and click **Edit**.
2. Set **Callback URL** to:
   ```
   https://<your-backend-domain>/webhook/whatsapp
   ```
   *(For example, in this environment: `https://<your-cloud-run-url>/webhook/whatsapp`)*
3. Set **Verify Token** to the exact same value stored in `WHATSAPP_VERIFY_TOKEN`.
4. Click **Verify and Save** (`GET /webhook/whatsapp` verifies `hub.mode=subscribe` and `hub.verify_token` and returns `hub.challenge`).
5. Under **Webhook fields**, click **Manage** and subscribe to:
   - **`messages`** (covers inbound text/image/document/audio/location messages and delivery/read/failed statuses).

Every `POST /webhook/whatsapp` call is verified against `X-Hub-Signature-256` using `META_APP_SECRET` and deduplicated in PostgreSQL (`whatsapp_webhook_events`).

---

## 3. Database Setup

The PostgreSQL schema in `src/db/schema.ts` includes these WhatsApp tables:
- `whatsapp_conversations` (customer phone/wa_id, linked ERP `customers.id`, unread count, 24h `last_inbound_at`, staff notes, status)
- `whatsapp_messages` (inbound/outbound text, media ID/MIME/filename, template name, auto-reply flag, Meta `wamid`, delivery status)
- `whatsapp_message_statuses` (full status history: `sent`, `delivered`, `read`, `failed` + error codes)
- `whatsapp_webhook_events` (idempotency deduplication & signature verification log)
- `whatsapp_templates` (synced from Meta WABA; only `APPROVED` templates can be sent)
- `whatsapp_settings` (singleton configuration for `+252674222042`, Greeting, Cargo Services, Travel Tickets, Flight Info, Cargo Tracking, Support auto-replies)

Apply schema changes to any PostgreSQL database with:
```bash
npx drizzle-kit push --config=src/db/drizzle.config.ts
```

---

## 4. Production Deployment Architecture (GitHub Pages Note)

- **Why a backend server is required**: GitHub Pages only hosts static HTML/JS/CSS files and cannot host `POST /webhook/whatsapp`, verify `X-Hub-Signature-256` signatures, connect to PostgreSQL, or protect `WHATSAPP_ACCESS_TOKEN` / `META_APP_SECRET`.
- **Recommended Deployment**:
  - **Option A (Single Full-Stack Deployment — Recommended)**: Build and run both the React frontend (`npm run build`) and Express backend (`NODE_ENV=production npm start`) on **Google Cloud Run**, **Railway**, **Render**, or **Fly.io** on port `3000` (or `PORT`).
  - **Option B (GitHub Pages Frontend + Separate Backend)**: Host the static Vite build on GitHub Pages (configuring your backend's CORS `APP_URL` to your GitHub Pages origin) and host `server.ts` + PostgreSQL on Cloud Run / Render / Railway, pointing Meta's Webhook Callback URL to the backend host (`https://<api-host>/webhook/whatsapp`).

---

## 5. Testing & Verification

1. **Automated Unit & Integration Tests**:
   ```bash
   npx tsx --test src/utils/whatsappLogic.test.ts src/services/whatsapp.integration.test.ts
   ```
2. **Webhook Challenge Check**:
   ```bash
   curl "https://<your-domain>/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=<YOUR_VERIFY_TOKEN>&hub.challenge=TEST123"
   ```
   Expected response: HTTP `200` with body `TEST123`.
3. **Sync Templates & Test Live Customer Chat**:
   - Sign in to the GALEYR ERP as an Admin and open the **WHATSAPP** tab.
   - Open **Auto-Replies & Setup** to confirm all 5 environment indicators show `Configured`.
   - Open **Templates** and click **Sync from Meta** to import Meta-approved templates.
   - Send a WhatsApp message from a customer phone to `+252674222042`: verify it appears in **Inbox**, triggers the Somali greeting/auto-reply (when enabled), and updates delivery/read ticks (`✓` → `✓✓` → blue `✓✓`).
