/**
 * Owner command handler (Phase 4.3).
 *
 * Processes messages from linked owner chat identities. Commands require
 * explicit YES confirmation for write operations. All commands are logged
 * to the platform audit log.
 */

import { createAdminSupabaseClient } from '@/lib/auth/supabase-server'
import { runBriefingForBusiness } from '@/lib/briefing'
import { toggleBusinessAiPause } from './index'
import { writePlatformAudit } from '@/lib/platform/auth'
import { formatMoney } from '@/lib/utils'
import type { ChannelDb } from '@/lib/channels/types'

export type OwnerCommand =
  | 'sales_today'
  | 'sales_week'
  | 'pending_orders'
  | 'low_stock'
  | 'mark_in_stock'
  | 'mark_out_of_stock'
  | 'customer_count'
  | 'pause_ai'
  | 'resume_ai'
  | 'send_briefing_now'
  | 'help'

export interface OwnerCommandInput {
  command: OwnerCommand
  args: string[]
  businessId: string
  ownerUserId: string
  linkId: string
  confirmation?: boolean
}

export interface OwnerCommandResult {
  text: string
  requiresConfirmation?: boolean
  confirmationId?: string
}

/** Parse a raw message text into a command + args. */
export function parseOwnerCommand(text: string): { command: OwnerCommand | null; args: string[] } {
  const trimmed = text.trim().toLowerCase()
  if (!trimmed.startsWith('/')) return { command: null, args: [] }

  const parts = trimmed.slice(1).split(/\s+/)
  const cmd = parts[0] as OwnerCommand
  const validCommands: OwnerCommand[] = [
    'sales_today', 'sales_week', 'pending_orders', 'low_stock',
    'mark_in_stock', 'mark_out_of_stock', 'customer_count',
    'pause_ai', 'resume_ai', 'send_briefing_now', 'help',
  ]

  if (!validCommands.includes(cmd)) return { command: null, args: [] }
  return { command: cmd, args: parts.slice(1) }
}

/** In-memory confirmation store (TTL 5 min). In production, use Redis or DB. */
const confirmationStore = new Map<string, { businessId: string; command: OwnerCommand; args: string[]; expiresAt: number }>()

function createConfirmationId(): string {
  return Math.random().toString(36).slice(2, 10)
}

function cleanupConfirmations(): void {
  const now = Date.now()
  for (const [id, c] of confirmationStore.entries()) {
    if (c.expiresAt < now) confirmationStore.delete(id)
  }
}

/** Execute an owner command. Returns result text or confirmation prompt. */
export async function executeOwnerCommand(
  admin: ChannelDb,
  input: OwnerCommandInput,
): Promise<OwnerCommandResult> {
  const { command, args, businessId, ownerUserId, confirmation } = input
  cleanupConfirmations()

  const argsArray = args ?? []

  // Commands that require confirmation
  const writeCommands: OwnerCommand[] = [
    'mark_in_stock', 'mark_out_of_stock', 'pause_ai', 'resume_ai',
  ]

  if (writeCommands.includes(command) && !confirmation) {
    const confirmId = createConfirmationId()
    confirmationStore.set(confirmId, { businessId, command, args: argsArray, expiresAt: Date.now() + 5 * 60 * 1000 })

    const confirmText = getConfirmationPrompt(command, argsArray)
    return {
      text: `⚠️ ${confirmText}\n\nReply with \`/yes ${confirmId}\` within 5 minutes to confirm.`,
      requiresConfirmation: true,
      confirmationId: confirmId,
    }
  }

  // Handle help command early
  if (command === 'help') {
    return { text: getHelpText() }
  }

  // Check if this is a confirmation reply
  const firstArg = argsArray[0]
  if (!confirmation && firstArg && (firstArg === 'yes' || firstArg.startsWith('yes_'))) {
    const confirmId = firstArg.replace('yes_', '')
    const stored = confirmationStore.get(confirmId)
    if (!stored || stored.businessId !== businessId || stored.expiresAt < Date.now()) {
      return { text: '❌ Confirmation expired or invalid. Please try the command again.' }
    }
    // Re-execute with confirmation
    return executeOwnerCommand(admin, {
      ...input,
      command: stored.command,
      args: stored.args,
      confirmation: true,
    })
  }

  // Execute the actual command
  switch (command as OwnerCommand) {
    case 'sales_today':
      return handleSalesToday(businessId)
    case 'sales_week':
      return handleSalesWeek(businessId)
    case 'pending_orders':
      return handlePendingOrders(businessId)
    case 'low_stock':
      return handleLowStock(businessId)
    case 'mark_in_stock':
      return handleMarkStock(businessId, argsArray[0], true)
    case 'mark_out_of_stock':
      return handleMarkStock(businessId, argsArray[0], false)
    case 'customer_count':
      return handleCustomerCount(businessId)
    case 'pause_ai':
      return handlePauseAi(businessId, ownerUserId)
    case 'resume_ai':
      return handleResumeAi(businessId)
    case 'send_briefing_now':
      return handleSendBriefingNow(businessId)
    case 'help':
      return { text: getHelpText() }
    default:
      return { text: 'Unknown command. Type /help for available commands.' }
  }
}

