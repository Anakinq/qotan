import { NextResponse } from 'next/server'

import { createServerSupabaseClient } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'

export async function POST(_request: Request) {
  try {
    const supabase = await createServerSupabaseClient()
    const { data: { user } } = await supabase.auth.getUser()

    const { error } = await supabase.auth.signOut()

    if (error) {
      logger.warn('Logout failed', { userId: user?.id, error: error.message })
      return NextResponse.json({ error: 'Failed to logout' }, { status: 400 })
    }

    logger.info('User logout successful', { userId: user?.id })

    return NextResponse.json({
      ok: true,
      message: 'Logged out successfully',
    })
  } catch (err) {
    logger.error('Logout error', { error: err instanceof Error ? err.message : 'Unknown error' })
    return NextResponse.json({ error: 'Unable to process logout request' }, { status: 500 })
  }
}
