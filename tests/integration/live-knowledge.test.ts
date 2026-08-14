/**
 * Live-database integration tests for the Phase 3 Business Knowledge layer.
 *
 * These tests run against a real Supabase project that has
 * supabase/migrations/005_business_knowledge.sql applied. They are skipped
 * unless the environment variables below are provided, so the default `npm
 * test` run stays green without database credentials.
 *
 *   SUPABASE_TEST_URL            e.g. https://xyz.supabase.co
 *   SUPABASE_TEST_ANON_KEY       the project's anon / public key
 *   SUPABASE_TEST_SERVICE_ROLE   the project's service_role key (secret)
 *
 * The suite provisions its own businesses, members and auth users through the
 * service role, then exercises RLS on the Phase 3 tables, the single-active
 * policy rule, the is_business_open RPC and knowledge-chunk access control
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
let ownerAClient: SupabaseClient
let memberAClient: SupabaseClient

let businessA: { id: string }
let businessB: { id: string }
let userAId: string
let userBId: string
let userCId: string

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

describe.skipIf(!run)('live database — business knowledge (Phase 3)', () => {
  beforeAll(async () => {
    admin = setupClient(TEST_SERVICE_ROLE!)
    const stamp = suffix()

    const emails = {
      a: `qotan-k-a-${stamp}@test.qotan.app`,
      b: `qotan-k-b-${stamp}@test.qotan.app`,
      c: `qotan-k-c-${stamp}@test.qotan.app`,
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
      await admin.from('profiles').insert({ id: data.user.id, email, full_name: 'Knowledge Integration', status: 'active' })
    }

    userAId = created.a
    userBId = created.b
    userCId = created.c

    const createBusiness = async (ownerId: string, name: string, slug: string) => {
      const { data, error } = await admin
        .from('businesses')
        .insert({ name, slug, description: 'knowledge integration', owner_id: ownerId, status: 'active' })
        .select('id')
        .single()
      if (error || !data) throw new Error(`Failed to create ${name}: ${error?.message}`)
      return data as { id: string }
    }

    businessA = await createBusiness(userAId, `Knowledge A ${stamp}`, `qotan-k-a-${stamp}`)
    businessB = await createBusiness(userBId, `Knowledge B ${stamp}`, `qotan-k-b-${stamp}`)

    await admin.from('business_members').insert({ business_id: businessA.id, user_id: userAId, role: 'owner' })
    await admin.from('business_members').insert({ business_id: businessB.id, user_id: userBId, role: 'owner' })
    await admin.from('business_members').insert({ business_id: businessA.id, user_id: userCId, role: 'staff' })

    ownerAClient = await signInAs(admin, emails.a, 'supersecret1')
    memberAClient = await signInAs(admin, emails.c, 'supersecret1')
  })

  afterAll(async () => {
    if (!admin) return
    if (businessA) await admin.from('businesses').delete().eq('id', businessA.id)
    if (businessB) await admin.from('businesses').delete().eq('id', businessB.id)
    for (const id of [userAId, userBId, userCId]) {
      if (id) await admin.auth.admin.deleteUser(id)
    }
  })

  it('isolates business knowledge between tenants (RLS)', async () => {
    await ownerAClient.from('business_hours').insert({
      business_id: businessA.id,
      day_of_week: 1,
      open_time: '09:00',
      close_time: '17:00',
    })

    const { data: ownHours } = await ownerAClient
      .from('business_hours')
      .select('id')
      .eq('business_id', businessA.id)
    const { data: otherHours } = await ownerAClient
      .from('business_hours')
      .select('id')
      .eq('business_id', businessB.id)

    expect(ownHours?.length).toBeGreaterThan(0)
    expect(otherHours ?? []).toHaveLength(0)
  })

  it('lets members read and write content tables but not delete them', async () => {
    const { data: inserted, error: insertError } = await memberAClient.from('business_faqs').insert({
      business_id: businessA.id,
      question: `What is your return window? ${suffix()}`,
      answer: 'You have 30 days.',
      is_active: true,
    }).select('id').single()
    expect(insertError).toBeNull()
    const faqId = inserted?.id as string

    const { data: visible } = await memberAClient.from('business_faqs').select('id').eq('id', faqId)
    expect(visible).toHaveLength(1)

    // Staff deletes are a silent RLS no-op (DELETE USING filters the row), so
    // the row must survive.
    const { error: staffDelete } = await memberAClient.from('business_faqs').delete().eq('id', faqId)
    expect(staffDelete).toBeNull()
    const { data: stillThere } = await memberAClient.from('business_faqs').select('id').eq('id', faqId)
    expect(stillThere).toHaveLength(1)

    const { error: ownerDelete } = await ownerAClient.from('business_faqs').delete().eq('id', faqId)
    expect(ownerDelete).toBeNull()
    const { data: gone } = await ownerAClient.from('business_faqs').select('id').eq('id', faqId)
    expect(gone ?? []).toHaveLength(0)
  })

  it('restricts settings tables to managers for writes', async () => {
    const { error: memberWrite } = await memberAClient.from('business_profiles').upsert({
      business_id: businessA.id,
      phone: '08000000000',
    })
    expect(memberWrite).not.toBeNull()

    const { error: ownerWrite } = await ownerAClient.from('business_profiles').upsert({
      business_id: businessA.id,
      phone: '08000000000',
      timezone: 'Africa/Lagos',
    })
    expect(ownerWrite).toBeNull()
  })

  it('enforces at most one active policy per type', async () => {
    await ownerAClient.from('business_policies').insert({
      business_id: businessA.id,
      type: 'return',
      title: 'Return policy',
      content: 'Returns accepted within 30 days.',
      is_active: true,
    })

    const { error: secondActive } = await ownerAClient.from('business_policies').insert({
      business_id: businessA.id,
      type: 'return',
      title: 'Second return policy',
      content: 'Returns accepted within 14 days.',
      is_active: true,
    })
    expect(secondActive).not.toBeNull()

    const { data: activeReturn } = await ownerAClient
      .from('business_policies')
      .select('id')
      .eq('business_id', businessA.id)
      .eq('type', 'return')
      .eq('is_active', true)
    expect(activeReturn).toHaveLength(1)
  })

  it('answers is_business_open for members and forbids non-members', async () => {
    const { data: open, error } = await ownerAClient.rpc('is_business_open', { p_business_id: businessA.id })
    expect(error).toBeNull()
    expect(open.ok).toBe(true)
    expect(typeof open.open).toBe('boolean')
    expect(open.day_of_week).toBeGreaterThanOrEqual(1)
    expect(open.day_of_week).toBeLessThanOrEqual(7)

    const { data: forbidden } = await ownerAClient.rpc('is_business_open', { p_business_id: businessB.id })
    expect(forbidden.ok).toBe(false)
    expect(forbidden.error).toBe('forbidden')
  })

  it('keeps knowledge chunks service-write-only and hidden when archived', async () => {
    const { data: doc, error: docError } = await admin.from('knowledge_documents').insert({
      business_id: businessA.id,
      file_name: 'sop.pdf',
      storage_path: `knowledge-tests/${suffix()}.pdf`,
      mime_type: 'application/pdf',
      size_bytes: 1234,
      status: 'ready',
      title: 'Standard operating procedures',
      chunk_count: 1,
    }).select('id').single()
    expect(docError).toBeNull()

    const { error: chunkError } = await memberAClient.from('knowledge_chunks').insert({
      business_id: businessA.id,
      document_id: doc?.id,
      chunk_index: 0,
      content: 'Always confirm the order before shipping.',
      source_title: 'Standard operating procedures',
    })
    expect(chunkError).not.toBeNull()

    const { error: adminChunk } = await admin.from('knowledge_chunks').insert({
      business_id: businessA.id,
      document_id: doc?.id,
      chunk_index: 0,
      content: 'Always confirm the order before shipping.',
      source_title: 'Standard operating procedures',
    })
    expect(adminChunk).toBeNull()

    const { data: visible } = await memberAClient
      .from('knowledge_chunks')
      .select('content, knowledge_documents!inner(status, archived_at, file_name, title)')
      .eq('business_id', businessA.id)
      .eq('knowledge_documents.status', 'ready')
    expect(visible?.some((c) => c.content.includes('confirm the order'))).toBe(true)

    await admin.from('knowledge_documents').update({ status: 'failed', archived_at: new Date().toISOString() }).eq('id', doc?.id)

    const { data: hidden } = await memberAClient
      .from('knowledge_chunks')
      .select('content, knowledge_documents!inner(status, archived_at, file_name, title)')
      .eq('business_id', businessA.id)
      .eq('knowledge_documents.status', 'ready')
    expect(hidden ?? []).toHaveLength(0)
  })

  it('exposes the private business-documents storage bucket', async () => {
    const { data: bucket, error } = await admin.storage.getBucket('business-documents')
    expect(error).toBeNull()
    expect(bucket?.name).toBe('business-documents')
    expect(bucket?.public).toBe(false)
  })

  it('keeps business-documents objects unreadable to client auth', async () => {
    const objectPath = `knowledge-tests/deny-check-${suffix()}.txt`
    const { error: uploadError } = await admin.storage.from('business-documents').upload(objectPath, 'secret content', {
      contentType: 'text/plain',
    })
    expect(uploadError).toBeNull()

    const { error: anonList } = await admin.storage.from('business-documents').list('knowledge-tests')
    expect(anonList).toBeNull()

    const { data: signed, error: signedError } = await admin.storage.from('business-documents').createSignedUrl(objectPath, 60)
    expect(signedError).toBeNull()
    expect(signed?.signedUrl).toBeTruthy()

    const { data: memberList } = await memberAClient.storage.from('business-documents').list('knowledge-tests')
    expect(memberList ?? []).toHaveLength(0)

    const { error: memberDownload } = await memberAClient.storage.from('business-documents').download(objectPath)
    expect(memberDownload).not.toBeNull()

    await admin.storage.from('business-documents').remove([objectPath])
  })
})
