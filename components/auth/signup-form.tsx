'use client'

import { useState, type FormEvent } from 'react'

import { Field, Input } from '@/components/ui/field'
import { ErrorNote, SuccessNote } from '@/components/ui/states'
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
      {error && <ErrorNote>{error}</ErrorNote>}
      {notice && <SuccessNote>{notice}</SuccessNote>}

      <Field label="Full name" htmlFor="fullName">
        <Input
          id="fullName"
          type="text"
          autoComplete="name"
          required
          minLength={2}
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          placeholder="Sarah Okafor"
        />
      </Field>
      <Field label="Email" htmlFor="signup-email">
        <Input
          id="signup-email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
        />
      </Field>
      <Field label="Password" htmlFor="signup-password" hint="At least 8 characters.">
        <Input
          id="signup-password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </Field>
      <Field label="Business name (optional)" htmlFor="businessName">
        <Input
          id="businessName"
          type="text"
          value={businessName}
          onChange={(event) => setBusinessName(event.target.value)}
          placeholder="e.g. Zuma Collections"
        />
      </Field>
      <button
        type="submit"
        disabled={busy}
        className="h-10 w-full rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground transition-opacity disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? 'Creating account…' : 'Create account'}
      </button>
    </form>
  )
}
