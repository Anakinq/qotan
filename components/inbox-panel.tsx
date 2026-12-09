'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  AlertTriangle,
  Bot,
  CheckCheck,
  CornerUpLeft,
  Loader2,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Shield,
} from 'lucide-react'

import { AiChatPanel } from '@/components/ai-chat-panel'
import type { BusinessRole } from '@/lib/types/database'

type ChannelType = 'web' | 'telegram' | 'whatsapp' | 'instagram' | 'facebook' | 'x' | 'tiktok' | 'email' | 'whapi'
type DeliveryStatus = 'pending' | 'sent' | 'failed'
type ConversationStatus = 'open' | 'closed' | 'waiting_for_customer' | 'waiting_for_business' | 'escalated' | 'resolved'

interface InboxContact {
  displayName: string | null
  customerName: string | null
  customerId: string | null
}

interface InboxLatestMessage {
  text: string | null
  direction: 'inbound' | 'outbound'
  createdAt: string
  deliveryStatus: DeliveryStatus | null
}

interface InboxConversationListItem {
  conversationId: string
  channel: ChannelType
  status: string
  title: string | null
  contact: InboxContact
  assignedTo: string | null
  assignedAt: string | null
  unread: boolean
  unreadCount: number
  messageCount: number
  latestMessage: InboxLatestMessage | null
  lastActivityAt: string
}

interface InboxMessage {
  messageId: string
  conversationId: string
  direction: 'inbound' | 'outbound'
  source: 'channel' | 'assistant' | 'operator'
  text: string | null
  messageType: string
  createdAt: string
  sender: string | null
  deliveryStatus: DeliveryStatus | null
  deliveryError: string | null
}

interface InboxChannelState {
  connectionStatus: string
  healthStatus: string
  inboundEnabled: boolean
  outboundEnabled: boolean
  connectedAt: string | null
}

interface InboxConversationDetail {
  conversationId: string
  channel: ChannelType
  status: string
  title: string | null
  assignedTo: string | null
  assignedAt: string | null
  createdAt: string
  updatedAt: string
  contact: InboxContact
  channelState: InboxChannelState
  unread: boolean
  unreadCount: number
  messages: InboxMessage[]
}

const CHANNEL_LABELS: Record<ChannelType, string> = {
  web: 'Web',
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  facebook: 'Facebook',
  x: 'X',
  tiktok: 'TikTok',
  email: 'Email',
  whapi: 'WhatsApp (Whapi)',
}

const DELIVERY_STATUS_LABEL: Record<DeliveryStatus, string> = {
  pending: 'Sending',
  sent: 'Sent',
  failed: 'Delivery failed',
}

const DELIVERY_STATUS_STYLE: Record<DeliveryStatus, string> = {
  pending: 'bg-warning/12 text-warning border-warning/30',
  sent: 'bg-success/12 text-success border-success/30',
  failed: 'bg-destructive/10 text-destructive border-destructive/35',
}

const CONNECTION_STATUS_STYLE: Record<string, string> = {
  connected: 'bg-success/12 text-success border-success/30',
  disconnected: 'bg-muted text-foreground/75 border-border',
  error: 'bg-destructive/10 text-destructive border-destructive/35',
  configuring: 'bg-warning/12 text-warning border-warning/30',
  disconnecting: 'bg-muted text-foreground/75 border-border',
}

const STATUS_LABELS: Record<ConversationStatus, string> = {
  open: 'Open',
  closed: 'Closed',
  waiting_for_customer: 'Waiting for customer',
  waiting_for_business: 'Waiting for business',
  escalated: 'Escalated',
  resolved: 'Resolved',
}

const STATUS_STYLE: Record<ConversationStatus, string> = {
  open: 'bg-success/12 text-success border-success/30',
  closed: 'bg-muted text-foreground/75 border-border',
  waiting_for_customer: 'bg-warning/12 text-warning border-warning/30',
  waiting_for_business: 'bg-primary/12 text-primary border-primary/30',
  escalated: 'bg-destructive/10 text-destructive border-destructive/35',
  resolved: 'bg-success/12 text-success border-success/30',
}

const STATUS_OPTIONS: ConversationStatus[] = [
  'open',
  'waiting_for_customer',
  'waiting_for_business',
  'escalated',
  'resolved',
  'closed',
]

async function jsonFetch(url: string, init?: Parameters<typeof fetch>[1]) {
  const response = await fetch(url, init)
  const data = await response.json().catch(() => ({}))
  return { ok: response.ok, status: response.status, data }
}

