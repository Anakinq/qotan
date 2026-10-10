/**
 * First platform-owner bootstrap.
 *
 * Promotes an existing QOTAN profile (the person must have signed up already —
 * a `profiles` row must exist) to the `qotan_owner` platform role and records a
 * platform audit log. This is the ONLY way to mint the first owner, since the
 * platform console itself requires an owner to grant roles.
 *
 * The logic lives here (rather than in the CLI script) so it can be unit
 * tested against a minimal fake client without a live Supabase instance.
 */

export type PlatformRole = 'qotan_owner' | 'qotan_admin'

export interface PlatformAuditInsert {
  actor_id: string | null
  actor_email: string | null
  action: string
  target_type: string | null
  target_id: string | null
  metadata: Record<string, unknown>
}

/**
 * The narrow slice of the Supabase admin client this module needs. The real
 * `@supabase/supabase-js` client satisfies it structurally.
 */
export interface BootstrapAdminClient {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        maybeSingle: () => Promise<{
          data: Record<string, unknown> | null
          error: { message: string } | null
        }>
      }
    }
    insert: (values: Record<string, unknown> | PlatformAuditInsert) => Promise<{
      error: { message: string } | null
    }>
  }
}

export interface BootstrapPlatformOwnerResult {
  status: 'created' | 'already_exists'
  userId: string
  email: string
  role: PlatformRole
  /** Set when the role was granted but the audit-log write failed. */
  auditWarning?: string
}

export class BootstrapError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BootstrapError'
  }
}

function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

async function findProfileByEmail(
  admin: BootstrapAdminClient,
  email: string,
): Promise<{ id: string; email: string } | null> {
  const { data, error } = await admin
    .from('profiles')
    .select('id, email')
    .eq('email', email)
    .maybeSingle()

  if (error) {
    throw new BootstrapError(`Failed to look up profile: ${error.message}`)
  }
  if (!data) return null

  return { id: String(data.id), email: String(data.email ?? email) }
}

/**
 * Idempotently grants the `qotan_owner` role to the profile matching `rawEmail`.
 * Throws a {@link BootstrapError} with an operator-friendly message on any
 * failure.
 */
export async function bootstrapPlatformOwner(
  admin: BootstrapAdminClient,
  rawEmail: string,
): Promise<BootstrapPlatformOwnerResult> {
  const email = rawEmail.trim()
  if (!looksLikeEmail(email)) {
    throw new BootstrapError(`"${rawEmail}" is not a valid email address.`)
  }

  // Profiles may store the address with original casing; try the given casing
  // first, then a lowercased fallback.
  const profile =
    (await findProfileByEmail(admin, email)) ??
    (email === email.toLowerCase() ? null : await findProfileByEmail(admin, email.toLowerCase()))

  if (!profile) {
    throw new BootstrapError(
      `No profile found for "${email}". That person must sign up in QOTAN first, then re-run this script.`,
    )
  }

  const { data: existing, error: existingError } = await admin
    .from('platform_admins')
    .select('user_id, role')
    .eq('user_id', profile.id)
    .maybeSingle()

  if (existingError) {
    throw new BootstrapError(`Failed to check existing platform role: ${existingError.message}`)
  }

  if (existing) {
    return {
      status: 'already_exists',
      userId: profile.id,
      email: profile.email,
      role: String(existing.role) as PlatformRole,
    }
  }

  const { error: insertError } = await admin.from('platform_admins').insert({
    user_id: profile.id,
    role: 'qotan_owner',
    granted_by: null,
  })

  if (insertError) {
    throw new BootstrapError(`Failed to grant qotan_owner: ${insertError.message}`)
  }

  const { error: auditError } = await admin.from('platform_audit_logs').insert({
    actor_id: profile.id,
    actor_email: profile.email,
    action: 'platform.owner.bootstrap',
    target_type: 'platform_admin',
    target_id: profile.id,
    metadata: {
      role: 'qotan_owner',
      source: 'scripts/bootstrap-platform-owner.ts',
    },
  })

  const result: BootstrapPlatformOwnerResult = {
    status: 'created',
    userId: profile.id,
    email: profile.email,
    role: 'qotan_owner',
  }

  if (auditError) {
    // The role was granted; surface the audit failure but do not roll back.
    result.auditWarning = `Granted qotan_owner, but writing the audit log failed: ${auditError.message}`
  }

  return result
}
