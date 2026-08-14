'use client'

import { useState, type FormEvent } from 'react'

import { signUp } from '@/lib/auth/client'

export function SignupForm() {
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [businessName, setBusinessName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setNotice(null)
    setBusy(true)

    try {
      const result = await signUp(email, password, fullName, businessName || undefined)

      if (!result.ok) {
        setError(result.error ?? 'Unable to create account')
        return
      }

      setNotice(result.message ?? 'Account created. Please check your email to verify.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && <div className="rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{error}</div>}
      {notice && <div className="rounded-lg border border-[#cdebe0] bg-[#f0faf6] px-3 py-2.5 text-xs leading-5 text-[#3c9578]">{notice}</div>}

      <div>
        <label htmlFor="fullName" className="mb-2 block text-xs font-medium text-[#656671]">Full name</label>
        <input
          id="fullName"
          type="text"
          autoComplete="name"
          required
          minLength={2}
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          className="w-full rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-sm outline-none focus:border-[#5956d6]"
          placeholder="Sarah Okafor"
        />
      </div>
      <div>
        <label htmlFor="signup-email" className="mb-2 block text-xs font-medium text-[#656671]">Email</label>
        <input
          id="signup-email"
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
        <label htmlFor="signup-password" className="mb-2 block text-xs font-medium text-[#656671]">Password</label>
        <input
          id="signup-password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="w-full rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-sm outline-none focus:border-[#5956d6]"
          placeholder="At least 8 characters"
        />
      </div>
      <div>
        <label htmlFor="businessName" className="mb-2 block text-xs font-medium text-[#656671]">Business name <span className="font-normal text-[#9a9ba7]">(optional)</span></label>
        <input
          id="businessName"
          type="text"
          value={businessName}
          onChange={(e) => setBusinessName(e.target.value)}
          className="w-full rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-sm outline-none focus:border-[#5956d6]"
          placeholder="e.g. Zuma Collections"
        />
      </div>
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded-lg bg-[#5956d6] px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? 'Creating account…' : 'Create account'}
      </button>
    </form>
  )
}
