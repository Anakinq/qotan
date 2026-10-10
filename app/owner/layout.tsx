import Link from 'next/link'
import type { ReactNode } from 'react'
import { redirect } from 'next/navigation'
import { Shield, LayoutDashboard, Building2, Users, Bot, MessageSquare, Waypoints, Activity, ScrollText, Settings, GraduationCap, Database, CreditCard } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth/supabase-server'
import { getPlatformRole } from '@/lib/platform/auth'
import { QotanCore } from '@/components/ui/qotan-core'

const NAV = [
  { href: '/owner/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/owner/businesses', label: 'Businesses', icon: Building2 },
  { href: '/owner/users', label: 'Users', icon: Users },
  { href: '/owner/usage', label: 'AI Usage', icon: Bot },
  { href: '/owner/conversations', label: 'Conversations', icon: MessageSquare },
  { href: '/owner/teach', label: 'Teach', icon: GraduationCap },
  { href: '/owner/knowledge', label: 'Knowledge', icon: Database },
  { href: '/owner/automations', label: 'Automations', icon: Waypoints },
  { href: '/owner/subscriptions', label: 'Billing', icon: CreditCard },
  { href: '/owner/audit', label: 'Audit', icon: ScrollText },
  { href: '/owner/system', label: 'System', icon: Activity },
  { href: '/owner/settings', label: 'Settings', icon: Settings },
]

export default async function OwnerLayout({ children }: { children: ReactNode }) {
  const user = await getCurrentUser()
  if (!user) redirect('/auth/login')
  const role = await getPlatformRole(user.id)
  if (!role || !['qotan_owner','qotan_admin'].includes(role)) redirect('/')
  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-20 flex h-14 items-center gap-4 border-b bg-card px-4">
        <Link href="/owner/dashboard" className="flex items-center gap-2 font-semibold">
          <QotanCore size="sm" />
          <span className="tracking-wide">QOTAN Owner</span>
          <span className="rounded bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary">{role === 'qotan_owner' ? 'OWNER' : 'ADMIN'}</span>
        </Link>
        <nav className="hidden items-center gap-1 lg:flex">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
              <Icon className="size-3.5" /> {label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <Shield className="size-3.5" /> {user.email}
          <Link href="/" className="rounded border px-2 py-1 text-xs hover:bg-muted">Exit to App</Link>
        </div>
      </header>
      {/* mobile nav */}
      <nav className="flex gap-1 overflow-x-auto border-b bg-card p-2 lg:hidden">
        {NAV.map(({ href, label }) => (
          <Link key={href} href={href} className="whitespace-nowrap rounded bg-muted px-3 py-1.5 text-xs">{label}</Link>
        ))}
      </nav>
      <main className="mx-auto max-w-[1400px] p-4 lg:p-6">{children}</main>
    </div>
  )
}
