# Supabase Setup & Live Integration Guide

This guide walks you through setting up a Supabase project for Qotan and verifying the multi-tenant architecture works in production.

## Phase 1: Supabase Project Creation

### Step 1: Create Supabase Account & Project

1. Go to [supabase.com](https://supabase.com)
2. Sign up or log in
3. Click "New Project"
4. Fill in:
   - **Project Name**: `qotan` (or your preference)
   - **Database Password**: Use a strong password (save this!)
   - **Region**: Choose closest to your users
5. Click "Create new project" and wait for setup (~2-3 minutes)

### Step 2: Get Supabase API Keys

Once your project is created:

1. Go to **Project Settings** → **API**
2. Copy these values:
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - **anon public** key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - **service_role** secret → `SUPABASE_SERVICE_ROLE_KEY`

### Step 3: Configure Environment Variables

Create or update `.env.local` in your project root:

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key-here
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key-here

# Application
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Integration credentials (WhatsApp tokens, Paystack keys) are entered per-business
# in the app and stored encrypted in Supabase Vault. They do NOT belong in .env.local.
```

**Important:** Never commit `.env.local` to git. It's already in `.gitignore`.

---

## Phase 2: Database Migration

### Step 1: Apply Migrations

You have two options:

#### Option A: Using Supabase Dashboard (Recommended for first-time)

1. Open your Supabase project dashboard
2. Go to **SQL Editor**
3. Click **New Query**
4. For a **new, empty project**, apply the individual migration files in numeric order from `supabase/migrations/`, through `038_rpc_additional.sql`. Do not also run the overlapping snapshots `021+024-033_combined.sql`, `021-033_complete.sql`, or `024-033_combined.sql`.

For an **existing project**, do not replay the numbered migrations or apply a combined snapshot just because a table is missing. First reconcile the live schema with the migration history; some deployments may have been created manually and have no migration ledger. Then validate prerequisites and apply only the specific missing migration(s). In particular, AI retrieval requires `035_topic_rules.sql` followed by `036_scope_guard.sql`.

#### Option B: Using Supabase CLI (Recommended for ongoing)

Use the CLI only when the linked project's migration history is aligned with the repository. Check the local and remote migration lists first. If the project has an existing schema but no recognized migration history, reconcile its baseline before running `db push`; do not treat an empty migration list as an empty database.

```bash
# Install Supabase CLI (if not already installed)
npm install -g @supabase/cli

# Link your project
supabase link --project-ref your-project-ref

# Compare local and remote migration history before pushing
supabase migration list

# Push migrations
supabase db push

# Verify
supabase db pull
```

For production scheduled jobs, add the six Supabase Vault entries listed in
`docs/LAUNCH_GUIDE.md` before applying migration
`039_supabase_cron.sql`. Deploy the Vercel configuration without Cron schedules
before applying that migration so the old Vercel jobs do not overlap with
Supabase Cron.

### Step 2: Verify Tables Created

In Supabase dashboard, go to **Tables** and verify:
- ✅ `profiles` table
- ✅ `businesses` table
- ✅ `business_members` table
- ✅ `audit_logs` table

The deterministic AI retrieval path also requires `ai_topic_rules` and
`ai_scope_guard`. Run this read-only check in the SQL Editor against the same
project configured for the application:

```sql
select
  expected.table_name,
  (actual.table_name is not null) as table_exists,
  coalesce(relation.relrowsecurity, false) as rls_enabled
from (values ('ai_topic_rules'), ('ai_scope_guard')) as expected(table_name)
left join information_schema.tables as actual
  on actual.table_schema = 'public'
  and actual.table_name = expected.table_name
left join pg_class as relation
  on relation.oid = to_regclass('public.' || expected.table_name)
order by expected.table_name;
```

Both rows should report `table_exists = true` and `rls_enabled = true`. If one
is missing, confirm the migration prerequisites and apply the corresponding
migration (`035` for topic rules, then `036` for scope guard). If both exist but
the API still reports that a table is absent from the schema cache, reload the
PostgREST cache with `notify pgrst, 'reload schema';` and retry.

Each table should have:
- Primary key (id)
- Timestamps (created_at, updated_at)
- Proper indexes

### Step 3: Verify RLS Policies

1. Click on `profiles` table → **RLS** tab
2. You should see policies:
   - `profiles are viewable by their owner`
   - `profiles can be updated by their owner`
3. Repeat for `businesses`, `business_members`, and `audit_logs`

All should show **✓ Enabled**

---

## Phase 3: Local Testing

### Step 1: Start Development Server

```bash
npm run dev
```

You should see:
```
▲ Next.js 16.3.0
  Local:        http://localhost:3000
```

### Step 2: Test Authentication Flow

#### Sign Up
```bash
curl -X POST http://localhost:3000/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user1@test.com",
    "password": "Password123!",
    "fullName": "User One"
  }'