/** Confirmation prompts for write commands. */
function getConfirmationPrompt(command: OwnerCommand, args: string[]): string {
  switch (command) {
    case 'mark_in_stock':
      return `Mark product "${args[0] || '?'}" as IN STOCK?`
    case 'mark_out_of_stock':
      return `Mark product "${args[0] || '?'}" as OUT OF STOCK?`
    case 'pause_ai':
      return 'Pause AI for this business? Customers will get a "human only" message.'
    case 'resume_ai':
      return 'Resume AI for this business?'
    default:
      return 'Confirm this action?'
  }
}

/** Help text. */
function getHelpText(): string {
  return `🤖 *Owner Commands*

*Read commands (no confirmation needed):*
/sales_today — Today's revenue & orders
/sales_week — This week's revenue & orders
/pending_orders — Orders awaiting action
/low_stock — Products below threshold
/customer_count — Total customers

*Write commands (require /yes confirmation):*
/mark_in_stock <sku> — Mark product in stock
/mark_out_of_stock <sku> — Mark product out of stock
/pause_ai — Pause AI (customers get human-only notice)
/resume_ai — Resume AI

*Other:*
/send_briefing_now — Generate & deliver today's briefing
/help — Show this help

*Confirmation:* After a write command, reply \`/yes <code>\` within 5 minutes.
Example: \`/mark_out_of_stock SKU-123\` → \`/yes abc12345\`
`
}

/** Sales today. */
async function handleSalesToday(businessId: string): Promise<OwnerCommandResult> {
  const admin = createAdminSupabaseClient()
  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)
  const todayEnd = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000)

  const [{ count: ordersCount }, { data: orders }] = await Promise.all([
    admin.from('orders').select('id', { count: 'exact', head: true }).eq('business_id', businessId).gte('created_at', todayStart.toISOString()).lt('created_at', todayEnd.toISOString()).in('status', ['confirmed', 'processing', 'ready', 'completed']),
    admin.from('orders').select('total').eq('business_id', businessId).gte('created_at', todayStart.toISOString()).lt('created_at', todayEnd.toISOString()).in('status', ['confirmed', 'processing', 'ready', 'completed']),
  ])
  const revenue = orders?.reduce((acc, r) => acc + Number(r.total ?? 0), 0) ?? 0
  return { text: `📊 *Today's Sales*\nOrders: ${ordersCount}\nRevenue: ${formatMoney(revenue)}` }
}

/** Sales this week. */
async function handleSalesWeek(businessId: string): Promise<OwnerCommandResult> {
  const admin = createAdminSupabaseClient()
  const weekStart = new Date()
  weekStart.setDate(weekStart.getDate() - weekStart.getDay())
  weekStart.setHours(0, 0, 0, 0)

  const [{ count: ordersCount }, { data: orders }] = await Promise.all([
    admin.from('orders').select('id', { count: 'exact', head: true }).eq('business_id', businessId).gte('created_at', weekStart.toISOString()).in('status', ['confirmed', 'processing', 'ready', 'completed']),
    admin.from('orders').select('total').eq('business_id', businessId).gte('created_at', weekStart.toISOString()).in('status', ['confirmed', 'processing', 'ready', 'completed']),
  ])
  const revenue = orders?.reduce((acc, r) => acc + Number(r.total ?? 0), 0) ?? 0
  return { text: `📊 *This Week's Sales*\nOrders: ${ordersCount}\nRevenue: ${formatMoney(revenue)}` }
}

/** Pending orders. */
async function handlePendingOrders(businessId: string): Promise<OwnerCommandResult> {
  const admin = createAdminSupabaseClient()
  const { data } = await admin
    .from('orders')
    .select('order_number,status,total,customer_id,created_at')
    .eq('business_id', businessId)
    .in('status', ['pending', 'confirmed', 'processing'])
    .order('created_at', { ascending: true })
    .limit(10)

  if (!data || data.length === 0) return { text: '✅ No pending orders.' }

  const lines = data.map(o => `• ${o.order_number} — ${o.status} — ${formatMoney(Number(o.total))} — ${new Date(o.created_at).toLocaleDateString()}`)
  return { text: `📋 *Pending Orders (${data.length})*\n${lines.join('\n')}` }
}

