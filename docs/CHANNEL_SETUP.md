# Channel Setup Guide

This guide covers WhatsApp (Meta Cloud API), Whapi, and Telegram setup, including webhooks, secrets, local testing with ngrok, and practical notes.

All channel credentials are stored per-business in Supabase Vault (via the channels/connectors flows). Do not put channel secrets in environment variables.

## General notes

- Webhook URLs: `https://<your-domain>/api/webhooks/<channel>` where `<channel>` is `whatsapp`, `whapi`, or `telegram` (see `app/api/webhooks/[channel]/route.ts`).
- Channel types: `telegram | whatsapp | whapi` (enforced by schemas; Whapi added as "WhatsApp (Whapi)").
- Outbound queue + reconciliation via cron (`/api/cron/channels`) — see `vercel.json` and `proxy.ts`.
- Verify endpoints for some providers: see business channel routes (`app/api/business/channels/*/verify/route.ts`).

---

## WhatsApp (Meta Cloud API)

### Prerequisites
- Meta Business Suite account
- Verified Business Account (may require business verification; process can take days)
- Access to WhatsApp Business Platform

### Steps
1. Create a Meta Developer App → select "Business" → "WhatsApp Business API".
2. Get **Phone Number ID** and **WhatsApp Business Account ID**.
3. Generate a **Permanent Access Token** (system user or appropriate permissions). Tokens should be treated as secrets.
4. Configure webhook URL: `https://<your-domain>/api/webhooks/whatsapp`
5. Subscribe to webhook fields: `messages`, `message_status`, etc. (as required by your integration). Verify token is configured per business during channel setup (stored in Vault).
6. Register the phone number and complete display name approval.
7. Message templates: create and get approved for outbound messages requiring templates (depending on region/policy).
8. In the app (Business → Channels), connect WhatsApp Meta Cloud API and store secrets in Vault. Use the per-business channel UI to verify connectivity and webhook registration.

**Keep the credentials distinct:** Store the Meta webhook verify token in the inbound verification field and the Meta App Secret in the dedicated **Meta App Secret** field. QOTAN uses the verify token only for the GET challenge and the App Secret only for `X-Hub-Signature-256` POST validation. The App Secret must be configured; missing or invalid signatures are rejected. Apply migration `042_whatsapp_meta_app_secret.sql` before deploying this change. Before public launch, verify the Meta dashboard handshake and signed delivery using a development number and test recipients.

### Notes
- The GET handshake uses the per-business verify token from Vault; POST signature validation uses the separately stored Meta App Secret.
- Raw body is needed for signature verification where applicable — the app receives the body as-is for verification.
- Local testing: use ngrok to expose `http://localhost:3000` as HTTPS and register that temporary URL (or swap back to production before going live).

---

## Whapi (WhatsApp via Whapi.cloud)

Whapi is an alternative provider to send/receive WhatsApp messages. Labels in the UI are "WhatsApp (Whapi)".

### Prerequisites
- Whapi account at https://whapi.cloud/
- Instance/API token from your Whapi instance

### Steps
1. Create a Whapi instance and get your **API Token** (instance token).
2. Configure webhook URL in Whapi dashboard: `https://<your-domain>/api/webhooks/whapi`
3. Subscribe to inbound events/messages as per Whapi docs.
4. In the app, connect "WhatsApp (Whapi)" under Channels. Store the API token/instance credentials in Supabase Vault via the per-business channel secrets flow.
5. Test connectivity using the channel health/verify actions in the UI.

### Notes
- The webhook shape differs from Meta Cloud API; `app/api/webhooks/whapi/route.ts` processes Whapi events.
- Ensure your instance is active and the webhook is confirmed by Whapi.
- Local testing: ngrok HTTPS tunnel to your local dev server.

---

## Telegram

Telegram Bot API is straightforward and typically needs no business verification delays.

### Prerequisites
- Bot created via [@BotFather](https://t.me/BotFather) on Telegram.

### Steps
1. Open @BotFather → `/newbot` → name + username → get **Bot Token**.
2. (Optional but recommended) Set a **secret token** for webhook verification: `/setsecret` or note the token to verify incoming updates. Store per-business in Vault.
3. Register webhook URL: call Telegram's `setWebhook` with `url=https://<your-domain>/api/webhooks/telegram` and `secret_token` if used. This can be done via API or through the app's channel verify/register flow (see channel routes). The webhook receives updates at `/api/webhooks/telegram`.
4. In the app, connect Telegram channel and store the Bot Token (and secret token) in Vault.
5. Test by sending a message to the bot — it should appear in the business inbox.

### Notes
- Telegram updates include chat/user info; the app maps them to conversations/messages per business.
- No message templates required for most use cases.
- Local testing: ngrok HTTPS to localhost, setWebhook to the ngrok URL.

---

## Local testing with ngrok

1. Install [ngrok](https://ngrok.com/) and sign in.
2. Run your dev server: `npm run dev` (http://localhost:3000).
3. Expose HTTPS tunnel: `ngrok http 3000` → copy the `https://<subdomain>.ngrok.io` URL.
4. Use that HTTPS URL as the webhook base (`https://<subdomain>.ngrok.io/api/webhooks/<channel>`) for provider configuration.
5. After testing, revert webhook URLs to production domain (`NEXT_PUBLIC_APP_URL`).

Tip: ngrok free URLs change on restart unless you have a static domain.

---

## Troubleshooting

- **Webhook not receiving events**: check HTTPS, correct path, and that the provider can reach your domain (firewall/Vercel). Also confirm cron/reconciliation not interfering.
- **Signature/secret verification fails**: ensure the raw body is preserved and the Meta App Secret is stored in its dedicated field. The GET verify token is not used to validate POST signatures.
- **Messages not appearing in inbox**: check channel is connected/verified, business membership, and conversation mapping.
- **AI replies are generated but not delivered**: inspect `channel_outbound_messages` insert errors and apply migration `044_channel_outbound_status_constraint.sql` if the status check rejects `queued`.
- **RLS/Vault access errors**: secrets are retrieved via business-scoped RPCs; ensure the requesting user is a member of that business with appropriate role.
- **AI diagnostics**: visit `/api/ai/diagnostics` (or the diagnostics panel) if AI features behave unexpectedly.
