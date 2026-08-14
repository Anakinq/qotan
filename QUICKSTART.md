# Qotan Quick Start Checklist

Follow these steps to get Qotan running with a live Supabase backend.

---

## ✅ Phase 1: Initial Setup (5 mins)

- [ ] Clone repository and install dependencies
  ```bash
  cd qotan
  npm install
  ```

- [ ] Verify project structure
  ```bash
  npm run typecheck   # Should pass with 0 errors
  npm run lint        # Should pass with 0 errors
  npm test           # Should pass 29/29 tests (5 files)
  ```

---

## ✅ Phase 2: Supabase Setup (15 mins)

**🚨 CRITICAL: Start here → [SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md)**

- [ ] **Create Supabase Project**
  - Go to supabase.com
  - Create new project (save password)
  - Wait for database to initialize (~2-3 min)

- [ ] **Get API Keys**
  - Go to Settings → API
  - Copy Project URL
  - Copy Anon Public Key
  - Copy Service Role Key

- [ ] **Create .env.local**
  ```bash
  NEXT_PUBLIC_SUPABASE_URL=https://xxx.supabase.co
  NEXT_PUBLIC_SUPABASE_ANON_KEY=xxx
  SUPABASE_SERVICE_ROLE_KEY=xxx
  NEXT_PUBLIC_APP_URL=http://localhost:3000
  ```

- [ ] **Apply Database Migrations**
  - Option A (Dashboard): Copy SQL from migrations into Supabase SQL Editor
  - Option B (CLI): `supabase db push`
  - Verify all 6 tables created: profiles, businesses, business_members, audit_logs, integration_connections, integration_audit_logs

- [ ] **Verify RLS Policies**
  - In Supabase dashboard, check each table has RLS enabled
  - All policies should show ✓

---

## ✅ Phase 3: Local Testing (10 mins)

- [ ] Start dev server
  ```bash
  npm run dev
  ```

- [ ] **Test Authentication Flow**
  
  **Sign Up:**
  ```bash
  curl -X POST http://localhost:3000/api/auth/signup \
    -H "Content-Type: application/json" \
    -d '{
      "email": "user1@test.com",
      "password": "Password123!",
      "fullName": "User One"
    }'
  ```
  Expected: 201 with user + business created ✅

  **Sign In:**
  ```bash
  curl -X POST http://localhost:3000/api/auth/login \
    -H "Content-Type: application/json" \
    -d '{
      "email": "user1@test.com",
      "password": "Password123!"
    }'
  ```
  Expected: 200 with HttpOnly cookie session (no accessToken returned) ✅

- [ ] **Test Tenant Isolation**
  
  - [ ] Create User2 with signup
  - [ ] Try accessing User2's business as User1 (should get 403)
  - [ ] Verify User1 cannot see User2's profile data (co-members may see each other within a shared business)

- [ ] **Test Member Management**
  
  - [ ] User1 invites User2 to their business
  - [ ] User2 should now have access to User1's business
  - [ ] Verify User1 (owner) can change User2's role
  - [ ] Verify User2 (staff) cannot invite others

---

## ✅ Phase 4: Production Readiness (5 mins)

- [ ] Final quality checks
  ```bash
  npm run typecheck
  npm run lint
  npm test
  npm run build
  ```
  All should pass ✅

- [ ] Verify environment variables
  ```bash
  cat .env.local | grep SUPABASE
  ```

- [ ] **Ready for deployment**
  - [ ] Supabase project created ✅
  - [ ] Migrations applied ✅
  - [ ] All tests passing ✅
  - [ ] No lint errors ✅
  - [ ] Build succeeds ✅

---

## 🚀 Next Steps

### Immediate (Phase 1.5 complete — verified)
1. ✅ Complete steps above
2. ✅ Implement login/signup UI pages
3. ✅ Connect dashboard to real business data
4. ✅ Add team management interface

### Next (Phase 3)
- [ ] Build products table & UI
- [ ] Build orders table & UI
- [ ] Build customers table & UI
- [ ] Implement email notifications

### Later (Phase 4+)
- [ ] Real-time updates (Supabase Realtime)
- [ ] Payment processing (Paystack)
- [ ] WhatsApp integration
- [ ] Analytics & reporting

---

## 🆘 Troubleshooting

### "Supabase server credentials are not configured"
- ✅ Check `.env.local` has all the required Supabase variables (see `.env.example`)
- ✅ Restart dev server: `npm run dev`

### "Email already registered"
- Go to Supabase → Auth → Users
- Delete the test user
- Try again

### "403 Forbidden when accessing business"
- ✅ Good! This means tenant isolation is working
- Only business members can access

### RLS policies not working
- Go to Supabase → Tables → [table] → RLS
- Verify policies are **enabled** (not just created)
- Re-run migrations if needed

### Build or test failures
- [ ] Delete `node_modules/` and `.next/`
- [ ] Run `npm install` again
- [ ] Run `npm run build`

---

## 📚 Documentation

Once above is complete, read these for deeper understanding:

1. **[ARCHITECTURE.md](docs/ARCHITECTURE.md)** — How Qotan works
2. **[SECURITY.md](docs/SECURITY.md)** — Security model & threat protection
3. **[PHASE3_UI_INTEGRATION.md](docs/PHASE3_UI_INTEGRATION.md)** — UI roadmap

---

## ✨ You're Ready!

Once all checkboxes above are complete, you have:
- ✅ Real Supabase backend
- ✅ Multi-tenant database
- ✅ Authentication working
- ✅ Tenant isolation verified
- ✅ Production build succeeding

**Next:** Read [PHASE3_UI_INTEGRATION.md](docs/PHASE3_UI_INTEGRATION.md) to start implementing UI components.

---

**Questions?** See full setup guide → [SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md)
