import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import {
  PaymentCredentialError,
  clearPaystackSecret,
  getPaystackSecretKey,
  isPaystackConfigured,
  paystackSecretName,
  writePaystackSecret,
} from './credentials'

interface AdminStub {
  admin: SupabaseClient
  rpc: ReturnType<typeof vi.fn>
  updates: Array<{ table: string; patch: Record<string, unknown> }>
  upserts: Array<{ table: string; payload: Record<string, unknown> }>
  businessRow: { paystack_secret_key_secret_id: string | null }
}

function makeAdmin(options: {
  rpcResult?: { data: unknown; error: { message: string } | null }
  updateResult?: { data: null; error: { message: string } | null }
} = {}): AdminStub {
  const rpc = vi.fn(async () => options.rpcResult ?? { data: 'secret-uuid', error: null })
  const updates: AdminStub['updates'] = []
  const upserts: AdminStub['upserts'] = []
  const businessRow = { paystack_secret_key_secret_id: 'secret-uuid' as string | null }

  const admin = {
    rpc,
    from(table: string) {
      return {
        update(patch: Record<string, unknown>) {
          return {
            eq() {
              updates.push({ table, patch })
              if (table === 'businesses') Object.assign(businessRow, patch)
              return Promise.resolve(options.updateResult ?? { data: null, error: null })
            },
          }
        },
        select() {
          return {
            eq() {
              return { maybeSingle: () => Promise.resolve({ data: businessRow, error: null }) }
            },
          }
        },
        upsert(payload: Record<string, unknown>) {
          upserts.push({ table, payload })
          return Promise.resolve({ data: null, error: null })
        },
      }
    },
  }

  return { admin: admin as unknown as SupabaseClient, rpc, updates, upserts, businessRow }
}

describe('paystackSecretName', () => {
  it('namespaces the secret by business', () => {
    expect(paystackSecretName('b-1')).toBe('business_paystack:b-1')
  })
})

describe('writePaystackSecret', () => {
  it('stores the key in Vault, binds the id, and marks the connection connected', async () => {
    const stub = makeAdmin()
    const id = await writePaystackSecret(stub.admin, 'b-1', 'sk_test_x')

    expect(id).toBe('secret-uuid')
    expect(stub.rpc).toHaveBeenCalledWith('create_secret', { secret: 'sk_test_x', name: 'business_paystack:b-1' })
    expect(stub.updates.find((u) => u.table === 'businesses')?.patch).toEqual({ paystack_secret_key_secret_id: 'secret-uuid' })
    expect(stub.upserts.find((u) => u.table === 'integration_connections')?.payload).toMatchObject({
      business_id: 'b-1',
      provider: 'paystack',
      status: 'connected',
    })
  })

  it('throws when Vault rejects the write', async () => {
    const stub = makeAdmin({ rpcResult: { data: null, error: { message: 'nope' } } })
    await expect(writePaystackSecret(stub.admin, 'b-1', 'sk_test_x')).rejects.toBeInstanceOf(PaymentCredentialError)
    expect(stub.updates).toHaveLength(0)
  })

  it('throws when binding the secret id fails', async () => {
    const stub = makeAdmin({ updateResult: { data: null, error: { message: 'bind failed' } } })
    await expect(writePaystackSecret(stub.admin, 'b-1', 'sk_test_x')).rejects.toBeInstanceOf(PaymentCredentialError)
  })
})

describe('clearPaystackSecret', () => {
  it('nulls the bound secret and marks the connection disconnected', async () => {
    const stub = makeAdmin()
    await clearPaystackSecret(stub.admin, 'b-1')

    expect(stub.updates.find((u) => u.table === 'businesses')?.patch).toEqual({ paystack_secret_key_secret_id: null })
    expect(stub.upserts.find((u) => u.table === 'integration_connections')?.payload).toMatchObject({ status: 'disconnected' })
  })
})

describe('getPaystackSecretKey', () => {
  it('reads the decrypted key via the service-role RPC', async () => {
    const stub = makeAdmin({ rpcResult: { data: 'sk_live_abc', error: null } })
    await expect(getPaystackSecretKey(stub.admin, 'b-1')).resolves.toBe('sk_live_abc')
    expect(stub.rpc).toHaveBeenCalledWith('get_business_secret', { p_business_id: 'b-1', p_provider: 'paystack' })
  })

  it('returns null when no key is configured', async () => {
    const stub = makeAdmin({ rpcResult: { data: null, error: null } })
    await expect(getPaystackSecretKey(stub.admin, 'b-1')).resolves.toBeNull()
  })

  it('throws on RPC error rather than leaking a partial value', async () => {
    const stub = makeAdmin({ rpcResult: { data: null, error: { message: 'denied' } } })
    await expect(getPaystackSecretKey(stub.admin, 'b-1')).rejects.toBeInstanceOf(PaymentCredentialError)
  })
})

describe('isPaystackConfigured', () => {
  it('is true when a secret id is bound', async () => {
    const stub = makeAdmin()
    await expect(isPaystackConfigured(stub.admin, 'b-1')).resolves.toBe(true)
  })

  it('is false when nothing is bound', async () => {
    const stub = makeAdmin()
    stub.businessRow.paystack_secret_key_secret_id = null
    await expect(isPaystackConfigured(stub.admin, 'b-1')).resolves.toBe(false)
  })
})
