import Link from 'next/link'

import { SignupForm } from '@/components/auth/signup-form'

export default function SignupPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8f8fa] px-6">
      <div className="w-full max-w-md rounded-2xl border border-[#e8e8ee] bg-white p-8 shadow-sm">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 grid size-12 place-items-center rounded-xl bg-[#5956d6] text-lg font-bold text-white">Q</div>
          <h1 className="text-2xl font-semibold tracking-[-.04em]">Create your account</h1>
          <p className="mt-2 text-sm text-[#898a96]">Set up your business in a couple of minutes</p>
        </div>

        <SignupForm />

        <p className="mt-6 text-center text-xs text-[#898a96]">
          Already have an account?{' '}
          <Link href="/auth/login" className="font-semibold text-[#5956d6]">Sign in</Link>
        </p>
      </div>
    </main>
  )
}
