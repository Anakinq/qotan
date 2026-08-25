import { NextResponse } from 'next/server'
import { redirect } from 'next/navigation'
import { createAdminSupabaseClient, createServerSupabaseClient, getCurrentUser } from '@/lib/auth/supabase-server'
import { logger } from '@/lib/logger'

export type PlatformRole = 'qotan_owner' | 'qotan_admin'

export interface PlatformContext {
  userId: string
  email: string
  role: PlatformRole
}

export async function getPlatformRole(userId: string): Promise<PlatformRole | null> {
  const admin = createAdminSupabaseClient()
  const { data } = await admin.from('platform_admins').select('role').eq('user_id', userId).maybeSingle()
  return (data?.role as PlatformRole) ?? null
}

export async function hasQotanRole(userId: string, allowed: PlatformRole[]): Promise<boolean> {
  const role = await getPlatformRole(userId)
  return role !== null && allowed.includes(role)
}

export async function requireQotanAdmin(): Promise<PlatformContext | NextResponse> {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const role = await getPlatformRole(user.id)
  if (!role || !['qotan_owner','qotan_admin'].includes(role)) {
    logger.warn('Platform admin access denied', { userId: user.id })
    return NextResponse.json({ error: 'Forbidden: platform access required' }, { status: 403 })
  }
  return { userId: user.id, email: user.email ?? '', role }
}

export async function requireQotanOwner(): Promise<PlatformContext | NextResponse> {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const role = await getPlatformRole(user.id)
  if (role !== 'qotan_owner') {
    logger.warn('Platform owner access denied', { userId: user.id, role })
    return NextResponse.json({ error: 'Forbidden: owner access required' }, { status: 403 })
  }
  return { userId: user.id, email: user.email ?? '', role }
}

export function isPlatformContext(v: unknown): v is PlatformContext {
  return typeof v === 'object' && v !== null && 'userId' in (v as Record<string, unknown>) && 'role' in (v as Record<string, unknown>)
}

// For server components / layout — redirects to /auth/login or / if not authorized
export async function requireQotanAdminOrRedirect(): Promise<PlatformContext> {
  const user = await getCurrentUser()
  if (!user) redirect('/auth/login')
  const role = await getPlatformRole(user.id)
  if (!role || !['qotan_owner','qotan_admin'].includes(role)) redirect('/')
  return { userId: user.id, email: user.email ?? '', role }
}

export async function writePlatformAudit(actorId: string, actorEmail: string, action: string, opts: { targetType?: string; targetId?: string; businessId?: string; metadata?: Record<string, unknown> }) {
  try {
    const admin = createAdminSupabaseClient()
    await admin.from('platform_audit_logs').insert({
      actor_id: actorId,
      actor_email: actorEmail,
      action,
      target_type: opts.targetType ?? null,
      target_id: opts.targetId ?? null,
      business_id: opts.businessId ?? null,
      metadata: opts.metadata ?? {},
    })
  } catch (e) {
    logger.error('Platform audit log failed', { action, error: e instanceof Error ? e.message : String(e) })
  }
}
