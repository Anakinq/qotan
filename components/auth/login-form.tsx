'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'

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
      {error && <div className="rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{error}</div>}

      <div>
        <label htmlFor="email" className="mb-2 block text-xs font-medium text-[#656671]">Email</label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="w-full rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-sm outline-none focus:border-[#5956d6]"
          placeholder="you@example.com"
        />
      </div>
      <div>
        <label htmlFor="password" className="mb-2 block text-xs font-medium text-[#656671]">Password</label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-sm outline-none focus:border-[#5956d6]"
          placeholder="••••••••"
        />
      </div>
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-lg bg-[#5956d6] px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  )
}