function formatTime(value: string): string {
  const date = new Date(value)
  const today = new Date()
  const sameDay = date.toDateString() === today.toDateString()
  return sameDay
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}

export function InboxPanel({ businessId, role, userId }: { businessId: string; role: BusinessRole; userId: string }) {
  const isManager = role === 'owner' || role === 'admin'

  const [mode, setMode] = useState<'inbox' | 'ai'>('inbox')

  const [items, setItems] = useState<InboxConversationListItem[]>([])
  const [total, setTotal] = useState(0)
  const [listError, setListError] = useState<string | null>(null)
  const [listLoading, setListLoading] = useState(false)

  const [channel, setChannel] = useState<ChannelType | 'all'>('all')
  const [statusFilter, setStatusFilter] = useState<ConversationStatus | 'all'>('all')
  const [unread, setUnread] = useState<'all' | 'unread' | 'read'>('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const pageSize = 25

  const [detail, setDetail] = useState<InboxConversationDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)

  const [statusUpdating, setStatusUpdating] = useState(false)
  const [handoverLoading, setHandoverLoading] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const threadRef = useRef<HTMLDivElement>(null)
  const clientMessageIdRef = useRef<string>(crypto.randomUUID())

  const loadList = useCallback(async () => {
    setListLoading(true)
    setListError(null)
    const query = new URLSearchParams({ businessId, page: String(page), pageSize: String(pageSize) })
    if (channel !== 'all') query.set('channel', channel)
    if (statusFilter !== 'all') query.set('status', statusFilter)
    if (unread !== 'all') query.set('unread', String(unread === 'unread'))
    if (search.trim()) query.set('search', search.trim())
    const { ok, data } = await jsonFetch(`/api/business/channels/conversations?${query.toString()}`)
    setListLoading(false)
    if (ok) {
      setItems(data.data?.items ?? [])
      setTotal(data.data?.total ?? 0)
      setAnnouncement(`${data.data?.total ?? 0} conversations found.`)
    } else {
      setListError(data.error ?? 'Unable to load conversations')
    }
  }, [businessId, channel, statusFilter, unread, search, page])

  useEffect(() => {
    loadList()
  }, [loadList])

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight })
  }, [detail?.messages.length])

  async function openConversation(conversationId: string) {
    setDetailLoading(true)
    setSendError(null)
    setActionError(null)
    const { ok, data } = await jsonFetch(
      `/api/business/channels/conversations/${conversationId}?businessId=${businessId}`,
    )
    if (ok) {
      setDetail(data.data)
      setAnnouncement(`Opened conversation with ${data.data?.contact?.displayName || data.data?.contact?.customerName || 'unknown contact'}.`)
      if (data.data?.unread) {
        await jsonFetch(`/api/business/channels/conversations/${conversationId}/read?businessId=${businessId}`, {
          method: 'POST',
        })
        loadList()
      }
    } else {
      setListError(data.error ?? 'Unable to open conversation')
    }
    setDetailLoading(false)
  }

  async function markUnread() {
    if (!detail) return
    const { ok, data } = await jsonFetch(`/api/business/channels/conversations/${detail.conversationId}/unread?businessId=${businessId}`, {
      method: 'POST',
    })
    if (!ok) {
      setActionError(data.error ?? 'Unable to mark conversation unread')
      return
    }
    setDetail({ ...detail, unread: true, unreadCount: detail.messages.filter((m) => m.direction === 'inbound').length })
    setAnnouncement('Conversation marked unread.')
    loadList()
  }

  async function sendMessage(event: FormEvent) {
    event.preventDefault()
    const text = draft.trim()
    if (!text || sending || !detail) return
    setSending(true)
    setSendError(null)
    const { ok, data } = await jsonFetch(
      `/api/business/channels/conversations/${detail.conversationId}/messages?businessId=${businessId}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, clientMessageId: clientMessageIdRef.current }),
      },
    )
    setSending(false)
    if (ok) {
      clientMessageIdRef.current = crypto.randomUUID()
      setDraft('')
      setAnnouncement('Message sent.')
      const refreshed = await jsonFetch(
        `/api/business/channels/conversations/${detail.conversationId}?businessId=${businessId}`,
      )
      if (refreshed.ok) setDetail((current) => (current ? refreshed.data : current))
      loadList()
    } else {
      setSendError(data.error ?? 'Unable to send message')
    }
  }

  async function changeStatus(newStatus: ConversationStatus) {
    if (!detail || statusUpdating) return
    setStatusUpdating(true)
    setActionError(null)
    const { ok, data } = await jsonFetch(
      `/api/ai/conversations/${detail.conversationId}?businessId=${businessId}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      },
    )
    setStatusUpdating(false)
    if (ok) {
      setDetail((current) => current ? { ...current, status: newStatus } : current)
      setAnnouncement(`Conversation status changed to ${STATUS_LABELS[newStatus]}.`)
      setItems((current) =>
        current.map((item) =>
          item.conversationId === detail.conversationId ? { ...item, status: newStatus } : item,
        ),
      )
    } else {
      setActionError(data.error ?? 'Unable to change status')
    }
  }

  // Phase 14: Take over — atomic assign + escalate (pauses AI)
  async function takeOver() {
    if (!detail || handoverLoading) return
    setHandoverLoading(true)
    setActionError(null)
    const { ok, data } = await jsonFetch(
      `/api/ai/conversations/${detail.conversationId}/handover?businessId=${businessId}`,
      { method: 'POST' },
    )
    setHandoverLoading(false)
    if (ok) {
      // Refresh conversation detail
      const refreshed = await jsonFetch(
        `/api/business/channels/conversations/${detail.conversationId}?businessId=${businessId}`,
      )
      if (refreshed.ok) setDetail((current) => (current ? refreshed.data.data : current))
      setAnnouncement('Conversation taken over by your team.')
      loadList()
    } else {
      setActionError(data.error ?? 'Unable to take over conversation')
    }
  }

  // Phase 14: Hand back — unassign + un-escalate (resumes AI)
  async function handBack() {
    if (!detail || handoverLoading) return
    setHandoverLoading(true)
    setActionError(null)
    const { ok, data } = await jsonFetch(
      `/api/ai/conversations/${detail.conversationId}/handback?businessId=${businessId}`,
      { method: 'POST' },
    )
    setHandoverLoading(false)
    if (ok) {
      const refreshed = await jsonFetch(
        `/api/business/channels/conversations/${detail.conversationId}?businessId=${businessId}`,
      )
      if (refreshed.ok) setDetail((current) => (current ? refreshed.data.data : current))
      setAnnouncement('Conversation handed back to the AI assistant.')
      loadList()
    } else {
      setActionError(data.error ?? 'Unable to hand back conversation')
    }
  }

  const composerDisabledReason = useMemo(() => {
    if (!detail) return null
    if (detail.channel === 'web') return 'This is a web conversation — use the AI console instead.'
    const state = detail.channelState
    if (state.connectionStatus !== 'connected') return `This channel is not connected (${state.connectionStatus}).`
    if (state.healthStatus === 'error') return 'This channel is in an error state.'
    if (!state.outboundEnabled) return 'Outbound messaging is disabled for this channel.'
    return null
  }, [detail])

  if (mode === 'ai') {
    return (
      <div>
        <InboxModeHeader mode={mode} onModeChange={setMode} />
        <AiChatPanel businessId={businessId} role={role} />
      </div>
    )
  }

  return (
    <section>
      <InboxModeHeader mode={mode} onModeChange={setMode} />

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/80" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setPage(1)
            }}
            aria-label="Search conversations"
            placeholder="Search conversations…"
            className="w-full rounded-lg border border-input bg-card py-2 pl-9 pr-3 text-xs outline-none focus:border-ring sm:w-56"
          />
        </div>
        <select
          value={channel}
          onChange={(e) => {
            setChannel(e.target.value as ChannelType | 'all')
            setPage(1)
          }}
          aria-label="Filter by channel"
          className="rounded-lg border border-input bg-card px-3 py-2 text-xs outline-none focus:border-ring"
        >
          <option value="all">All channels</option>
          {Object.entries(CHANNEL_LABELS)
            .filter(([key]) => key !== 'web')
            .map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as ConversationStatus | 'all')
            setPage(1)
          }}
          aria-label="Filter by conversation status"
          className="rounded-lg border border-input bg-card px-3 py-2 text-xs outline-none focus:border-ring"
        >
          <option value="all">All statuses</option>
          {STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <select
          value={unread}
          onChange={(e) => {
            setUnread(e.target.value as 'all' | 'unread' | 'read')
            setPage(1)
          }}
          aria-label="Filter by read status"
          className="rounded-lg border border-input bg-card px-3 py-2 text-xs outline-none focus:border-ring"
        >
          <option value="all">All conversations</option>
          <option value="unread">Unread only</option>
          <option value="read">Read only</option>
        </select>
        <button
          onClick={loadList}
          disabled={listLoading}
          aria-label="Refresh conversations"
          aria-busy={listLoading}
          className="ml-auto grid size-9 place-items-center rounded-lg border border-input bg-card text-foreground/75 hover:bg-muted/60 disabled:opacity-50"
          title="Refresh"
        >
          <RefreshCw className={`size-3.5 ${listLoading ? 'animate-spin' : ''}`} />
        </button>
        <span className="sr-only" role="status" aria-live="polite">
          {listLoading ? 'Refreshing conversations…' : ''}
        </span>
      </div>

      {listError && <div role="alert" className="mb-5 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{listError}</div>}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>

      <div className="grid min-w-0 gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
        <div className="flex min-w-0 max-h-[60vh] flex-col overflow-hidden rounded-xl border border-border bg-card lg:max-h-[640px]" role="region" aria-label="Conversation list">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <h3 className="text-xs font-semibold">Conversations</h3>
            <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground/75">{total}</span>
          </div>
          <div className="flex-1 overflow-y-auto">
            {listLoading && items.length === 0 ? (
              <p role="status" aria-live="polite" className="p-4 text-xs text-muted-foreground/80">Loading conversations…</p>
            ) : items.length === 0 ? (
              <p className="p-4 text-xs leading-5 text-muted-foreground/80">
                No conversations yet. When customers message your connected channels, they appear here.
              </p>
            ) : (
              items.map((item) => (
                <button
                  key={item.conversationId}
                  onClick={() => openConversation(item.conversationId)}
                  aria-label={`${item.contact.displayName || item.contact.customerName || 'Unknown contact'}, ${STATUS_LABELS[item.status as ConversationStatus] ?? item.status}${item.unread ? `, ${item.unreadCount} unread messages` : ''}${item.latestMessage?.text ? `, latest message: ${item.latestMessage.text}` : ''}`}
                  aria-current={detail?.conversationId === item.conversationId ? 'true' : undefined}
                  className={`flex w-full items-start gap-3 border-b border-border px-4 py-3 text-left transition-colors ${
                    detail?.conversationId === item.conversationId ? 'bg-primary/12' : 'hover:bg-muted/60'
                  }`}
                >
                  <div className="relative grid size-9 shrink-0 place-items-center rounded-full bg-primary/12 text-[11px] font-bold text-primary">
                    {initials(item.contact.displayName || item.contact.customerName || item.channel)}
                    {item.unread && <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-white bg-destructive" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className={`truncate text-xs ${item.unread ? 'font-semibold text-foreground' : 'font-medium text-foreground/75'}`}>
                        {item.contact.displayName || item.contact.customerName || 'Unknown contact'}
                      </p>
                      <span className="rounded border border-border px-1 py-0.5 text-[10px] font-medium uppercase text-muted-foreground/80">
                        {CHANNEL_LABELS[item.channel] ?? item.channel}
                      </span>
                    </div>
                    <p className={`mt-0.5 truncate text-[11px] ${item.unread ? 'text-foreground' : 'text-muted-foreground/80'}`}>
                      {item.latestMessage?.text ?? (item.title || 'No messages yet')}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground/80">
                      {item.status === 'escalated' && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-destructive/10 px-1.5 py-0.5 text-[10px] font-semibold text-destructive">
                          <AlertTriangle className="size-2.5" />
                          Escalated
                        </span>
                      )}
                      <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${STATUS_STYLE[item.status as ConversationStatus] ?? 'bg-muted text-foreground/75 border-border'}`}>
                        {STATUS_LABELS[item.status as ConversationStatus] ?? item.status}
                      </span>
                      <span>{formatTime(item.lastActivityAt)}</span>
                      {item.latestMessage?.deliveryStatus && item.latestMessage.direction === 'outbound' && (
                        <span className={`rounded-full border px-1.5 py-0.5 ${DELIVERY_STATUS_STYLE[item.latestMessage.deliveryStatus]}`}>
                          {DELIVERY_STATUS_LABEL[item.latestMessage.deliveryStatus]}
                        </span>
                      )}
                      {item.unread && <span className="font-semibold text-destructive">{item.unreadCount} new</span>}
                      {item.assignedTo && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/12 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                          <Shield className="size-2.5" />
                          Assigned
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
          {total > pageSize && (
            <div className="flex items-center justify-between border-t border-border px-4 py-2.5">
              <button
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={page === 1}
                className="text-[11px] font-semibold text-primary disabled:text-muted-foreground/60"
              >
                Previous
              </button>
              <span className="text-[11px] text-muted-foreground/80">
                Page {page} of {Math.max(1, Math.ceil(total / pageSize))}
              </span>
              <button
                onClick={() => setPage((current) => current + 1)}
                disabled={page * pageSize >= total}
                className="text-[11px] font-semibold text-primary disabled:text-muted-foreground/60"
              >
                Next
              </button>
            </div>
          )}
        </div>

        <div className="flex min-h-[420px] min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card lg:min-h-[560px]" role="region" aria-label="Selected conversation">
          {detailLoading ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground/80" role="status" aria-live="polite">
              <Loader2 className="size-4 animate-spin" /> Loading conversation…
            </div>
          ) : !detail ? (
            <div className="flex flex-1 flex-col items-center justify-center text-center">
              <MessageSquare className="size-8 text-muted-foreground/45" />
              <p className="mt-3 max-w-xs text-xs leading-5 text-muted-foreground/80">
                Select a conversation to read the full thread, see delivery status, and reply to your customers.
              </p>
            </div>
          ) : (
            <>
              <div className="border-b border-border px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">
                      {detail.contact.displayName || detail.contact.customerName || 'Unknown contact'}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground/80">
                      <span className="rounded border border-border px-1.5 py-0.5 text-[11px] font-medium uppercase">
                        {CHANNEL_LABELS[detail.channel] ?? detail.channel}
                      </span>
                      <span className={`rounded-full border px-1.5 py-0.5 ${CONNECTION_STATUS_STYLE[detail.channelState.connectionStatus] ?? CONNECTION_STATUS_STYLE.disconnected}`}>
                        {detail.channelState.connectionStatus}
                      </span>
                      <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_STYLE[detail.status as ConversationStatus] ?? 'bg-muted text-foreground/75 border-border'}`}>
                        {STATUS_LABELS[detail.status as ConversationStatus] ?? detail.status}
                      </span>
                      {detail.assignedTo && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/12 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                          <Shield className="size-2.5" />
                          Assigned to staff
                        </span>
                      )}
                      {detail.title && <span className="truncate">{detail.title}</span>}
                    </div>
                  </div>
                  {isManager && (
                    <div className="flex flex-wrap items-center gap-2">
                      {detail.status === 'escalated' && detail.assignedTo === userId ? (
                        <button
                          onClick={handBack}
                          disabled={handoverLoading}
                          aria-busy={handoverLoading}
                          className="flex items-center gap-1.5 rounded-lg border border-success/30 bg-success/12 px-3 py-1.5 text-[11px] font-semibold text-success hover:bg-success/18 disabled:opacity-50"
                          title="Hand back to AI"
                        >
                          <Bot className="size-3.5" />
                          {handoverLoading ? 'Returning…' : 'Hand back to AI'}
                        </button>
                      ) : detail.status !== 'escalated' ? (
                        <button
                          onClick={takeOver}
                          disabled={handoverLoading}
                          aria-busy={handoverLoading}
                          className="flex items-center gap-1.5 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-1.5 text-[11px] font-semibold text-destructive hover:bg-destructive/22 disabled:opacity-50"
                          title="Take over conversation"
                        >
                          <Shield className="size-3.5" />
                          {handoverLoading ? 'Taking over…' : 'Take over'}
                        </button>
                      ) : null}
                      <button
                        onClick={markUnread}
                        aria-label={`Mark conversation with ${detail.contact.displayName || detail.contact.customerName || 'unknown contact'} as unread`}
                        className="flex items-center gap-1.5 rounded-lg border border-input px-3 py-1.5 text-[11px] font-semibold text-foreground/75 hover:bg-muted/60"
                      >
                        <CornerUpLeft className="size-3.5" />
                        Mark unread
                      </button>
                    </div>
                  )}
                </div>
                {isManager && (
                  <div className="mt-3 flex items-center gap-2">
                    <label htmlFor="conversation-status" className="text-[11px] font-medium text-muted-foreground/80">Status:</label>
                    <select
                      id="conversation-status"
                      value={detail.status}
                      onChange={(e) => changeStatus(e.target.value as ConversationStatus)}
                      disabled={statusUpdating}
                      aria-busy={statusUpdating}
                      className="rounded-lg border border-input bg-card px-2 py-1 text-[11px] outline-none focus:border-ring disabled:opacity-50"
                    >
                      {STATUS_OPTIONS.map((s) => (
                        <option key={s} value={s}>
                          {STATUS_LABELS[s]}
                        </option>
                      ))}
                    </select>
                    {statusUpdating && <span role="status" className="sr-only">Updating conversation status…</span>}
                    <span className="text-[11px] text-muted-foreground/80">
                      {detail.assignedAt ? `Assigned ${formatTime(detail.assignedAt)}` : 'Unassigned'}
                    </span>
                  </div>
                )}
                {actionError && (
                  <div role="alert" className="mt-3 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">{actionError}</div>
                )}
              </div>

              <div ref={threadRef} role="log" aria-label="Conversation messages" aria-live="polite" aria-relevant="additions text" className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-5">
                {detail.messages.length === 0 && (
                  <p className="text-xs text-muted-foreground/80">No messages in this conversation yet.</p>
                )}
                {detail.messages.map((message) => (
                  <div key={message.messageId} className={`flex ${message.direction === 'outbound' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[75%] min-w-0 break-words rounded-xl px-3.5 py-2.5 text-xs leading-5 ${
                      message.direction === 'outbound' ? 'bg-primary text-white' : 'bg-muted text-foreground'
                    }`}>
                      <p className="whitespace-pre-wrap">{message.text}</p>
                      <div className="mt-1.5 flex items-center justify-end gap-2 text-[11px]">
                        <span className={message.direction === 'outbound' ? 'text-primary/70' : 'text-muted-foreground/80'}>
                          {message.sender || (message.source === 'operator' ? 'Your team' : message.source === 'assistant' ? 'AI assistant' : null) || ''} · {formatTime(message.createdAt)}
                        </span>
                        {message.direction === 'outbound' && message.deliveryStatus && (
                          <span className={message.direction === 'outbound' ? 'text-primary/70' : 'text-muted-foreground/80'}>
                            <CheckCheck className="inline size-3" /> {DELIVERY_STATUS_LABEL[message.deliveryStatus]}
                          </span>
                        )}
                      </div>
                      {message.deliveryError && (
                        <div role="alert" className="mt-2 rounded-lg bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
                          {message.deliveryError}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {sendError && (
                <div role="alert" className="mx-5 mb-3 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{sendError}</div>
              )}

              <form
                onSubmit={sendMessage}
                className="border-t border-border px-5 py-4"
              >
                {composerDisabledReason && (
                  <p className="mb-3 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-[11px] text-destructive" role="status">
                    Replies are disabled: {composerDisabledReason}
                  </p>
                )}
                <div className="flex items-end gap-3">
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        sendMessage(e)
                      }
                    }}
                    rows={1}
                    aria-label="Reply to this customer"
                    placeholder="Reply to this customer…"
                    disabled={!isManager || sending || !!composerDisabledReason}
                    className="min-w-0 flex-1 resize-none rounded-lg border border-input px-3 py-2.5 text-xs outline-none focus:border-ring disabled:cursor-not-allowed disabled:bg-muted/60"
                  />
                  <button
                    type="submit"
                    disabled={!isManager || sending || !!composerDisabledReason || !draft.trim()}
                    aria-label={sending ? 'Sending message' : 'Send message'}
                    aria-busy={sending}
                    className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-white disabled:cursor-not-allowed disabled:opacity-40"
                    title={isManager ? 'Send' : 'Managers only'}
                  >
                    <Send className="size-4" />
                  </button>
                </div>
                {!isManager && (
                  <p className="mt-2 text-[11px] text-muted-foreground/80">Only managers can reply to customers from the inbox.</p>
                )}
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

function InboxModeHeader({ mode, onModeChange }: { mode: 'inbox' | 'ai'; onModeChange: (mode: 'inbox' | 'ai') => void }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <p className="q-label">Unified inbox · AI test console</p>
      <div className="flex rounded-lg border border-input bg-card p-1">
        <button
          onClick={() => onModeChange('inbox')}
          className={`flex min-h-9 items-center gap-1.5 rounded-md px-3 text-xs font-semibold ${mode === 'inbox' ? 'bg-primary/12 text-primary' : 'text-foreground/75'}`}
        >
          <CheckCheck className="size-3.5" />
          Inbox
        </button>
        <button
          onClick={() => onModeChange('ai')}
          className={`flex min-h-9 items-center gap-1.5 rounded-md px-3 text-xs font-semibold ${mode === 'ai' ? 'bg-primary/12 text-primary' : 'text-foreground/75'}`}
        >
          <Bot className="size-3.5" />
          AI console
        </button>
      </div>
    </div>
  )
}
