'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'

import { Input } from '@/components/ui/field'
import { ErrorNote } from '@/components/ui/states'
import { QotanCore } from '@/components/ui/qotan-core'
import { signIn } from '@/lib/auth/client'

export function LoginForm({ redirectTo }: { redirectTo: string }) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setBusy(true)

    try {
      const result = await signIn(email, password)

      if (!result.ok) {
        setError(result.error ?? 'Unable to sign in')
        return
      }

      router.push(redirectTo)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && <ErrorNote>{error}</ErrorNote>}

      <div>
        <label htmlFor="email" className="mb-2 block text-xs font-medium text-muted-foreground">
          Email
        </label>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
        />
      </div>
      <div>
        <label htmlFor="password" className="mb-2 block text-xs font-medium text-muted-foreground">
          Password
        </label>
        <Input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="••••••••"
        />
      </div>
      <button
        type="submit"
        disabled={busy}
        className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? (
          <>
            <QotanCore state="thinking" size="xs" />
            Verifying…
          </>
        ) : (
          'Sign in'
        )}
      </button>
    </form>
  )
}
