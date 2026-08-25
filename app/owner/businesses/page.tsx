import Link from 'next/link'
import { getBusinessList } from '@/lib/platform/queries'
import { Surface } from '@/components/ui/surface'

export const dynamic = 'force-dynamic'

export default async function BusinessesPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; page?: string }> }) {
  const sp = await searchParams
  const q = sp.q
  const status = sp.status
  const page = parseInt(sp.page ?? '1', 10)
  const { data, total, pageSize } = await getBusinessList({ search: q, status, page, pageSize: 20, sort: 'newest' })
  const pages = Math.max(1, Math.ceil(total / pageSize))
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Businesses ({total})</h1>
      <form className="flex flex-wrap gap-2">
        <input name="q" defaultValue={q} placeholder="Search name" className="rounded border px-3 py-2 text-xs" />
        <select name="status" defaultValue={status ?? ''} className="rounded border px-3 py-2 text-xs">
          <option value="">All statuses</option>
          <option value="active">active</option>
          <option value="suspended">suspended</option>
          <option value="trial">trial</option>
          <option value="inactive">inactive</option>
          <option value="cancelled">cancelled</option>
        </select>
        <button className="rounded bg-primary px-4 py-2 text-xs text-white">Search</button>
      </form>
      <Surface className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead><tr className="border-b text-left text-muted-foreground"><th className="p-2">Name</th><th className="p-2">Status</th><th className="p-2">Created</th><th className="p-2"></th></tr></thead>
          <tbody>
            {data.map(b=> (
              <tr key={b.id} className="border-b last:border-0 hover:bg-muted/40">
                <td className="p-2 font-medium">{b.name}<div className="text-[10px] text-muted-foreground">{b.slug} {b.id.slice(0,8)}</div></td>
                <td className="p-2"><span className="rounded bg-muted px-2 py-0.5 text-[10px]">{b.status}</span></td>
                <td className="p-2 text-muted-foreground">{new Date(b.created_at).toLocaleDateString()}</td>
                <td className="p-2"><Link href={`/owner/businesses/${b.id}`} className="text-primary hover:underline">View</Link></td>
              </tr>
            ))}
            {data.length===0 && <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">No businesses</td></tr>}
          </tbody>
        </table>
        <div className="flex items-center justify-between p-3 text-xs">
          <span>Page {page} of {pages}</span>
          <div className="flex gap-2">
            {page>1 && <Link href={`/owner/businesses?q=${q??''}&status=${status??''}&page=${page-1}`} className="rounded border px-2 py-1">Prev</Link>}
            {page<pages && <Link href={`/owner/businesses?q=${q??''}&status=${status??''}&page=${page+1}`} className="rounded border px-2 py-1">Next</Link>}
          </div>
        </div>
      </Surface>
    </div>
  )
}
