# WA Coexistence: wedding invite sender

A private, single-admin web app that sends personalised WhatsApp template messages (about 300 wedding invites) **from your own WhatsApp Business app number**, connected to the Cloud API through **WhatsApp Coexistence**. You keep using the Business app on your phone, and the app sends through the Cloud API on the same number.

- **Stack:** Next.js 16 (App Router, TypeScript strict), Supabase Postgres with Drizzle ORM, Tailwind v4, Zod, papaparse, libphonenumber-js.
- **Hosting:** Vercel. The queue runs on Postgres (`FOR UPDATE SKIP LOCKED`) driven by Vercel Cron, with no paid queue service.
- **Meta:** Graph API **v27.0** and Embedded Signup **v5**, where coexistence is on by default. The facts the code relies on, with their sources, are in [`docs/meta-notes.md`](docs/meta-notes.md).

> **Safety defaults.** New installs start in **dry-run mode**: campaigns go through the whole pipeline but nothing is sent to Meta. Turn it off in **Settings** only when you are ready. The **"Send test to my number"** button always sends for real, because that is its purpose.

---

## Contents

1. [How it works](#how-it-works)
2. [Supabase setup](#1-supabase-setup)
3. [Meta app setup](#2-meta-app-setup)
4. [Vercel environment and first deploy](#3-vercel-environment-and-first-deploy)
5. [Connect your number (QR / Embedded Signup)](#4-connect-your-number)
6. [Create your first template](#5-create-your-first-template)
7. [Test-send checklist](#6-test-send-checklist)
8. [Operational notes](#operational-notes)
9. [Costs](#costs)
10. [Local development and tests](#local-development-and-tests)

---

## How it works

| Area | What happens |
| --- | --- |
| **Login** | A single admin password, stored as a bcrypt hash in `ADMIN_PASSWORD_HASH`, issues an httpOnly signed session cookie lasting 7 days. `proxy.ts` (Next 16's middleware) protects everything except `/login`, `/api/webhook` and `/api/worker`; the worker checks `CRON_SECRET` itself. |
| **Connect** | Embedded Signup v5 runs the "Connect your existing WhatsApp Business app" flow. The code is exchanged server-side and the business token is stored encrypted with AES-256-GCM. The app is subscribed to your WABA webhooks, then contact sync and history sync are started inside Meta's 24-hour window. `/register` is **never** called, because the number is already registered by the Business app. |
| **Guests** | CSV import with a preview. Numbers are normalised to E.164 with +91 as the default country; invalid rows are listed with a reason, and duplicates are merged. The guest table supports search, filters, inline edit, delete and CSV export. |
| **Templates** | Builder for an IMAGE, VIDEO or DOCUMENT header (uploaded through Supabase Storage, then Meta's Resumable Upload API), named `{{variables}}` in the body, an optional footer, and up to 2 quick replies plus 1 URL button. You pick the language and request a category (default MARKETING); the app shows the category Meta actually assigns. Status updates arrive by webhook, and there is a manual refresh button. |
| **Campaigns** | Pick an approved template, map each variable to a guest field or fixed text, choose the audience (all, a tag/side/group/RSVP filter, or hand-picked guests), preview the message per guest, then launch. |
| **Queue** | One `message_jobs` row per guest. Jobs are claimed under an advisory lock with `SKIP LOCKED` and sent at about 8 msg/s or less (the coexistence limit is 20). A daily cap applies over a rolling 24h window (default 250, matching Meta's starting limit). Sending is idempotent per (campaign, guest), and the `wamid` is stored. Only retryable errors get exponential backoff. You can pause, resume or cancel a campaign. A job stuck in "sending" is marked *uncertain* and **never** re-sent automatically. |
| **Webhook** | `GET` handles the verification handshake. `POST` verifies `X-Hub-Signature-256` against the raw body, stores the event (deduplicated), returns 200 straight away and processes the event after the response. It handles message statuses, RSVP buttons, free-text replies (saved to the guest's notes), message echoes from your phone, history and contact sync, `account_update` events (including disconnect), and template status, category and quality updates. |
| **Dashboard** | Per-campaign progress, an RSVP summary by tag, recent replies, and how much of the daily cap is used. **Follow-up** lists guests to contact by hand: hard failures such as 131049, plus messages accepted but not delivered after N hours. Each row has a `wa.me` link and the list exports to CSV. |

Error codes are translated into plain language. For example, **131049** shows as *"Not delivered by Meta — send manually from your phone"*. That error is Meta's per-user marketing limit: retrying makes it worse, so the app never retries it.

---

## 1. Supabase setup

1. Create a project, or use your existing one. Pick the region closest to Vercel's (for example `ap-south-1` Mumbai with Vercel `bom1`).
2. **Database connection strings** (Project → Connect):
   - **Transaction pooler** (port **6543**): use this for `DATABASE_URL` on Vercel. The app already sets `prepare: false`, which the pooler needs.
   - **Session pooler** or the direct connection (port **5432**): use this when running migrations from your machine.
3. **Run the migrations** from your machine:

   ```bash
   DATABASE_URL='postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres' npm run db:migrate
   ```

   Everything the app creates lives in its own Postgres schema, **`wedding`**: 10 tables, 4 enum types, and Drizzle's migration log `wedding.__drizzle_migrations`. Nothing is created in, or changed in, `public`, so the app can share a database with other projects. `db/migrations/0000_init.sql` creates the schema, tables and indexes. `0001_seed_and_rls.sql` seeds the single settings row, removes the `anon` and `authenticated` roles' access to the schema, and **enables RLS on every table with no policies**. The `wedding` schema is also not in Supabase's exposed API schemas, so the public API can't see it at all. The app connects as the database owner, so none of this affects it.

   > Already applied to project `tnakgaoqyumgfxklkujl` (13 Dec 2026), together with the matching Drizzle log entries, so running `npm run db:migrate` there is a no-op. Future schema changes go through `npm run db:generate` then `npm run db:migrate`.
4. **Storage:** the app uses a **public** bucket named `invites` (or your `SUPABASE_STORAGE_BUCKET`), and creates it the first time you upload template media if it doesn't exist. It must be public because WhatsApp fetches the header media by URL at send time. It accepts JPEG, PNG, MP4 and PDF files up to 100 MB. Your project's global upload limit (Storage → Settings) still applies on top of that, and is 50 MB on the free plan. Already created on `tnakgaoqyumgfxklkujl`.
5. **API keys** (Project Settings → API): copy the Project URL into `SUPABASE_URL` and the **service_role** key into `SUPABASE_SERVICE_ROLE_KEY`. The service key is used only on the server.

---

## 2. Meta app setup

You need a Meta app of type **Business**, owned by your (verified) business portfolio, with the **WhatsApp** product added. As a Tech Provider or Solution Partner you onboard your own number the same way a client would.

### 2.1 Basic settings

- **App Dashboard → App settings → Basic:** copy the **App ID** into `META_APP_ID` and the **App secret** into `META_APP_SECRET`.
- **App domains:** add your Vercel domain, for example `invites.example.com`.
- **Privacy Policy URL** and **Terms URL:** these are required for Live mode. Any page you control works.
- Switch the app to **Live** mode. Webhooks for real traffic are only delivered to Live apps.

### 2.2 Facebook Login for Business: the Embedded Signup configuration

1. **App Dashboard → Facebook Login for Business → Configurations → Create configuration.**
2. **Login variation:** *WhatsApp Embedded Signup*.
3. **Products:** *WhatsApp Cloud API* (with Marketing Messages Lite or Conversions API off).
4. **Assets:** WhatsApp accounts.
5. **Permissions:** `whatsapp_business_management` and `whatsapp_business_messaging`. Add `business_management` if the dialog offers it.
6. Save, then copy the **Configuration ID** into `META_ES_CONFIG_ID`.

Coexistence needs no special flag in the configuration. The app launches signup with `extras: { version: "v5" }`, and in v5 the *"Connect your existing WhatsApp Business app"* option is on by default.

### 2.3 Allowed domains for the JavaScript SDK

**Facebook Login for Business → Settings:**

- **Login with the JavaScript SDK:** Yes.
- **Allowed Domains for the JavaScript SDK:** `https://<your-vercel-domain>`. Add `https://localhost:3000` only if you test locally over HTTPS.
- **Valid OAuth Redirect URIs:** `https://<your-vercel-domain>/` (the SDK popup flow needs the domain listed).
- Turn on **Client OAuth login**, **Web OAuth login** and **Enforce HTTPS**.

### 2.4 Webhook

**App Dashboard → WhatsApp → Configuration → Webhook:**

- **Callback URL:** `https://<your-vercel-domain>/api/webhook`
- **Verify token:** the exact value of `WEBHOOK_VERIFY_TOKEN`

Click **Verify and save**. The app must already be deployed with that env var set (see step 3).

Then **subscribe** to these webhook fields:

| Field | Used for |
| --- | --- |
| `messages` | Delivery statuses, RSVP buttons, replies |
| `message_template_status_update` | Template approved, rejected or paused |
| `template_category_update` | Meta re-categorising a template |
| `phone_number_quality_update` | Quality rating and messaging limit changes |
| `account_update` | Coexistence onboarding, `PARTNER_REMOVED` (disconnect) |
| `history` | Chat history sync after onboarding |
| `smb_app_state_sync` | Contact sync after onboarding |
| `smb_message_echoes` | Messages you send from the Business app on your phone (used to mark follow-ups as done) |

The app also calls `POST /{waba-id}/subscribed_apps` during onboarding, so your WABA is linked to the app automatically.

---

## 3. Vercel environment and first deploy

1. Push this repo to GitHub and import it in Vercel (framework: Next.js, default settings).
2. Add these **Environment Variables** for Production (and Preview if you use it):

   | Variable | How to get it |
   | --- | --- |
   | `META_APP_ID`, `META_APP_SECRET` | Step 2.1 |
   | `META_ES_CONFIG_ID` | Step 2.2 |
   | `GRAPH_API_VERSION` | `v27.0` |
   | `WEBHOOK_VERIFY_TOKEN` | Any random string of 12+ characters: `openssl rand -hex 16` |
   | `TOKEN_ENCRYPTION_KEY` | `openssl rand -hex 32` (64 hex characters). **Keep a copy:** losing it means reconnecting. |
   | `DATABASE_URL` | Supabase transaction pooler URL (port 6543) |
   | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Step 1.5 |
   | `SUPABASE_STORAGE_BUCKET` | `invites` (optional, this is the default) |
   | `ADMIN_PASSWORD_HASH` | `npm run hash-password -- 'your-password'`, then paste the `base64:…` line. That form avoids `$` escaping problems. |
   | `SESSION_SECRET` | `openssl rand -base64 48` |
   | `CRON_SECRET` | `openssl rand -hex 24`. Vercel Cron sends it automatically as `Authorization: Bearer …`. |
   | `NEXT_PUBLIC_APP_URL` | `https://<your-vercel-domain>` (no trailing slash) |
   | `DRY_RUN` | Optional. `true` forces dry-run regardless of the Settings toggle; useful on Preview deployments. |

   The app validates all of these at startup and refuses to boot with a clear message if one is missing or malformed.

3. **Cron and your Vercel plan.** `vercel.json` schedules `/api/worker` **every minute**, which needs **Vercel Pro**. The Hobby plan only allows cron jobs that run once a day, and a deployment with a per-minute schedule is rejected. On Hobby, change the schedule to once a day (for example `"0 3 * * *"`). Sending still works, because launching a campaign kicks the worker straight away and each run re-invokes itself while jobs remain (up to 30 links per chain). The daily cron then acts only as a safety net.
4. Deploy. Open `https://<your-vercel-domain>/login` and sign in.
5. Go back to **Meta → WhatsApp → Configuration** and verify the webhook (step 2.4).

---

## 4. Connect your number

Before you start, check that:

- your number is on the **WhatsApp Business app** (not personal WhatsApp), running a **recent version**, in a country where coexistence is supported (India is), and
- you have your phone in hand.

Then:

1. In the app, open **Connect** and click **Connect WhatsApp Business app**.
2. In the Meta popup, log in, then pick or create your business portfolio.
3. Choose **"Connect your existing WhatsApp Business app"** and enter your number.
4. Meta shows a **QR code**. On your phone, open the WhatsApp Business app and scan the code from the prompt it shows (or from the app's notification). Approve, and choose whether to **share chat history**.
5. Back in the popup, click **Finish**. The app receives the code, which expires in 5 minutes, and completes onboarding automatically:
   - exchanges the code for a business token, encrypts it and stores it;
   - subscribes the app to your WABA;
   - reads your phone number details;
   - starts **contact sync**, then **history sync**. Each of these can only be started **once**, within **24 hours** of onboarding. The Connect page shows their progress, and if one fails a button lets you retry while the window is still open.
6. Open **Settings** to see your number, WABA ID, quality rating, messaging limit and coexistence state (`is_on_biz_app = true`, `platform_type = CLOUD_API`). These are read live from the Graph API.

---

## 5. Create your first template

1. Open **Templates → New template**.
2. **Name:** lowercase with underscores, for example `wedding_invite_2027`. Then pick the **language** (for example English `en`, or Hindi `hi`).
3. **Category:** leave it as **MARKETING**. Invitations are marketing in Meta's taxonomy. If Meta decides otherwise, the table shows the category it assigned.
4. **Header** (optional): upload your e-card as an image (JPEG/PNG, up to 5 MB), a video (MP4, up to 16 MB) or a PDF (up to 100 MB).
5. **Body:** write the message using named variables, for example:

   ```text
   Dear {{guest_name}}, with joy we invite you to the wedding of Ananya & Rohan on {{date}} at {{venue}}. Please let us know if you can join us!
   ```

   Fill in an example value for each variable. Meta requires examples and reviews them.
6. **Footer** (optional), for example *Reply STOP to opt out*.
7. **Buttons:** the first quick reply means **attending** and the second means **not attending**. For example *"Yes, attending 🎉"* and *"Sorry, can't make it"*, each 25 characters or fewer. You can add a URL button for the venue map or a wedding website.
8. Submit. Approval usually takes from a few minutes up to 24h; the status updates by itself through the webhook, or click **Refresh**.

Templates created directly in WhatsApp Manager can be pulled in with **Sync from Meta**.

---

## 6. Test-send checklist

Work through these in order before sending to real guests:

- [ ] **Settings** shows the number as *connected*, quality *GREEN*, and coexistence on.
- [ ] The Meta webhook shows as verified, and all eight fields above are subscribed.
- [ ] The template shows **APPROVED**.
- [ ] Import your guests. Fix every row in the **Rejected** list, or accept that those guests are skipped.
- [ ] Add yourself, or a family member, as a guest tagged `test`.
- [ ] Create a campaign, map the variables, and preview a few guests (check names, dates and the header image).
- [ ] With **dry-run ON**, launch the campaign. Watch it complete with `dry-run-…` IDs, then check the counts on the dashboard. Dry-run jobs don't count against the cap and never appear on the Follow-up list.
- [ ] Click **Send test to my number** (set your number in Settings first). Within a few seconds you should receive the real template, with buttons.
- [ ] On your phone, tap the *attending* button. The guest's RSVP updates, a reply appears on the dashboard, and the message status moves from sent to delivered to read.
- [ ] Reply with free text. It should appear in that guest's notes.
- [ ] In Settings, turn **dry-run OFF**. Create a campaign for the `test` tag only, launch it, and confirm it arrives.
- [ ] Launch the real campaign. Keep the daily cap at Meta's messaging limit, which starts at 250 unique users per rolling 24h and is shown in Settings. A campaign larger than the cap simply continues the next day.
- [ ] The next day, open **Follow-up** and message anyone listed from your phone using the `wa.me` links.

---

## Operational notes

**Keep the Business app alive**

- **Open the WhatsApp Business app at least every 13 days.** If the app on your phone isn't opened for about 14 days, Meta disconnects the Cloud API side (an `account_update` event `PARTNER_REMOVED` with reason `PRIMARY_INACTIVITY`). The dashboard shows a reminder. If you are disconnected, run **Connect** again.
- **Never uninstall the WhatsApp Business app, and never re-register the number on another phone.** Either one breaks coexistence.
- Messages sent from the API appear on your phone as *echoes*, and messages you send from the phone are mirrored to the app (`smb_message_echoes`). Both sides stay in sync.

**Disconnecting coexistence**

- The Cloud API *deregister* endpoint does **not** work for coexistence numbers. To disconnect, open the Business app → **Settings → Account → Business Platform → Disconnect Account**.
- The app receives `PARTNER_REMOVED` and marks the account as disconnected; sending stops until you reconnect.
- To also revoke the app's access, go to Meta Business Settings → Integrations → Connected apps.

**Limits and quality**

- **Messaging limit:** Meta counts unique users per rolling 24h, **per business portfolio**, starting at 250. Keep **Settings → Daily cap** at or below your limit.
- **Throughput:** coexistence numbers are fixed at 20 messages per second. The app stays at about 8/s.
- **131049 (per-user marketing limit):** Meta limits how many marketing templates one person receives from all businesses. These guests land on **Follow-up**. Message them yourself from your phone; a personal message isn't subject to this limit. Don't re-send the template within 24h.
- **Quality rating:** if many people block or report you, quality drops and Meta may pause the template. The app pauses the campaign on account-level errors and shows the reason.

**Errors and retries**

- **Retryable errors** (rate limits, temporary Meta errors and timeouts) back off exponentially: 30s, doubling each time up to 30 minutes, for at most 5 attempts.
- **"Uncertain" jobs:** a job interrupted mid-send is marked *uncertain* instead of being retried, so a guest can never get the invite twice. They appear on **Follow-up**: check your phone's chat with that guest (the echo shows whether it went out), and message them yourself if it didn't.

**Privacy and security**

- Logs mask phone numbers (`+91******3210`) and redact tokens.
- The business token is encrypted at rest with AES-256-GCM. If you rotate `TOKEN_ENCRYPTION_KEY`, you need to connect again.
- All data is in the private `wedding` schema: it isn't exposed through Supabase's REST API, the public API roles have no access to it, and RLS is enabled with no policies.

**India billing (time-sensitive)**

- Meta's pricing docs say businesses whose Billing Hub *Sold-To* country is India must move **every Messaging account in the portfolio to INR billing by 31 December 2026**.
- From 1 January 2027, Meta stops delivering messages for non-INR accounts of eligible businesses.
- Check this in **Billing Hub** before your send date. Meta offers a Currency Migration API to make the switch.

---

## Costs

- **Meta:** each delivered **marketing** template message to an Indian number is charged at Meta's **India marketing rate**, which you can find on the official rate card (WhatsApp pricing docs → *Rate cards and volume tiers* → **INR list rates**, or business.whatsapp.com/products/platform-pricing).
- **GST:** Meta invoices Indian businesses in INR and adds **18% GST** on top of that rate.
- **Estimate:** `guests × India marketing rate × 1.18`. For example, if the rate were ₹0.80, 300 invites would cost 300 × 0.80 × 1.18 ≈ **₹283**. Check the current rate card before relying on this figure.
- **Free messages:** replies sent while a guest's 24h customer-service window is open (for example, after they tap a button) are service messages. Meta gives a free monthly allowance of these per number, and charges beyond it. Messages you type in the Business app on your phone are not billed through the Cloud API.
- **Failures are free:** 131049 failures, and messages that are never delivered, are not charged.
- **Hosting:** Supabase's free tier is enough. Vercel Hobby is free (with the daily-cron note in step 3); Pro is about $20/month if you want the per-minute cron.

---

## Local development and tests

```bash
npm install
```

```bash
cp .env.example .env.local
```

Fill in `.env.local`, then:

```bash
npm run db:migrate
```

```bash
npm run dev
```

The Embedded Signup popup needs an HTTPS origin that is listed in the Meta app, so test **Connect** on a deployed URL. Everything else works on localhost in dry-run mode.

```bash
npm test
```

The tests run against an in-process Postgres (PGlite) using the real migrations, with no network access. They cover:

- phone normalisation;
- CSV parsing;
- template validation and rendering, including send payloads;
- webhook signature verification and webhook processing (statuses, RSVPs, echoes, disconnects);
- job claiming (skip-locked, caps, retries, stale recovery);
- an end-to-end dry-run flow: launch, worker, webhook, dashboard counts and follow-up.

```bash
npm run typecheck
```

**Project layout**

```text
app/(app)/        admin pages: dashboard, guests, templates, campaigns, follow-up, settings, connect
app/api/          route handlers: auth, onboarding, guests, templates, media, campaigns, worker, webhook
lib/whatsapp/     typed Graph API client, error classification, onboarding/sync, account status
lib/queue.ts      job claiming, cap, status transitions (pure SQL, unit-tested)
lib/sender.ts     worker loop: claim → render → send → record
lib/webhook.ts    webhook event processing
db/               Drizzle schema and SQL migrations
docs/             Meta platform notes with sources
```