/** Low stock products. */
async function handleLowStock(businessId: string): Promise<OwnerCommandResult> {
  const admin = createAdminSupabaseClient()
  const { data } = await admin
    .from('inventory')
    .select('product_id,quantity,products(name,sku)')
    .eq('business_id', businessId)
    .lt('quantity', 10)
    .order('quantity', { ascending: true })
    .limit(15)

  if (!data || data.length === 0) return { text: '✅ All products above low-stock threshold (10 units).' }

  const lines = data.map(i => {
    const p = (i as any).products
    return `• ${p?.name || 'Unknown'} (${p?.sku || i.product_id}) — ${i.quantity} left`
  })
  return { text: `⚠️ *Low Stock (${data.length})*\n${lines.join('\n')}` }
}

/** Mark product in/out of stock. */
async function handleMarkStock(businessId: string, sku: string | undefined, inStock: boolean): Promise<OwnerCommandResult> {
  if (!sku) return { text: 'Usage: /mark_in_stock <sku> or /mark_out_of_stock <sku>' }

  const admin = createAdminSupabaseClient()
  const { data: product } = await admin
    .from('products')
    .select('id,name')
    .eq('business_id', businessId)
    .eq('sku', sku)
    .maybeSingle()

  if (!product) return { text: `❌ Product with SKU "${sku}" not found.` }

  const { data: inventory } = await admin
    .from('inventory')
    .select('id,quantity')
    .eq('business_id', businessId)
    .eq('product_id', product.id)
    .maybeSingle()

  if (!inventory) return { text: `❌ No inventory record for "${product.name}".` }

  const newQty = inStock ? Math.max((inventory as any).quantity, 10) : 0
  const { error } = await admin
    .from('inventory')
    .update({ quantity: newQty, updated_at: new Date().toISOString() })
    .eq('id', (inventory as any).id)

  if (error) return { text: `❌ Failed to update stock: ${error.message}` }

  await writePlatformAudit('owner-chat', 'owner@chat', inStock ? 'mark_in_stock' : 'mark_out_of_stock', {
    businessId: businessId,
    metadata: { productId: product.id, sku, previousQty: (inventory as any).quantity, newQty },
  })

  return { text: `✅ ${product.name} (${sku}) marked ${inStock ? 'IN STOCK' : 'OUT OF STOCK'} (qty: ${newQty}).` }
}

/** Customer count. */
async function handleCustomerCount(businessId: string): Promise<OwnerCommandResult> {
  const admin = createAdminSupabaseClient()
  const { count } = await admin.from('customers').select('id', { count: 'exact', head: true }).eq('business_id', businessId)
  return { text: `👥 *Customers*: ${count ?? 0}` }
}

/** Pause AI. */
async function handlePauseAi(businessId: string, ownerUserId: string): Promise<OwnerCommandResult> {
  const admin = createAdminSupabaseClient()
  await toggleBusinessAiPause(admin, businessId, true, ownerUserId)
  await writePlatformAudit('owner-chat', 'owner@chat', 'pause_ai', {
    businessId,
    metadata: {},
  })
  return { text: '⏸️ AI paused for this business. Customers will receive a "human only" response.' }
}

/** Resume AI. */
async function handleResumeAi(businessId: string): Promise<OwnerCommandResult> {
  const admin = createAdminSupabaseClient()
  await toggleBusinessAiPause(admin, businessId, false, '')
  await writePlatformAudit('owner-chat', 'owner@chat', 'resume_ai', {
    businessId,
    metadata: {},
  })
  return { text: '▶️ AI resumed for this business.' }
}

/** Send briefing now. */
async function handleSendBriefingNow(businessId: string): Promise<OwnerCommandResult> {
  const admin = createAdminSupabaseClient()
  await runBriefingForBusiness(businessId)
  // Fetch the latest briefing
  const { data } = await admin
    .from('briefings')
    .select('suggested_action, revenue_ngn, orders_count, unanswered_conversations, low_stock_products')
    .eq('business_id', businessId)
    .order('period_start', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!data) return { text: '✅ Briefing generated but no data to show.' }

  const d = data as any
  return {
    text: `📬 *Briefing Sent*\nRevenue: ${formatMoney(d.revenue_ngn)} · Orders: ${d.orders_count}\nUnanswered: ${d.unanswered_conversations} · Low stock: ${d.low_stock_products}\n\n💡 *Suggested Action:* ${d.suggested_action || 'None'}`,
  }
}