import Link from 'next/link'

import { LoginForm } from '@/components/auth/login-form'

interface PageProps {
  searchParams: Promise<{ redirect?: string }>
}

export default async function LoginPage({ searchParams }: PageProps) {
  const { redirect } = await searchParams
  const redirectTo = redirect && redirect.startsWith('/') ? redirect : '/'

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8f8fa] px-6">
      <div className="w-full max-w-md rounded-2xl border border-[#e8e8ee] bg-white p-8 shadow-sm">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 grid size-12 place-items-center rounded-xl bg-[#5956d6] text-lg font-bold text-white">Q</div>
          <h1 className="text-2xl font-semibold tracking-[-.04em]">Welcome back</h1>
          <p className="mt-2 text-sm text-[#898a96]">Sign in to your Qotan workspace</p>
        </div>

        <LoginForm redirectTo={redirectTo} />

        <p className="mt-6 text-center text-xs text-[#898a96]">
          New to Qotan?{' '}
          <Link href="/auth/signup" className="font-semibold text-[#5956d6]">Create an account</Link>
        </p>
      </div>
    </main>
  )
}
