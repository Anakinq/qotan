# Tenant Isolation Security Audit

## Overview
This document outlines the multi-layered tenant isolation strategy implemented in Qotan to prevent cross-tenant data access and maintain security in a multi-tenant SaaS environment.

## Layer 1: Authentication & Authorization

### Session Management
- ✅ Supabase Auth handles user authentication
- ✅ Sessions stored server-side (cookies)
- ✅ Middleware validates session before routing requests
- ✅ Protected routes require valid authenticated session

### User Identity
- ✅ All operations tracked with `auth.uid()` from Supabase
- ✅ `getCurrentUser()` in `lib/auth/supabase-server.ts` verifies identity
- ✅ Client-side session cannot be forged (signed by Supabase)

## Layer 2: Route-Level Protection

### Protected Route Guards
File: `lib/auth/route-protection.ts`

- ✅ `requireAuth()` - Enforces authentication
- ✅ `requireBusinessAccess(businessId)` - Enforces auth + business membership
  - Checks user belongs to business via `getUserBusinessMembership()`
  - Returns 401 if not authenticated
  - Returns 403 if not a member of that business

### Route Implementation Pattern
```typescript
const auth = await requireBusinessAccess(businessId)
if (!isProtectedContext(auth)) return auth  // Error response

// From here, auth.userId and auth.businessId are guaranteed valid
// All queries should filter by auth.businessId
```

## Layer 3: Query-Level Isolation

### Business Member Queries
All business-scoped operations verify membership first:

```typescript
// ✅ Example: List business members
const { data: members } = await supabase
  .from('business_members')
  .select('...')
  .eq('business_id', businessId)  // CRITICAL: Filter by businessId
  .order('created_at')
```

### Enforced Patterns
- ✅ All `GET` operations that return business data include `.eq('business_id', businessId)`
- ✅ All `UPDATE` operations include `.eq('business_id', businessId)`
- ✅ All `DELETE` operations include `.eq('business_id', businessId)`
- ✅ Foreign key relationships maintained (`business_members` → `businesses`)

## Layer 4: Row-Level Security (RLS)

### Database Policies

#### Profiles Table
```sql
-- Only users can view their own profile
create policy "profiles are viewable by their owner"
  on public.profiles
  for select using (auth.uid() = id);

create policy "profiles can be updated by their owner"
  on public.profiles
  for update using (auth.uid() = id);
```

#### Businesses Table
```sql
-- Only members can view a business
create policy "businesses are viewable to members"
  on public.businesses
  for select using (
    exists (
      select 1 from public.business_members bm
      where bm.business_id = businesses.id and bm.user_id = auth.uid()
    )
  );

-- Only owners/admins can update
create policy "businesses can be updated by owners or admins"
  on public.businesses
  for update using (
    exists (
      select 1 from public.business_members bm
      where bm.business_id = businesses.id 
        and bm.user_id = auth.uid() 
        and bm.role in ('owner', 'admin')
    )
  );

-- Users cannot create businesses directly (signup endpoint uses admin client)
create policy "businesses cannot be created by users directly"
  on public.businesses
  for insert with check (false);
```

#### Business Members Table
```sql
-- Members can only view members of their own business
create policy "business_members are viewable to business members"
  on public.business_members
  for select using (
    exists (
      select 1 from public.business_members bm
      where bm.business_id = business_members.business_id 
        and bm.user_id = auth.uid()
    )
  );

-- Only owners/admins can modify members
create policy "business_members can be updated by owners or admins"
  on public.business_members
  for update using (
    exists (
      select 1 from public.business_members bm
      where bm.business_id = business_members.business_id 
        and bm.user_id = auth.uid() 
        and bm.role in ('owner', 'admin')
    )
  );

-- Only owners can delete members
create policy "business_members can be deleted by owners"
  on public.business_members
  for delete using (
    exists (
      select 1 from public.business_members bm
      where bm.business_id = business_members.business_id 
        and bm.user_id = auth.uid() 
        and bm.role = 'owner'
    )
  );
```

## Layer 5: Role-Based Access Control (RBAC)

### Roles & Permissions
| Operation | Owner | Admin | Staff |
|-----------|-------|-------|-------|
| View business data | ✅ | ✅ | ✅ |
| Update business settings | ✅ | ✅ | ❌ |
| Invite members | ✅ | ✅ | ❌ |
| Change member roles | ✅ | ❌ | ❌ |
| Remove members | ✅ | ❌ | ❌ |

