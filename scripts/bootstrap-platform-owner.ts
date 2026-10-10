/**
 * Bootstrap the first QOTAN platform owner.
 *
 * Usage:
 *   node --env-file-if-exists=.env.local scripts/bootstrap-platform-owner.ts <email>
 *
 * Requires `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`) and
 * `SUPABASE_SERVICE_ROLE_KEY` in the environment — the service role is required
 * because `platform_admins` is locked down by RLS. The target person must have
 * signed up already so a `profiles` row exists.
 *
 * This script is NOT run automatically. It grants `qotan_owner` to exactly one
 * email and writes a platform audit log, then exits. Safe to re-run: an
 * existing platform role is left untouched.
 */

import { createClient } from '@supabase/supabase-js'

import {
  bootstrapPlatformOwner,
  BootstrapError,
  type BootstrapAdminClient,
} from '../lib/platform/bootstrap.ts'

const PLACEHOLDER_MARKERS = [
  'your-project.supabase.co',
  'your-anon-key',
  'your-service-role-key',
  'replace-with',
  'changeme',
  'placeholder',
  'xxx',
]

function isPlaceholder(value: string | undefined): boolean {
  if (!value) return true
  const normalized = value.trim().toLowerCase()
  if (normalized.length === 0) return true
  return PLACEHOLDER_MARKERS.some((marker) => normalized.includes(marker))
}

function fail(message: string): never {
  console.error(`\u2717 ${message}`)
  process.exit(1)
}

async function main(): Promise<void> {
  const email = process.argv[2]
  if (!email) {
    fail('Usage: node --env-file-if-exists=.env.local scripts/bootstrap-platform-owner.ts <email>')
  }

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (isPlaceholder(url)) {
    fail('SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) is missing or still a placeholder.')
  }
  if (isPlaceholder(serviceRoleKey)) {
    fail('SUPABASE_SERVICE_ROLE_KEY is missing or still a placeholder.')
  }

  const admin = createClient(url as string, serviceRoleKey as string, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  try {
    const result = await bootstrapPlatformOwner(
      admin as unknown as BootstrapAdminClient,
      email,
    )

    if (result.status === 'already_exists') {
      console.log(`= ${result.email} is already a platform ${result.role}. Nothing to do.`)
    } else {
      console.log(`\u2713 ${result.email} is now a QOTAN platform ${result.role} (${result.userId}).`)
    }
    if (result.auditWarning) {
      console.warn(`! ${result.auditWarning}`)
    }
  } catch (error) {
    if (error instanceof BootstrapError) {
      fail(error.message)
    }
    fail(error instanceof Error ? error.message : String(error))
  }
}

void main()
