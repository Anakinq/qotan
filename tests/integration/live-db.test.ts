/**
 * Live-database integration tests for the Phase 2 business core.
 *
 * These tests run against a real Supabase project that has
 * supabase/migrations/004_business_core.sql applied. They are skipped unless
 * the environment variables below are provided, so the default `npm test` run
 * stays green without database credentials.
 *
 *   SUPABASE_TEST_URL            e.g. https://xyz.supabase.co
 *   SUPABASE_TEST_ANON_KEY       the project's anon / public key
 *   SUPABASE_TEST_SERVICE_ROLE   the project's service_role key (secret)
 *
 * The suite provisions its own businesses, members and auth users through the
 * service role, then exercises tenant isolation, RLS and the stock/order RPCs
 * using real signed-in sessions.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { describe, expect, it, beforeAll, afterAll } from 'vitest'

const TEST_URL = process.env.SUPABASE_TEST_URL
const TEST_ANON_KEY = process.env.SUPABASE_TEST_ANON_KEY
const TEST_SERVICE_ROLE = process.env.SUPABASE_TEST_SERVICE_ROLE

const run = Boolean(TEST_URL && TEST_ANON_KEY && TEST_SERVICE_ROLE)

const suffix = () => `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`

let admin: SupabaseClient
let userAClient: SupabaseClient
let userBClient: SupabaseClient

let businessA: { id: string }
let businessB: { id: string }
let userAId: string
let userBId: string

function setupClient(key: string) {
  return createClient(TEST_URL!, key, { auth: { persistSession: false } })
}

describe.skipIf(!run)('live database — business core (Phase 2)', () => {
  beforeAll(async () => {
    admin = setupClient(TEST_SERVICE_ROLE!)
    const stamp = suffix()

    const { data: userA, error: userAError } = await admin.auth.admin.createUser({
      email: `qotan-a-${stamp}@test.qotan.app`,
      password: 'supersecret1',
      email_confirm: true,
    })
    if (userAError || !userA.user) throw new Error(`Failed to create user A: ${userAError?.message}`)

    const { data: userB, error: userBError } = await admin.auth.admin.createUser({
      email: `qotan-b-${stamp}@test.qotan.app`,
      password: 'supersecret1',
      email_confirm: true,
    })
    if (userBError || !userB.user) throw new Error(`Failed to create user B: ${userBError?.message}`)

    userAId = userA.user.id
    userBId = userB.user.id

    const profileInsert = async (id: string, email: string) => {
      const { error } = await admin.from('profiles').insert({ id, email, full_name: 'Integration User', status: 'active' })
      if (error) throw new Error(`Failed to create profile for ${email}: ${error.message}`)
    }
    await profileInsert(userAId, userA.user.email!)
    await profileInsert(userBId, userB.user.email!)

    const { data: bizA } = await admin
      .from('businesses')
      .insert({ name: `Test A ${stamp}`, slug: `qotan-a-${stamp}`, description: 'integration', owner_id: userAId, status: 'active' })
      .select('id')
      .single()
    const { data: bizB } = await admin
      .from('businesses')
      .insert({ name: `Test B ${stamp}`, slug: `qotan-b-${stamp}`, description: 'integration', owner_id: userBId, status: 'active' })
      .select('id')
      .single()

    if (!bizA || !bizB) throw new Error('Failed to provision test businesses')

    businessA = bizA as { id: string }
    businessB = bizB as { id: string }

    await admin.from('business_members').insert({ business_id: businessA.id, user_id: userAId, role: 'owner' })
    await admin.from('business_members').insert({ business_id: businessB.id, user_id: userBId, role: 'owner' })

    const sessionSource = setupClient(TEST_ANON_KEY!)
    const { data: sessionA } = await sessionSource.auth.signInWithPassword({ email: userA.user.email!, password: 'supersecret1' })
    const { data: sessionB } = await sessionSource.auth.signInWithPassword({ email: userB.user.email!, password: 'supersecret1' })

    if (!sessionA?.session || !sessionB?.session) throw new Error('Failed to sign in test users')

    userAClient = setupClient(TEST_ANON_KEY!)
    userBClient = setupClient(TEST_ANON_KEY!)
    userAClient.auth.setSession(sessionA.session)
    userBClient.auth.setSession(sessionB.session)
  })

  afterAll(async () => {
    if (!admin) return
    if (businessA) await admin.from('businesses').delete().eq('id', businessA.id)
    if (businessB) await admin.from('businesses').delete().eq('id', businessB.id)
    if (userAId) await admin.auth.admin.deleteUser(userAId)
    if (userBId) await admin.auth.admin.deleteUser(userBId)
  })

  async function fixtureProduct(client: SupabaseClient, businessId: string, price: number) {
    const { data, error } = await client.from('products').insert({
      business_id: businessId,
      name: `Product ${suffix()}`,
      sku: null,
      price,
      currency: 'NGN',
      status: 'active',
      availability: 'available',
    }).select('id, name, price').single()
    if (error) throw error
    return data as { id: string; name: string; price: number }
  }

  async function fixtureCustomer(client: SupabaseClient, businessId: string) {
    const { data, error } = await client
      .from('customers')
      .insert({ business_id: businessId, name: `Customer ${suffix()}`, status: 'active' })
      .select('id')
      .single()
    if (error) throw error
    return data as { id: string }
  }

  it('isolates business data between tenants (RLS)', async () => {
    await fixtureProduct(admin, businessA.id, 1000)

    const { data: ownProducts } = await userAClient.from('products').select('id').eq('business_id', businessA.id)
    const { data: otherProducts } = await userAClient.from('products').select('id').eq('business_id', businessB.id)

    expect(ownProducts?.length).toBeGreaterThan(0)
    expect(otherProducts ?? []).toHaveLength(0)
  })

  it('blocks members from writing to another business', async () => {
    const { error } = await userAClient.from('categories').insert({ business_id: businessB.id, name: 'Intruder', status: 'active' })
    expect(error).not.toBeNull()
  })

  it('computes order totals server-side', async () => {
    const product = await fixtureProduct(admin, businessA.id, 4500)
    const customer = await fixtureCustomer(admin, businessA.id)

    const { data, error } = await userAClient.rpc('create_order', {
      p_business_id: businessA.id,
      p_customer_id: customer.id,
      p_items: [{ product_id: product.id, quantity: 2 }],
      p_discount: 500,
      p_notes: null,
      p_currency: 'NGN',
    })

    expect(error).toBeNull()
    expect(data.ok).toBe(true)
    expect(data.subtotal).toBe(9000)
    expect(data.discount).toBe(500)
    expect(data.total).toBe(8500)
  })

  it('rejects orders for a business the user does not belong to', async () => {
    const product = await fixtureProduct(admin, businessB.id, 1000)
    const customer = await fixtureCustomer(admin, businessB.id)

    const { data } = await userAClient.rpc('create_order', {
      p_business_id: businessB.id,
      p_customer_id: customer.id,
      p_items: [{ product_id: product.id, quantity: 1 }],
      p_discount: 0,
      p_notes: null,
      p_currency: 'NGN',
    })

    expect(data.ok).toBe(false)
    expect(data.error).toBe('forbidden')
  })

  it('rejects confirmation when stock is insufficient', async () => {
    const product = await fixtureProduct(admin, businessA.id, 2000)
    const customer = await fixtureCustomer(admin, businessA.id)

    await userAClient.rpc('adjust_inventory', {
      p_business_id: businessA.id,
      p_product_id: product.id,
      p_delta: 3,
      p_type: 'RESTOCK',
      p_reason: 'integration fixture',
    })

    const { data: orderA } = await userAClient.rpc('create_order', {
      p_business_id: businessA.id,
      p_customer_id: customer.id,
      p_items: [{ product_id: product.id, quantity: 3 }],
      p_discount: 0,
      p_notes: null,
      p_currency: 'NGN',
    })
    expect(orderA.ok).toBe(true)

    const { data: confirmed } = await userAClient.rpc('set_order_status', {
      p_business_id: businessA.id,
      p_order_id: orderA.order_id,
      p_new_status: 'confirmed',
      p_notes: null,
    })
    expect(confirmed.ok).toBe(true)

    const { data: orderB } = await userAClient.rpc('create_order', {
      p_business_id: businessA.id,
      p_customer_id: customer.id,
      p_items: [{ product_id: product.id, quantity: 1 }],
      p_discount: 0,
      p_notes: null,
      p_currency: 'NGN',
    })
    expect(orderB.ok).toBe(true)

    const { data: failed } = await userAClient.rpc('set_order_status', {
      p_business_id: businessA.id,
      p_order_id: orderB.order_id,
      p_new_status: 'confirmed',
      p_notes: null,
    })
    expect(failed.ok).toBe(false)
    expect(failed.error).toBe('insufficient_stock')
  })

  it('snapshots the product price into the order item', async () => {
    const product = await fixtureProduct(admin, businessA.id, 1200)
    const customer = await fixtureCustomer(admin, businessA.id)

    const { data: order } = await userAClient.rpc('create_order', {
      p_business_id: businessA.id,
      p_customer_id: customer.id,
      p_items: [{ product_id: product.id, quantity: 1 }],
      p_discount: 0,
      p_notes: null,
      p_currency: 'NGN',
    })
    expect(order.ok).toBe(true)

    await admin.from('products').update({ price: 99999 }).eq('id', product.id)

    const { data: items } = await admin
      .from('order_items')
      .select('product_name, unit_price')
      .eq('order_id', order.order_id)

    expect(items).toHaveLength(1)
    expect(items?.[0].unit_price).toBe(1200)
    expect(items?.[0].product_name).toBe(product.name)
  })

  it('cannot move an order through an illegal status transition', async () => {
    const product = await fixtureProduct(admin, businessA.id, 500)
    const customer = await fixtureCustomer(admin, businessA.id)

    const { data: order } = await userAClient.rpc('create_order', {
      p_business_id: businessA.id,
      p_customer_id: customer.id,
      p_items: [{ product_id: product.id, quantity: 1 }],
      p_discount: 0,
      p_notes: null,
      p_currency: 'NGN',
    })

    const { data: result } = await userAClient.rpc('set_order_status', {
      p_business_id: businessA.id,
      p_order_id: order.order_id,
      p_new_status: 'completed',
      p_notes: null,
    })

    expect(result.ok).toBe(false)
    expect(result.error).toBe('invalid_transition')
  })

  it('cancelling a confirmed order restores the stock it consumed', async () => {
    const product = await fixtureProduct(admin, businessA.id, 1500)
    const customer = await fixtureCustomer(admin, businessA.id)

    await userAClient.rpc('adjust_inventory', {
      p_business_id: businessA.id,
      p_product_id: product.id,
      p_delta: 10,
      p_type: 'RESTOCK',
      p_reason: 'integration fixture',
    })

    const { data: order } = await userAClient.rpc('create_order', {
      p_business_id: businessA.id,
      p_customer_id: customer.id,
      p_items: [{ product_id: product.id, quantity: 4 }],
      p_discount: 0,
      p_notes: null,
      p_currency: 'NGN',
    })
    expect(order.ok).toBe(true)

    const { data: confirmed } = await userAClient.rpc('set_order_status', {
      p_business_id: businessA.id,
      p_order_id: order.order_id,
      p_new_status: 'confirmed',
      p_notes: null,
    })
    expect(confirmed.ok).toBe(true)

    const { data: afterConfirm } = await admin
      .from('inventory')
      .select('quantity')
      .eq('product_id', product.id)
      .single()
    expect(afterConfirm?.quantity).toBe(6)

    const { data: cancelled } = await userAClient.rpc('set_order_status', {
      p_business_id: businessA.id,
      p_order_id: order.order_id,
      p_new_status: 'cancelled',
      p_notes: null,
    })
    expect(cancelled.ok).toBe(true)

    const { data: afterCancel } = await admin
      .from('inventory')
      .select('quantity')
      .eq('product_id', product.id)
      .single()
    expect(afterCancel?.quantity).toBe(10)

    const { data: movements } = await admin
      .from('inventory_movements')
      .select('type, change, reason')
      .eq('product_id', product.id)
      .order('created_at', { ascending: true })
    expect(movements?.map((m) => m.type)).toEqual(['RESTOCK', 'SALE', 'CORRECTION'])
    expect(movements?.map((m) => m.reason)).toEqual(['integration fixture', 'order_confirmed', 'order_cancelled_restock'])
  })

  it('records payment ledger entries through set_payment_status and rejects illegal moves', async () => {
    const product = await fixtureProduct(admin, businessA.id, 2500)
    const customer = await fixtureCustomer(admin, businessA.id)

    const { data: order } = await userAClient.rpc('create_order', {
      p_business_id: businessA.id,
      p_customer_id: customer.id,
      p_items: [{ product_id: product.id, quantity: 1 }],
      p_discount: 0,
      p_notes: null,
      p_currency: 'NGN',
    })
    expect(order.ok).toBe(true)

    const { data: illegal } = await userAClient.rpc('set_payment_status', {
      p_business_id: businessA.id,
      p_order_id: order.order_id,
      p_new_status: 'refunded',
    })
    expect(illegal.ok).toBe(false)
    expect(illegal.error).toBe('invalid_payment_transition')

    const { data: paid } = await userAClient.rpc('set_payment_status', {
      p_business_id: businessA.id,
      p_order_id: order.order_id,
      p_new_status: 'paid',
    })
    expect(paid.ok).toBe(true)

    const { data: paidEntries } = await admin
      .from('payments')
      .select('status, amount, provider')
      .eq('order_id', order.order_id)
    expect(paidEntries).toHaveLength(1)
    expect(paidEntries?.[0].status).toBe('successful')
    expect(paidEntries?.[0].amount).toBe(2500)

    const { data: refunded } = await userAClient.rpc('set_payment_status', {
      p_business_id: businessA.id,
      p_order_id: order.order_id,
      p_new_status: 'refunded',
    })
    expect(refunded.ok).toBe(true)

    const { data: refundEntries } = await admin
      .from('payments')
      .select('status')
      .eq('order_id', order.order_id)
    expect(refundEntries?.map((p) => p.status)).toEqual(['successful', 'refunded'])
  })

  it('updates notes via set_order_notes without touching status', async () => {
    const product = await fixtureProduct(admin, businessA.id, 800)
    const customer = await fixtureCustomer(admin, businessA.id)

    const { data: order } = await userAClient.rpc('create_order', {
      p_business_id: businessA.id,
      p_customer_id: customer.id,
      p_items: [{ product_id: product.id, quantity: 1 }],
      p_discount: 0,
      p_notes: 'original',
      p_currency: 'NGN',
    })
    expect(order.ok).toBe(true)

    const { data: notes } = await userAClient.rpc('set_order_notes', {
      p_business_id: businessA.id,
      p_order_id: order.order_id,
      p_notes: 'updated notes',
    })
    expect(notes.ok).toBe(true)

    const { data: row } = await admin
      .from('orders')
      .select('notes, status')
      .eq('id', order.order_id)
      .single()
    expect(row?.notes).toBe('updated notes')
    expect(row?.status).toBe('pending')
  })

  it('updates the low-stock threshold via set_inventory_threshold', async () => {
    const product = await fixtureProduct(admin, businessA.id, 3000)

    await userAClient.rpc('adjust_inventory', {
      p_business_id: businessA.id,
      p_product_id: product.id,
      p_delta: 4,
      p_type: 'RESTOCK',
      p_reason: 'integration fixture',
    })

    const { data: result } = await userAClient.rpc('set_inventory_threshold', {
      p_business_id: businessA.id,
      p_product_id: product.id,
      p_threshold: 6,
    })
    expect(result.ok).toBe(true)
    expect(result.status).toBe('low_stock')

    const { data: row } = await admin
      .from('inventory')
      .select('quantity, low_stock_threshold')
      .eq('product_id', product.id)
      .single()
    expect(row?.quantity).toBe(4)
    expect(row?.low_stock_threshold).toBe(6)

    const { data: badThreshold } = await userAClient.rpc('set_inventory_threshold', {
      p_business_id: businessA.id,
      p_product_id: product.id,
      p_threshold: -1,
    })
    expect(badThreshold.ok).toBe(false)
    expect(badThreshold.error).toBe('invalid_threshold')
  })
})