### Implementation
Routes check role before allowing operations:

```typescript
// ✅ Example: Only owners can change roles
if (auth.role !== 'owner') {
  return NextResponse.json({ error: 'Only owners can change member roles' }, { status: 403 })
}
```

## Layer 6: Audit Logging

### Audit Logs Table
- ✅ Tracks all sensitive operations
- ✅ Records user, business, action, timestamp
- ✅ Includes old/new data for updates
- ✅ Isolated by business (viewable by owners/admins only)

### Logged Operations
- User signup (creates business, profile, membership)
- Business updates
- Member invitations
- Member role changes
- Member removals
- Business deletion

## Verification Checklist

### Pre-Deployment Testing

**Local Testing:**
- [ ] Run `npm run lint` - all rules pass
- [ ] Run `npm test` - all tests pass
- [ ] Run `npm run build` - production build succeeds
- [ ] Verify middleware routes correctly

**Code Review:**
- [ ] All business-scoped routes call `requireBusinessAccess()`
- [ ] All business queries filter by `business_id`
- [ ] No hardcoded business IDs (all from route params or auth context)
- [ ] No user ID spoofing (all from `auth.uid()` or `getCurrentUser()`)

### Live Supabase Testing

**Critical Tests to Run:**

1. **Cross-Tenant Access Prevention**
   ```
   User A logs in
   Try to access /api/businesses/[businessB-id]
   → Should return 403 Forbidden (not a member)
   ```

2. **Member Visibility**
   ```
   User A in Business A
   Try to list members of Business B
   → Should return 403 Forbidden
   ```

3. **Role Enforcement**
   ```
   User A (staff) in Business A
   Try to invite new member
   → Should return 403 Forbidden (not owner/admin)
   ```

4. **RLS Database Policy**
   ```
   With Supabase dashboard authenticated as User A
   Query: SELECT * FROM businesses WHERE id = businessB-id
   → Should return empty (RLS blocks)
   ```

5. **Profile Isolation**
   ```
   User A tries to view User B's profile
   → Should return 403 Forbidden (RLS blocks)
   ```

6. **Cascading Deletes**
   ```
   Delete a business
   → All business_members should cascade delete
   → No orphaned data remains
   ```

## Threat Model & Mitigations

### Threat: Direct API Calls with Spoofed businessId
- **Mitigation:** `requireBusinessAccess()` checks membership first
- **Defense:** Route protection happens before any DB query
- **RLS:** Database policy double-checks membership

### Threat: SQL Injection
- **Mitigation:** Using Supabase SDK (parameterized queries)
- **Defense:** No string concatenation in SQL
- **Prevention:** Input validation with Zod schemas

### Threat: Unauthorized Role Changes
- **Mitigation:** Role enforcement in route handler
- **Defense:** Check `auth.role === 'owner'` before allowing
- **RLS:** Database prevents non-owners from updating

### Threat: Session Hijacking
- **Mitigation:** Secure cookies (HttpOnly, Secure, SameSite)
- **Defense:** Supabase manages session security
- **Prevention:** Server-side session validation on every request

### Threat: Data Exfiltration via Pagination
- **Mitigation:** All pagination results filtered by business_id
- **Defense:** No way to iterate across all businesses
- **Prevention:** Page size limited (max 100 items)

## Ongoing Security Maintenance

### Monthly Reviews
- [ ] Review audit logs for anomalies
- [ ] Verify RLS policies still in effect
- [ ] Check for unused API endpoints
- [ ] Audit third-party integrations (Paystack, WhatsApp)

### Quarterly Assessments
- [ ] Penetration testing with limited user account
- [ ] Review Supabase security advisories
- [ ] Update dependencies for security patches
- [ ] Audit access logs for suspicious patterns

## Documentation References
- Migration files: `supabase/migrations/001_foundation_tables.sql`, `002_enhance_rls_and_audit.sql`
- Auth layer: `lib/auth/supabase-server.ts`, `lib/auth/tenant.ts`
- Route protection: `lib/auth/route-protection.ts`
- Tests: `lib/auth/tenant.test.ts`, `lib/auth/tenant-isolation.test.ts`
