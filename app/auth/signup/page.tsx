import Link from 'next/link'

import { SignupForm } from '@/components/auth/signup-form'
import { QotanCore } from '@/components/ui/qotan-core'
import { Surface } from '@/components/ui/surface'

export default function SignupPage() {
  return (
    <main className="q-field relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <QotanCore size="lg" className="mx-auto mb-5" />
          <p className="q-label mb-2">Business operating system</p>
          <h1 className="text-[26px] font-semibold tracking-[-0.03em]">Create your account</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Two minutes of setup, then QOTAN starts learning your business.
          </p>
        </div>

        <Surface className="p-7">
          <SignupForm />
        </Surface>

        <p className="mt-6 text-center text-xs text-muted-foreground">
          Already have an account?{' '}
          <Link href="/auth/login" className="font-semibold text-primary hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  )
}
