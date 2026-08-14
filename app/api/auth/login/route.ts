import { NextResponse } from 'next/server'

import { signInSchema } from '@/lib/validation/schemas'
import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const parsed = signInSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid login payload', details: parsed.error.flatten() }, { status: 400 })
    }

    const supabase = await createServerSupabaseClient()
    const { data: { user }, error } = await supabase.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
    })

    if (error || !user) {
      logger.warn('Login failed', { email: parsed.data.email, error: error?.message })
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 },
      )
    }

    // Session cookies are set by @supabase/ssr through the server client.
    // Tokens are never returned to the browser.
    logger.info('User login successful', { userId: user.id, email: user.email })

    return NextResponse.json({
      ok: true,
      message: 'Login successful',
      data: {
        user: {
          id: user.id,
          email: user.email,
        },
      },
    })
  } catch (err) {
    logger.error('Login error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to process login request' }, { status: 500 })
  }
}
