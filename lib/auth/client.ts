/**
 * Client-side authentication helpers.
 *
 * Sessions live in HttpOnly cookies that the server sets through
 * @supabase/ssr. This module only calls the API routes and never touches
 * tokens, so nothing sensitive is stored in localStorage.
 */

export interface AuthResult<T = unknown> {
  ok: boolean
  message?: string
  error?: string
  data?: T
}

export interface AuthUser {
  id: string
  email: string
}

export async function signIn(email: string, password: string): Promise<AuthResult<{ user: AuthUser }>> {
  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })

    const data = await response.json().catch(() => ({}))

    if (!response.ok) {
      return { ok: false, error: data.error || 'Login failed' }
    }

    return { ok: true, message: data.message, data: data.data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Login failed' }
  }
}

export async function signUp(
  email: string,
  password: string,
  fullName: string,
  businessName?: string,
): Promise<AuthResult<{ user: AuthUser; business: { id: string; name: string } }>> {
  try {
    const response = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, fullName, businessName }),
    })

    const data = await response.json().catch(() => ({}))

    if (!response.ok) {
      return { ok: false, error: data.error || 'Signup failed' }
    }

    return { ok: true, message: data.message, data: data.data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Signup failed' }
  }
}

export async function signOut(): Promise<AuthResult> {
  try {
    const response = await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    })

    const data = await response.json().catch(() => ({}))

    return { ok: response.ok, message: data.message, error: data.error }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Logout failed' }
  }
}
