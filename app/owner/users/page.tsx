import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { Surface } from '@/components/ui/surface'
import Link from 'next/link'

export const dynamic = 'force-dynamic'

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const { q, page: pageStr } = await searchParams
  const page = parseInt(pageStr ?? '1', 10)
  const size = 20
  const admin = createAdminSupabaseClient()
  let query = admin.from('profiles').select('id,email,full_name,status,created_at', { count: 'exact' }).order('created_at', { ascending: false }).range((page-1)*size, page*size-1)
  if (q) query = query.ilike('email', `%${q}%`)
  const { data, count } = await query
  // fetch business membership for each user (N+1 — limited to page size 20, acceptable for owner console small scale; for thousands use RPC)
  const userIds = (data ?? []).map(u=> u.id)
  const members = userIds.length ? await admin.from('business_members').select('user_id,business_id,role,businesses!inner(name)').in('user_id', userIds) : { data: [] as unknown[] }
  const map = new Map<string, { business: string; role: string }>()
  for (const m of (members.data as unknown[] ?? []) as Array<{ user_id: string; role: string; businesses: { name: string } }>) map.set(m.user_id, { business: m.businesses.name, role: m.role })
  // platform admins
  const pa = await admin.from('platform_admins').select('user_id,role').in('user_id', userIds)
  const plat = new Map((pa.data ?? []).map(r=> [r.user_id as string, r.role as string]))
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Users ({count ?? 0})</h1>
      <form className="flex gap-2"><input name="q" defaultValue={q} placeholder="Search email" className="rounded border px-3 py-2 text-xs" /><button className="rounded bg-primary px-3 py-2 text-xs text-white">Search</button></form>
      <Surface className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">Email</th><th className="p-2">Business</th><th className="p-2">Role</th><th className="p-2">Platform</th><th className="p-2">Created</th></tr></thead>
          <tbody>
            {(data ?? []).map(u=> (
              <tr key={u.id} className="border-b last:border-0 hover:bg-muted/40">
                <td className="p-2">{u.email}<div className="text-[10px] text-muted-foreground">{u.full_name ?? ''} {u.status}</div></td>
                <td className="p-2">{map.get(u.id)?.business ?? '—'}</td>
                <td className="p-2">{map.get(u.id)?.role ?? '—'}</td>
                <td className="p-2">{plat.get(u.id) ? <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px]">{plat.get(u.id)}</span> : '—'}</td>
                <td className="p-2 text-muted-foreground">{new Date(u.created_at).toLocaleDateString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex justify-between p-3 text-xs">
          <Link href={`/owner/users?page=${Math.max(1,page-1)}${q?`&q=${q}`:''}`} className={page<=1?'pointer-events-none opacity-40':''}>Prev</Link>
          <span>Page {page}</span>
          <Link href={`/owner/users?page=${page+1}${q?`&q=${q}`:''}`}>Next</Link>
        </div>
      </Surface>
      <p className="text-xs text-muted-foreground">Never exposes passwords/tokens. Platform roles from platform_admins.</p>
    </div>
  )
}