```

Expected response:
```json
{
  "ok": true,
  "message": "Account created successfully",
  "data": {
    "user": {
      "id": "user-uuid",
      "email": "user1@test.com"
    },
    "business": {
      "id": "business-uuid",
      "name": "User One's Business"
    }
  }
}
```

**What happened:**
- ✅ User created in Supabase Auth
- ✅ Profile created in `profiles` table
- ✅ Business created in `businesses` table
- ✅ Membership created in `business_members` with role=owner

#### Sign In
```bash
curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user1@test.com",
    "password": "Password123!"
  }'
```

Expected response:
```json
{
  "ok": true,
  "message": "Login successful",
  "data": {
    "user": { "id": "...", "email": "..." }
  }
}
```

The session is set as HttpOnly cookies by the server; tokens are never returned to the browser.

### Step 3: Test Protected Routes

#### Create Second User
```bash
curl -X POST http://localhost:3000/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user2@test.com",
    "password": "Password123!",
    "fullName": "User Two"
  }'
```

#### List Businesses (Authenticated)
Sessions are HttpOnly cookies, so sign in first and reuse the saved cookies:

```bash
# Sign in and store the session cookies in cookies.txt
curl -c cookies.txt -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"user1@test.com","password":"Password123!"}'

# List businesses using the saved session
curl -b cookies.txt http://localhost:3000/api/businesses
```

Expected: User1 should see only their business, User2 should see theirs.

---

## Phase 4: Tenant Isolation Verification

### Critical Test 1: Cross-Tenant Access Prevention

**Scenario:** User1 tries to access User2's business

```bash
# Step 1: Sign up User1, get business ID (let's call it BUSINESS-A)
# Step 2: Sign up User2, get business ID (let's call it BUSINESS-B)
# Step 3: Sign in as User1 (saves cookies to user1.txt) and try accessing BUSINESS-B

curl -c user1.txt -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"user1@test.com","password":"Password123!"}'

curl -b user1.txt http://localhost:3000/api/businesses/BUSINESS-B-ID
```

**Expected:** `403 Forbidden`
**Wrong:** `200 OK` or `404 Not Found`

If you get 200, tenant isolation is broken! ⚠️

### Critical Test 2: RLS Database Policy

Test the RLS policy directly via Supabase dashboard:

1. Go to **SQL Editor**
2. Create new query:

```sql
-- Run this AS User1 (simulate with authenticated session)
SELECT * FROM businesses WHERE id = 'BUSINESS-B-ID';
```

**Expected:** Empty result set (0 rows)
**Wrong:** Returns Business B data

### Critical Test 3: Member Invitation & Role Enforcement

```bash
# User1 (owner) invites User2 as admin to Business A
# But User2 already exists as owner of Business B

curl -b user1.txt -X POST http://localhost:3000/api/businesses/BUSINESS-A-ID/members \
  -H "Content-Type: application/json" \
  -d '{
    "email": "user2@test.com",
    "role": "admin"
  }'
```

**Expected:**
```json
{
  "ok": true,
  "message": "Member added to business",
  "data": {
    "id": "...",
    "email": "user2@test.com",
    "role": "admin"
  }
}
```

Then verify User2 can now access Business A:

```bash
# Sign in as User2 (saves cookies to user2.txt) and fetch Business A
curl -c user2.txt -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"user2@test.com","password":"Password123!"}'

