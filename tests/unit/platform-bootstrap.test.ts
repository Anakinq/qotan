import { describe, expect, it, vi } from 'vitest'

import {
  bootstrapPlatformOwner,
  BootstrapError,
  type BootstrapAdminClient,
} from '@/lib/platform/bootstrap'

interface FakeOptions {
  profiles?: Array<Record<string, string>>
  admins?: Array<Record<string, string>>
  profileError?: string
  adminError?: string
  insertErrors?: Record<string, string>
}

function fakeAdmin(options: FakeOptions = {}) {
  const inserts: Array<{ table: string; values: Record<string, unknown> }> = []

  const client = {
    from(table: string) {
      return {
        select() {
          return {
            eq(column: string, value: string) {
              return {
                async maybeSingle() {
                  if (table === 'profiles') {
                    if (options.profileError) {
                      return { data: null, error: { message: options.profileError } }
                    }
                    const row = (options.profiles ?? []).find((p) => p[column] === value) ?? null
                    return { data: row, error: null }
                  }
                  if (table === 'platform_admins') {
                    if (options.adminError) {
                      return { data: null, error: { message: options.adminError } }
                    }
                    const row = (options.admins ?? []).find((a) => a[column] === value) ?? null
                    return { data: row, error: null }
                  }
                  return { data: null, error: null }
                },
              }
            },
          }
        },
        async insert(values: Record<string, unknown>) {
          inserts.push({ table, values })
          const message = options.insertErrors?.[table]
          return { error: message ? { message } : null }
        },
      }
    },
  }

  return { client: client as unknown as BootstrapAdminClient, inserts }
}

describe('bootstrapPlatformOwner', () => {
  it('grants qotan_owner to an existing profile and writes an audit log', async () => {
    const { client, inserts } = fakeAdmin({
      profiles: [{ id: 'user-1', email: 'owner@example.com' }],
      admins: [],
    })

    const result = await bootstrapPlatformOwner(client, 'owner@example.com')

    expect(result).toEqual({
      status: 'created',
      userId: 'user-1',
      email: 'owner@example.com',
      role: 'qotan_owner',
    })

    const adminInsert = inserts.find((i) => i.table === 'platform_admins')
    expect(adminInsert?.values).toMatchObject({
      user_id: 'user-1',
      role: 'qotan_owner',
      granted_by: null,
    })

    const auditInsert = inserts.find((i) => i.table === 'platform_audit_logs')
    expect(auditInsert?.values).toMatchObject({
      actor_id: 'user-1',
      actor_email: 'owner@example.com',
      action: 'platform.owner.bootstrap',
      target_type: 'platform_admin',
      target_id: 'user-1',
    })
  })

  it('falls back to a lowercased email when the profile stores lowercase', async () => {
    const { client } = fakeAdmin({
      profiles: [{ id: 'user-2', email: 'owner@example.com' }],
      admins: [],
    })

    const result = await bootstrapPlatformOwner(client, 'Owner@Example.com')
    expect(result.status).toBe('created')
    expect(result.userId).toBe('user-2')
  })

  it('is idempotent: an existing platform role is left untouched', async () => {
    const { client, inserts } = fakeAdmin({
      profiles: [{ id: 'user-1', email: 'owner@example.com' }],
      admins: [{ user_id: 'user-1', role: 'qotan_admin' }],
    })

    const result = await bootstrapPlatformOwner(client, 'owner@example.com')
    expect(result.status).toBe('already_exists')
    expect(result.role).toBe('qotan_admin')
    expect(inserts).toHaveLength(0)
  })

  it('throws a helpful error when no profile exists yet', async () => {
    const { client } = fakeAdmin({ profiles: [], admins: [] })
    await expect(bootstrapPlatformOwner(client, 'nobody@example.com')).rejects.toThrow(
      /must sign up/i,
    )
  })

  it('rejects an invalid email before touching the database', async () => {
    const { client, inserts } = fakeAdmin()
    await expect(bootstrapPlatformOwner(client, 'not-an-email')).rejects.toBeInstanceOf(
      BootstrapError,
    )
    expect(inserts).toHaveLength(0)
  })

  it('surfaces profile lookup failures', async () => {
    const { client } = fakeAdmin({ profileError: 'boom' })
    await expect(bootstrapPlatformOwner(client, 'owner@example.com')).rejects.toThrow(
      /Failed to look up profile: boom/,
    )
  })

  it('surfaces a failed platform_admins insert', async () => {
    const { client } = fakeAdmin({
      profiles: [{ id: 'user-1', email: 'owner@example.com' }],
      admins: [],
      insertErrors: { platform_admins: 'denied' },
    })
    await expect(bootstrapPlatformOwner(client, 'owner@example.com')).rejects.toThrow(
      /Failed to grant qotan_owner: denied/,
    )
  })

  it('still succeeds but warns when the audit-log write fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { client } = fakeAdmin({
      profiles: [{ id: 'user-1', email: 'owner@example.com' }],
      admins: [],
      insertErrors: { platform_audit_logs: 'audit down' },
    })

    const result = await bootstrapPlatformOwner(client, 'owner@example.com')
    expect(result.status).toBe('created')
    expect(result.auditWarning).toMatch(/audit log failed: audit down/)
    warn.mockRestore()
  })
})
