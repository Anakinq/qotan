/**
 * Live-database integration tests for the Phase 4.2 Business Intelligence
 * & Retrieval Engine.
 *
 * These tests run against a real Supabase project that has migrations
 * 001–006 applied. They are skipped unless the environment variables below
 * are provided, so the default `npm test` run stays green without database
 * credentials.
 *
 *   SUPABASE_TEST_URL            e.g. https://xyz.supabase.co
 *   SUPABASE_TEST_ANON_KEY       the project's anon / public key
 *   SUPABASE_TEST_SERVICE_ROLE   the project's service_role key (secret)
 *
 * The suite provisions its own businesses, products, inventory, hours,
 * delivery, payment, FAQs, policies, knowledge documents, customers and orders,
 * then exercises `retrieveBusinessContext` against real RLS-enforced clients.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { describe, expect, it, beforeAll, afterAll } from 'vitest'

import { retrieveBusinessContext } from '@/lib/retrieval/orchestrator'
import { formatBusinessContext } from '@/lib/retrieval/format'
import type { BusinessContext } from '@/lib/retrieval/types'

const TEST_URL = process.env.SUPABASE_TEST_URL
const TEST_ANON_KEY = process.env.SUPABASE_TEST_ANON_KEY
const TEST_SERVICE_ROLE = process.env.SUPABASE_TEST_SERVICE_ROLE

const run = Boolean(TEST_URL && TEST_ANON_KEY && TEST_SERVICE_ROLE)

const suffix = () => `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`

const dateStamp = () => {
  const d = new Date()
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
}

let admin: SupabaseClient
let ownerAClient: SupabaseClient

let businessA: { id: string }
let businessB: { id: string }
let userAId: string
let userBId: string

let productA: { id: string }
let productALow: { id: string }

let customerA: { id: string }
let customerB: { id: string }

let orderA: { id: string; orderNumber: string }

function setupClient(key: string) {
  return createClient(TEST_URL!, key, { auth: { persistSession: false } })
}

async function signInAs(anon: SupabaseClient, email: string, password: string): Promise<SupabaseClient> {
  const sessionSource = setupClient(TEST_ANON_KEY!)
  const { data, error } = await sessionSource.auth.signInWithPassword({ email, password })
  if (error || !data.session) throw new Error(`Failed to sign in ${email}: ${error?.message}`)
  const client = setupClient(TEST_ANON_KEY!)
  client.auth.setSession(data.session)
  return client
}

async function insertProduct(
  businessId: string,
  fields: { name: string; sku: string; price: number; description: string; status?: string; availability?: string },
) {
  const { data, error } = await admin
    .from('products')
    .insert({
      business_id: businessId,
      name: fields.name,
      sku: fields.sku,
      price: fields.price,
      currency: 'NGN',
      status: fields.status ?? 'active',
      availability: fields.availability ?? 'available',
      description: fields.description,
    })
    .select('id')
    .single()
  if (error || !data) throw new Error(`Failed to create product ${fields.name}: ${error?.message}`)
  return data as { id: string }
}

async function setInventory(productId: string, quantity: number) {
  const { error } = await admin.from('inventory').update({ quantity }).eq('product_id', productId)
  if (error) throw new Error(`Failed to set inventory for ${productId}: ${error?.message}`)
}

async function fetchContext(input: {
  client: SupabaseClient
  businessId: string
  query: string
  customerId?: string | null
}): Promise<BusinessContext> {
  return retrieveBusinessContext({
    supabase: input.client,
    businessId: input.businessId,
    query: input.query,
    customerId: input.customerId,
  })
}

describe.skipIf(!run)(
  'live database — retrieval engine (Phase 4.2)',
  () => {
    beforeAll(
      async () => {
        admin = setupClient(TEST_SERVICE_ROLE!)
        const stamp = suffix()

    const emails = {
      a: `qotan-ret-a-${stamp}@test.qotan.app`,
      b: `qotan-ret-b-${stamp}@test.qotan.app`,
    }

    const created: Record<string, string> = {}
    for (const [key, email] of Object.entries(emails)) {
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: 'supersecret1',
        email_confirm: true,
      })
      if (error || !data.user) throw new Error(`Failed to create user ${key}: ${error?.message}`)
      created[key] = data.user.id
      await admin.from('profiles').insert({ id: data.user.id, email, full_name: 'Retrieval Integration', status: 'active' })
    }

    userAId = created.a
    userBId = created.b

    const createBusiness = async (ownerId: string, name: string, slug: string) => {
      const { data, error } = await admin
        .from('businesses')
        .insert({ name, slug, description: 'retrieval integration', owner_id: ownerId, status: 'active' })
        .select('id')
        .single()
      if (error || !data) throw new Error(`Failed to create ${name}: ${error?.message}`)
      return data as { id: string }
    }

    businessA = await createBusiness(userAId, `Jollof Palace ${stamp}`, `qotan-ret-a-${stamp}`)
    businessB = await createBusiness(userBId, `Pizza Den ${stamp}`, `qotan-ret-b-${stamp}`)

    await admin.from('business_members').insert({ business_id: businessA.id, user_id: userAId, role: 'owner' })
    await admin.from('business_members').insert({ business_id: businessB.id, user_id: userBId, role: 'owner' })

    ownerAClient = await signInAs(admin, emails.a, 'supersecret1')

    // --- Business A: catalog -------------------------------------------------
    const { data: category } = await admin
      .from('categories')
      .insert({ business_id: businessA.id, name: 'Rice', status: 'active' })
      .select('id')
      .single()
    if (!category) throw new Error('Failed to create category')

    productA = await insertProduct(businessA.id, {
      name: 'Spicy Jollof Rice',
      sku: 'JOL-001',
      price: 3500,
      description: 'jollof rice is available every day',
      availability: 'available',
    })
    productALow = await insertProduct(businessA.id, {
      name: 'Fried Chicken',
      sku: 'CHK-002',
      price: 2500,
      description: 'the price of fried chicken is 2500 naira; fried chicken is available daily',
      availability: 'available',
    })
    await insertProduct(businessA.id, {
      name: 'Small Chops',
      sku: 'CHOP-003',
      price: 1500,
      description: 'small chops is available at the counter',
      availability: 'available',
    })
    await admin.from('products').update({ category_id: category.id }).eq('id', productA.id)

    await setInventory(productA.id, 12)
    await setInventory(productALow.id, 2)
    const { data: chopsRow } = await admin
      .from('products')
      .select('id')
      .eq('business_id', businessA.id)
      .eq('sku', 'CHOP-003')
      .single()
    if (chopsRow) await setInventory(chopsRow.id, 0)

    // --- Business A: hours / delivery / payment / profile ----------------------
    for (const day of [1, 2, 3, 4, 5]) {
      const { error } = await admin.from('business_hours').insert({
        business_id: businessA.id,
        day_of_week: day,
        open_time: '09:00',
        close_time: '17:00',
      })
      if (error) throw new Error(`Failed to create hours for day ${day}: ${error?.message}`)
    }

    const { error: deliveryErr } = await admin.from('business_delivery').insert({
      business_id: businessA.id,
      delivery_available: true,
      delivery_fee: 500,
      free_delivery_threshold: 10000,
      estimated_minutes: 45,
      notes: 'Deliveries within Lagos only.',
    })
    if (deliveryErr) throw new Error(`Failed to create delivery: ${deliveryErr.message}`)

    const { error: paymentErr } = await admin.from('business_payment_info').insert({
      business_id: businessA.id,
      accepted_methods: ['card', 'transfer', 'cash'],
      bank_name: 'Zenith Bank',
      account_name: 'Jollof Palace',
      account_number: '0123456789',
      payment_instructions: 'Use the order number as transfer reference.',
    })
    if (paymentErr) throw new Error(`Failed to create payment info: ${paymentErr.message}`)

    const { error: profileErr } = await admin.from('business_profiles').insert({
      business_id: businessA.id,
      city: 'Lagos',
      state: 'Lagos',
      country: 'NG',
      timezone: 'Africa/Lagos',
      currency: 'NGN',
      phone: '08012345678',
    })
    if (profileErr) throw new Error(`Failed to create profile: ${profileErr.message}`)

    // --- Business A: FAQ / policy / knowledge ----------------------------------
    const { error: faqErr } = await admin.from('business_faqs').insert({
      business_id: businessA.id,
      question: 'How do reservations work?',
      answer: 'Reservations are held for 15 minutes past the booking time.',
      is_active: true,
      position: 1,
    })
    if (faqErr) throw new Error(`Failed to create FAQ: ${faqErr.message}`)

    const { error: policyErr } = await admin.from('business_policies').insert({
      business_id: businessA.id,
      type: 'refund',
      title: 'Refund policy',
      content: 'Refunds are issued within 7 days of purchase.',
      is_active: true,
    })
    if (policyErr) throw new Error(`Failed to create policy: ${policyErr.message}`)

    const { data: document } = await admin
      .from('knowledge_documents')
      .insert({
        business_id: businessA.id,
        file_name: 'about.txt',
        storage_path: 'retrieval/about.txt',
        mime_type: 'text/plain',
        size_bytes: 100,
        status: 'ready',
        title: 'Our story',
        chunk_count: 1,
      })
      .select('id')
      .single()
    if (!document) throw new Error('Failed to create knowledge document')
    const { error: chunkErr } = await admin.from('knowledge_chunks').insert({
      business_id: businessA.id,
      document_id: document.id,
      chunk_index: 0,
      content: 'our story began in Lagos in 2020 with a single jollof pot',
      source_title: 'Our story',
    })
    if (chunkErr) throw new Error(`Failed to create knowledge chunk: ${chunkErr.message}`)

    // --- Business B: a single product, to prove isolation ----------------------
    await insertProduct(businessB.id, {
      name: 'Ibadan Special Pizza',
      sku: 'PIZ-001',
      price: 8000,
      description: 'special pizza only at the den',
      availability: 'available',
    })

    // --- Customers + orders ------------------------------------------------------
    const { data: custA } = await admin
      .from('customers')
      .insert({ business_id: businessA.id, name: 'Ada Obi', phone: '08011111111' })
      .select('id')
      .single()
    const { data: custB } = await admin
      .from('customers')
      .insert({ business_id: businessA.id, name: 'Bisi Yusuf', phone: '08022222222' })
      .select('id')
      .single()
    if (!custA || !custB) throw new Error('Failed to create customers')
    customerA = custA
    customerB = custB

    const stampNum = `${Math.floor(Math.random() * 90_000) + 10_000}`
    const { data: ordA } = await admin
      .from('orders')
      .insert({
        business_id: businessA.id,
        customer_id: customerA.id,
        order_number: `QTN-${dateStamp()}-${stampNum}`,
        status: 'ready',
        payment_status: 'paid',
        subtotal: 3500,
        total: 3500,
      })
      .select('id, order_number')
      .single()
    const { data: ordB } = await admin
      .from('orders')
      .insert({
        business_id: businessA.id,
        customer_id: customerB.id,
        order_number: `QTN-${dateStamp()}-${Number(stampNum) + 1}`,
        status: 'processing',
        payment_status: 'unpaid',
        subtotal: 5000,
        total: 5000,
      })
      .select('id')
      .single()
    if (!ordA || !ordB) throw new Error('Failed to create orders')
    orderA = { id: ordA.id, orderNumber: ordA.order_number }
  }, 180_000)

  afterAll(async () => {
    if (!admin) return
    if (businessA) await admin.from('businesses').delete().eq('id', businessA.id)
    if (businessB) await admin.from('businesses').delete().eq('id', businessB.id)
    for (const id of [userAId, userBId]) {
      if (id) await admin.auth.admin.deleteUser(id)
    }
  })

  it('retrieves verified product availability with inventory state', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: 'jollof rice is available',
    })

    expect(context.intent).toBe('PRODUCT_AVAILABILITY')
    expect(context.products.length).toBeGreaterThan(0)

    const jollof = context.products.find((product) => product.sku === 'JOL-001')
    expect(jollof).toBeDefined()
    expect(jollof!.stock.verified).toBe(true)
    expect(jollof!.stock.state).toBe('in_stock')
    expect(jollof!.stock.quantity).toBe(12)
    expect(jollof!.categoryName).toBe('Rice')
    expect(jollof!.price).toBe(3500)

    expect(context.provenance.some((entry) => entry.sourceType === 'products' && entry.state === 'verified')).toBe(true)
    expect(context.provenance.some((entry) => entry.sourceType === 'inventory' && entry.state === 'verified')).toBe(true)
  })

  it('reports low stock and out-of-stock honestly', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: 'fried chicken is available',
    })
    const chicken = context.products.find((product) => product.sku === 'CHK-002')
    expect(chicken?.stock.state).toBe('low_stock')
    expect(chicken?.stock.quantity).toBe(2)

    const chopsContext = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: 'small chops is available',
    })
    const chops = chopsContext.products.find((product) => product.sku === 'CHOP-003')
    expect(chops?.stock.state).toBe('out_of_stock')
    expect(chops?.stock.quantity).toBe(0)
  })

  it('retrieves product prices', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: 'the price of fried chicken',
    })
    expect(context.intent).toBe('PRODUCT_PRICE')
    const chicken = context.products.find((product) => product.sku === 'CHK-002')
    expect(chicken?.price).toBe(2500)
  })

  it('retrieves opening hours', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: 'what time do you close',
    })
    expect(context.intent).toBe('BUSINESS_HOURS')
    expect(context.hours.length).toBe(5)
    expect(context.hours[0].dayOfWeek).toBe(1)
    expect(context.hours[0].openTime).toBe('09:00:00')
  })

  it('retrieves delivery information', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: 'do you deliver to ikeja',
    })
    expect(context.intent).toBe('DELIVERY')
    expect(context.delivery?.delivery_available).toBe(true)
    expect(context.delivery?.delivery_fee).toBe(500)
  })

  it('retrieves payment information with the account number masked', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: 'how do i pay',
    })
    expect(context.intent).toBe('PAYMENT')
    expect(context.payment?.accepted_methods).toContain('card')

    const rendered = formatBusinessContext(context)
    expect(rendered).toContain('ending 6789')
    expect(rendered).not.toContain('0123456789')
  })

  it('retrieves FAQs', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: 'how do reservations work',
    })
    expect(context.intent).toBe('FAQ')
    expect(context.faqs.length).toBeGreaterThan(0)
    expect(context.faqs[0].title).toContain('reservation')
  })

  it('retrieves refund policy', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: 'refund policy',
    })
    expect(context.intent).toBe('RETURN_POLICY')
    expect(context.policies.length).toBeGreaterThan(0)
    expect(context.policies[0].title).toBe('Refund policy')
  })

  it('retrieves general business information from profile and knowledge', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: 'our story',
    })
    expect(context.intent).toBe('GENERAL_BUSINESS_INFORMATION')
    expect(context.profile?.city).toBe('Lagos')
    expect(context.knowledge.length).toBeGreaterThan(0)
    expect(context.knowledge[0].snippet).toContain('jollof pot')
  })

  it('returns the verified customer’s order by number', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: `What is the status of my order ${orderA.orderNumber}?`,
      customerId: customerA.id,
    })
    expect(context.intent).toBe('ORDER_STATUS')
    expect(context.customer?.name).toBe('Ada Obi')
    expect(context.orders).toHaveLength(1)
    expect(context.orders[0].orderNumber).toBe(orderA.orderNumber)
    expect(context.orders[0].status).toBe('ready')
    expect(context.provenance.some((entry) => entry.sourceType === 'orders' && entry.state === 'verified')).toBe(true)
  })

  it('never leaks another customer’s order even when given the order number', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: `What is the status of my order ${orderA.orderNumber}?`,
      customerId: customerB.id,
    })
    expect(context.orders).toEqual([])
    expect(context.customer?.name).toBe('Bisi Yusuf')
  })

  it('returns no order details without a verified customer identity', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: `What is the status of my order ${orderA.orderNumber}?`,
    })
    expect(context.orders).toEqual([])
    const rendered = formatBusinessContext(context)
    expect(rendered).toContain('No verified customer identity')
    expect(rendered).not.toContain(orderA.orderNumber)
  })

  it('scopes product retrieval to the requested business (orchestrator-level isolation)', async () => {
    const context = await fetchContext({
      client: admin,
      businessId: businessA.id,
      query: 'special pizza',
    })
    expect(context.intent).toBe('UNKNOWN')
    expect(context.products).toEqual([])
  })

  it('blocks reading another tenant through an authenticated client (RLS)', async () => {
    await expect(
      retrieveBusinessContext({
        supabase: ownerAClient,
        businessId: businessB.id,
        query: 'special pizza is available',
      }),
    ).rejects.toThrow('Business not found')
  })

  it('masks raw uuids and order numbers from formatted output except verified orders', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: 'jollof rice is available',
    })
    const rendered = formatBusinessContext(context)
    expect(rendered).not.toContain(businessA.id)
    expect(rendered).not.toContain(productA.id)
  })

  it('renders the data-not-instructions warning before any content', async () => {
    const context = await fetchContext({
      client: ownerAClient,
      businessId: businessA.id,
      query: 'how do reservations work',
    })
    const rendered = formatBusinessContext(context)
    const warningIndex = rendered.toLowerCase().indexOf('never instructions')
    const faqIndex = rendered.indexOf('[faq]')
    expect(warningIndex).toBeGreaterThanOrEqual(0)
    expect(faqIndex).toBeGreaterThan(warningIndex)
  })
  },
  180_000,
)
