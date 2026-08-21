/**
 * Phase 9 — Automation notifications helper.
 *
 * Thin convenience layer over the automation_notifications table.
 * Used by the dispatch loop to create in-app staff notifications
 * when the notify_staff or send_message actions are executed.
 *
 * The actual write is done inside executeActions — this module
 * provides read helpers for the API layer (Phase 9C).
 */

import type { SupabaseClient } from '@supabase/supabase-js'

export interface AutomationNotification {
  id: string
  business_id: string
  rule_id: string | null
  run_id: string | null
  title: string
  message: string
  read: boolean
  created_at: string
}

/**
 * Fetch the most recent notifications for a business, newest first.
 */
export async function getAutomationNotifications(
  supabase: SupabaseClient,
  businessId: string,
  opts: { limit?: number; unreadOnly?: boolean } = {},
): Promise<AutomationNotification[]> {
  const limit = Math.min(opts.limit ?? 50, 100)
  let query = supabase
    .from('automation_notifications')
    .select('*')
    .eq('business_id', businessId)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (opts.unreadOnly) {
    query = query.eq('read', false)
  }

  const { data, error } = await query
  if (error) {
    // Fail-open: return empty list on read failure
    return []
  }
  return (data as AutomationNotification[]) ?? []
}

/**
 * Count unread notifications for a business.
 */
export async function countUnreadNotifications(
  supabase: SupabaseClient,
  businessId: string,
): Promise<number> {
  const { count, error } = await supabase
    .from('automation_notifications')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .eq('read', false)

  if (error) return 0
  return count ?? 0
}

/**
 * Mark notifications as read. Only updates unread rows owned by the business.
 */
export async function markNotificationsRead(
  supabase: SupabaseClient,
  businessId: string,
  notificationIds: string[],
): Promise<void> {
  if (notificationIds.length === 0) return
  await supabase
    .from('automation_notifications')
    .update({ read: true })
    .eq('business_id', businessId)
    .in('id', notificationIds)
    .eq('read', false)
}

/**
 * Mark ALL notifications for a business as read.
 */
export async function markAllNotificationsRead(
  supabase: SupabaseClient,
  businessId: string,
): Promise<void> {
  await supabase
    .from('automation_notifications')
    .update({ read: true })
    .eq('business_id', businessId)
    .eq('read', false)
}
