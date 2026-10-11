# Admin Guide (Platform Owner)

The platform owner area is at `/owner/*`. Access is restricted to `platform_admins` with role `qotan_owner` (or other roles as defined). Platform actions are audited to `platform_audit_logs`.

## Access & bootstrap

- Bootstrap first owner: `npm run bootstrap:owner -- <email>` (requires service role; idempotent). Target email must exist as a `profiles` user.
- Only platform admins can access `/owner/*`. Business owners/admins/staff do not have platform access.

## Owner pages

| Path | What it does |
|---|---|
| `/owner/dashboard` | Platform metrics by period (today/7d/30d/90d/all): businesses, active businesses, conversations, messages, revenue (sum of paid orders), AI requests, users. Recent businesses and recent conversations. |
| `/owner/businesses` | List all businesses with status, owner, member count, created date. |
| `/owner/businesses/[businessId]` | Business detail view. From here you can suspend/reactivate a business (owner-only guard in code path) and inspect basic info. Actions surface errors (no silent failures). |
| `/owner/users` | Platform users overview (profiles + platform admin roles). |
| `/owner/audit` | Platform audit log (who did what, when, entity). |
| `/owner/system` | System/health related info and diagnostics access points. |
| `/owner/usage` | Platform/AI usage metrics (real usage tracked in `ai_request_logs` as it grows; shows usage/cost where available). |
| `/owner/subscriptions` | Subscriptions overview (Phase 3 scope; UI present; billing logic expands in Phase 3). |
| `/owner/teach` | Teach Qotan / knowledge management entry point (uses `ai_knowledge_items`, teach flows). |
| `/owner/knowledge` | Knowledge base management. |
| `/owner/conversations` | Platform-level conversation view (across businesses where applicable). |
| `/owner/automations` | Automations overview/management. |
| `/owner/settings` | Platform settings. |

## Key behaviors

- **Suspend business**: via `/owner/businesses/[businessId]` → actions call the consolidated service (`lib/platform/businesses.ts::toggleBusinessSuspension`) which flips status, writes platform audit log, and surfaces errors. Cannot silently no-op; non-owners are rejected.
- **Platform audit**: all platform owner actions (bootstrap, suspension/reactivation, etc.) write to `platform_audit_logs` with actor, action, target type/id, metadata.
- **Tenant isolation**: platform owner views aggregate across tenants; business-scoped data access still respects membership/RLS in business UIs.
- **Security**: platform admin checks are enforced server-side on all `/owner/*` pages/routes. Service role is only used for platform bootstrap/audit and specific platform queries; never exposed to browser.

## Troubleshooting

- **Cannot access `/owner/*`**: confirm your email was bootstrapped as `qotan_owner` and you are logged in with that account. Check `platform_admins` table.
- **Suspend action fails**: the UI shows the error returned by the API (e.g. not found, not owner). Check logs/audit.
- **Missing metrics**: ensure migrations applied and relevant tables populated (`businesses`, `ai_conversations`, `ai_messages`, `orders`, `ai_request_logs`).
- **AI config issues**: check `/api/ai/diagnostics` for safety warnings/errors (key/provider/model mismatches, high timeout).