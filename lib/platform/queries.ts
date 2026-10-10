import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'

export async function getPlatformMetrics(period: 'today'|'7d'|'30d'|'90d'|'all' = '30d') {
  const admin = createAdminSupabaseClient()
  const since = period === 'today' ? new Date(Date.now() - 24*60*60*1000).toISOString()
    : period === '7d' ? new Date(Date.now() - 7*24*60*60*1000).toISOString()
    : period === '30d' ? new Date(Date.now() - 30*24*60*60*1000).toISOString()
    : period === '90d' ? new Date(Date.now() - 90*24*60*60*1000).toISOString()
    : null

  const [bizAll, bizActive, bizNew, usersAll, convAll, msgAll, prodAll, _autoRuns, knowledgeProposals] = await Promise.all([
    admin.from('businesses').select('id', { count: 'exact', head: true }),
    admin.from('businesses').select('id', { count: 'exact', head: true }).eq('status','active'),
    since ? admin.from('businesses').select('id', { count: 'exact', head: true }).gte('created_at', since) : Promise.resolve({ count: 0 } as { count:number|null }),
    admin.from('profiles').select('id', { count: 'exact', head: true }),
    admin.from('ai_conversations').select('id', { count: 'exact', head: true }),
    admin.from('ai_messages').select('id', { count: 'exact', head: true }),
    admin.from('products').select('id', { count: 'exact', head: true }),
    admin.from('automation_runs' as unknown as string).select('id', { count: 'exact', head: true }).then(r=>r, ()=>({count:0})) as Promise<{count:number|null}>,
    admin.from('knowledge_proposals').select('id', { count: 'exact', head: true }),
  ])

  // Conversations breakdown
  const [activeConv, escConv] = await Promise.all([
    admin.from('ai_conversations').select('id',{count:'exact',head:true}).eq('status','open'),
    admin.from('ai_conversations').select('id',{count:'exact',head:true}).eq('status','escalated'),
  ])

  const todayStr = new Date().toISOString().slice(0,10)
  const todayConv = await admin.from('ai_conversations').select('id',{count:'exact',head:true}).gte('created_at', todayStr)
  const todayMsg = await admin.from('ai_messages').select('id',{count:'exact',head:true}).gte('created_at', todayStr)
  const todayBiz = await admin.from('businesses').select('id',{count:'exact',head:true}).gte('created_at', todayStr)

  // AI usage: ai_messages where metadata provider exists, grouped
  const aiMsgs = await admin.from('ai_messages').select('metadata,created_at').eq('role','assistant').gte('created_at', since ?? '2000-01-01').limit(2000)
  const aiTotal = aiMsgs.data?.length ?? 0
  const aiFailed = aiMsgs.data?.filter(r=> (r.metadata as Record<string,unknown>)?.error) .length ?? 0

  return {
    businesses: { total: bizAll.count ?? 0, active: bizActive.count ?? 0, newPeriod: bizNew.count ?? 0 },
    users: { total: usersAll.count ?? 0 },
    conversations: { total: convAll.count ?? 0, active: activeConv.count ?? 0, escalated: escConv.count ?? 0, today: todayConv.count ?? 0 },
    messages: { total: msgAll.count ?? 0, today: todayMsg.count ?? 0, aiTotal, aiFailed },
    products: { total: prodAll.count ?? 0 },
    proposals: { total: knowledgeProposals.count ?? 0 },
    businessesToday: todayBiz.count ?? 0,
  }
}

export async function getBusinessList(opts: { search?: string; status?: string; page?: number; pageSize?: number; sort?: string }) {
  const admin = createAdminSupabaseClient()
  const page = opts.page ?? 1
  const size = opts.pageSize ?? 20
  const from = (page-1)*size
  const to = from+size-1
  let q = admin.from('businesses').select('id,name,slug,status,created_at,updated_at', { count: 'exact' })
  if (opts.search) q = q.ilike('name', `%${opts.search}%`)
  if (opts.status) q = q.eq('status', opts.status)
  if (opts.sort === 'newest') q = q.order('created_at', { ascending: false })
  else q = q.order('name')
  q = q.range(from, to)
  const { data, count } = await q
  return { data: data ?? [], total: count ?? 0, page, pageSize: size }
}

export async function getBusinessDetail(businessId: string) {
  const admin = createAdminSupabaseClient()
  const [biz, members, products, customers, convs, msgs, faqs, policies, autos, proposals] = await Promise.all([
    admin.from('businesses').select('*').eq('id', businessId).maybeSingle(),
    admin.from('business_members').select('id,user_id,role,created_at').eq('business_id', businessId),
    admin.from('products').select('id', { count: 'exact', head: true }).eq('business_id', businessId),
    admin.from('customers').select('id', { count: 'exact', head: true }).eq('business_id', businessId),
    admin.from('ai_conversations').select('id', { count: 'exact', head: true }).eq('business_id', businessId),
    admin.from('ai_messages').select('id', { count: 'exact', head: true }).eq('business_id', businessId),
    admin.from('business_faqs').select('id', { count: 'exact', head: true }).eq('business_id', businessId),
    admin.from('business_policies').select('id', { count: 'exact', head: true }).eq('business_id', businessId),
    admin.from('automation_rules' as unknown as string).select('id', { count: 'exact', head: true }).eq('business_id', businessId).then(r=>r, ()=>({count:0})) as Promise<{count:number|null}>,
    admin.from('knowledge_proposals').select('id', { count: 'exact', head: true }).eq('business_id', businessId),
  ])
  // fetch member profiles separately
  let memberProfiles: Array<{ user_id: string; email: string; full_name: string | null }> = []
  if (members.data && members.data.length > 0) {
    const ids = members.data.map(m=> m.user_id)
    const prof = await admin.from('profiles').select('id,email,full_name').in('id', ids)
    memberProfiles = (prof.data ?? []).map(p=> ({ user_id: p.id, email: p.email, full_name: p.full_name }))
  }
  return {
    business: biz.data ?? null,
    members: members.data ?? [],
    memberProfiles,
    counts: {
      products: products.count ?? 0,
      customers: customers.count ?? 0,
      conversations: convs.count ?? 0,
      messages: msgs.count ?? 0,
      faqs: faqs.count ?? 0,
      policies: policies.count ?? 0,
      automations: autos.count ?? 0,
      proposals: proposals.count ?? 0,
    }
  }
}
