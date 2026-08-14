/**
 * Route protection utilities for enforcing authentication and authorization.
 */

import { NextResponse } from 'next/server'

import { getCurrentUser } from '@/lib/auth/supabase-server'
import { getUserBusinessMembership } from '@/lib/auth/tenant'
import { logger } from '@/lib/logger'

export interface ProtectedRouteContext {
  userId: string
  userEmail: string
  businessId?: string
  role?: string
}

/**
 * Protect an API route by requiring authentication.
 * Returns the user context if authenticated, or a 401 response.
 */
export async function requireAuth(): Promise<ProtectedRouteContext | NextResponse> {
  try {
    const user = await getCurrentUser()

    if (!user) {
      logger.warn('Unauthorized access attempt - no user')
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    return {
      userId: user.id,
      userEmail: user.email || '',
    }
  } catch (err) {
    logger.error('Auth check error', { error: err instanceof Error ? err.message : 'Unknown' })
    return NextResponse.json({ error: 'Unable to verify authentication' }, { status: 500 })
  }
}

/**
 * Protect an API route by requiring authentication and business membership.
 * Returns the user and business context if authorized, or an error response.
 */
export async function requireBusinessAccess(businessId: string): Promise<ProtectedRouteContext | NextResponse> {
  try {
    const user = await getCurrentUser()

    if (!user) {
      logger.warn('Unauthorized access attempt - no user', { businessId })
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const membership = await getUserBusinessMembership(user.id, businessId)

    if (!membership) {
      logger.warn('Forbidden access attempt', { userId: user.id, businessId })
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    return {
      userId: user.id,
      userEmail: user.email || '',
      businessId,
      role: membership.role,
    }
  } catch (err) {
    logger.error('Business access check error', { error: err instanceof Error ? err.message : 'Unknown', businessId })
    return NextResponse.json({ error: 'Unable to verify access' }, { status: 500 })
  }
}

/**
 * Protect an API route by requiring authentication and manager membership
 * (owner or admin). Used for settings that only managers may change.
 */
export async function requireBusinessManagerAccess(businessId: string): Promise<ProtectedRouteContext | NextResponse> {
  const result = await requireBusinessAccess(businessId)
  if (!isProtectedContext(result)) {
    return result
  }
  if (result.role !== 'owner' && result.role !== 'admin') {
    logger.warn('Manager-only access denied', { userId: result.userId, businessId, role: result.role })
    return NextResponse.json({ error: 'Manager access required' }, { status: 403 })
  }
  return result
}

/**
 * Type guard to check if the result is a ProtectedRouteContext.
 */
export function isProtectedContext(value: any): value is ProtectedRouteContext {
  return value && typeof value === 'object' && 'userId' in value && 'userEmail' in value
}