curl -b user2.txt http://localhost:3000/api/businesses/BUSINESS-A-ID
```

**Expected:** `200 OK` with Business A data

Users who are not members of a business still get `403`, and RLS prevents the same
cross-tenant access at the database level.

---

## Phase 5: Production Deployment

### Step 1: Prepare for Vercel

1. Create Vercel account at [vercel.com](https://vercel.com)
2. Connect your GitHub repository
3. Add environment variables to Vercel project:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `NEXT_PUBLIC_APP_URL` (your Vercel deployment URL)

### Step 2: Enable Supabase Auth for Production

In your Supabase project settings:

1. Go to **Authentication → Policies**
2. Set appropriate settings:
   - **Allow new user signups** → enabled
   - **Automatic email confirmation** → disabled (for testing) or enabled (production)
   - **Email confirmations** → check if required

### Step 3: Deploy to Vercel

```bash
git push origin main
```

Vercel automatically deploys. Check:
- Build succeeds: ✅
- All environment variables set: ✅
- Authentication works on production URL: ✅

### Step 4: Production Testing

```bash
curl -X POST https://your-vercel-app.vercel.app/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{
    "email": "prod-test@example.com",
    "password": "Password123!",
    "fullName": "Production Test"
  }'
```

---

## Troubleshooting

### Issue: "Supabase server credentials are not configured"

**Cause:** Missing environment variables

**Solution:**
1. Check `.env.local` has all three variables
2. Restart dev server: `npm run dev`
3. Verify in browser console: `window.__ENV__` (if exposed)

### Issue: Sign up fails with "Email already registered"

**Cause:** Email already exists in Supabase Auth

**Solution:**
1. Go to Supabase dashboard
2. **Authentication → Users**
3. Delete the test user
4. Try sign up again

### Issue: RLS policy blocks access (403 even when should be allowed)

**Cause:** RLS policies not applied correctly

**Solution:**
1. Go to Supabase dashboard
2. Check **Table → RLS** for the table
3. Verify policies exist and are enabled
4. Re-run migrations if needed

### Issue: CORS errors in browser

**Cause:** Supabase URL not matching `NEXT_PUBLIC_SUPABASE_URL`

**Solution:**
1. Verify both match exactly (no trailing slashes)
2. Check browser console → Network tab
3. Verify Supabase project is public (not behind VPN)

---

## Verification Checklist

Before considering production-ready:

### Authentication
- [ ] Sign up creates user + profile + business + membership
- [ ] Sign in sets an HttpOnly cookie session
- [ ] Logout clears session
- [ ] Invalid credentials return 401

### Tenant Isolation
- [ ] User A cannot access User B's business (403)
- [ ] Users cannot invite themselves as owner (role check in RLS)
- [ ] RLS policies block cross-tenant queries
- [ ] Last owner can never be removed or demoted (trigger guard)

### Role-Based Access
- [ ] Owners can invite members
- [ ] Admins can invite members
- [ ] Staff cannot invite members
- [ ] Only owners can change roles
- [ ] Only owners can remove members

### Audit Logging
- [ ] Signup creates audit log entry
- [ ] Member invitation creates audit log entry
- [ ] Member role change creates audit log entry
- [ ] Only admins/owners can see audit logs

### API Health
- [ ] `GET /api/health` returns 200
- [ ] All endpoints validate input with Zod
- [ ] All errors return consistent response format
- [ ] Proxy routes correctly to auth pages

### Database
- [ ] All tables exist and have correct indexes
- [ ] All RLS policies are enabled
- [ ] Cascading deletes work properly
- [ ] Foreign keys are enforced

---

## Next Steps After Verification

Once all tests pass:

1. **UI Integration** - Connect dashboard to real business data
2. **Email Notifications** - Send emails on signup/invitations
3. **Analytics** - Track business usage and team activity
4. **Advanced Features** - API keys, webhooks, reporting

See `docs/PHASE3_UI_INTEGRATION.md` for next phase.
