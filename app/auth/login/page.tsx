import Link from 'next/link'

import { LoginForm } from '@/components/auth/login-form'
import { QotanCore } from '@/components/ui/qotan-core'
import { Surface } from '@/components/ui/surface'

interface PageProps {
  searchParams: Promise<{ redirect?: string }>
}

export default async function LoginPage({ searchParams }: PageProps) {
  const { redirect } = await searchParams
  const redirectTo = redirect && redirect.startsWith('/') ? redirect : '/'

  return (
    <main className="q-field relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <QotanCore size="lg" className="mx-auto mb-5" />
          <p className="q-label mb-2">Business operating system</p>
          <h1 className="text-[26px] font-semibold tracking-[-0.03em]">Welcome back</h1>
          <p className="mt-2 text-sm text-muted-foreground">Sign in — QOTAN has been keeping watch.</p>
        </div>

        <Surface className="p-7">
          <LoginForm redirectTo={redirectTo} />
        </Surface>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          New to QOTAN?{' '}
          <Link href="/auth/signup" className="font-semibold text-primary hover:underline">
            Create an account
          </Link>
        </p>
      </div>
    </main>
  )
}
