import { redirect } from 'next/navigation'

import { getCurrentUser } from '@/lib/auth/supabase-server'
import { getUserBusinesses } from '@/lib/auth/tenant'
import QotanDashboard from '@/components/qotan-dashboard'

interface PageProps {
  searchParams: Promise<{ business?: string }>
}

export default async function Page({ searchParams }: PageProps) {
  const user = await getCurrentUser()

  if (!user) {
    redirect('/auth/login')
  }

  const businesses = await getUserBusinesses(user.id)
  const { business } = await searchParams

  return (
    <QotanDashboard
      user={{ id: user.id, email: user.email ?? '', fullName: user.user_metadata?.full_name ?? null }}
      businesses={businesses}
      selectedBusinessId={business}
    />
  )
}
