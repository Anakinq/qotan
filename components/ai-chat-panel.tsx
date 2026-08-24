'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Bot, Inbox, MessageSquare, Plus, Send, X } from 'lucide-react'

import { useQotanUiContextOptional } from '@/lib/qotan/ui-context-provider'
import { QotanSpotlight } from '@/components/onboarding/qotan-spotlight'
import type { AiConversation, AiMessage, BusinessRole } from '@/lib/types/database'

interface Settings {
  businessId: string
  enabled: boolean
  agentName: string
  greeting: string
  tone: string
  instructions: string | null
  updatedAt: string | null
}

interface ConversationDetail {
  id: string
  status: string
  title: string | null
  channel: string
  created_at: string
  messages: AiMessage[]
}

interface ActionTurnMetadata {
  name: string
  status: string
  message: string
  summary?: string
}

const ACTION_STATUS_LABEL: Record<string, string> = {
  proposed: 'Awaiting customer confirmation',
  confirmed: 'Confirmed',
  executed: 'Completed',
  failed: 'Failed',
  rejected: 'Declined',
  expired: 'Expired',
}

const ACTION_STATUS_STYLE: Record<string, string> = {
  proposed: 'bg-warning/12 text-warning border-warning/30',
  confirmed: 'bg-info/12 text-info border-info/30',
  executed: 'bg-success/12 text-success border-success/30',
  failed: 'bg-destructive/10 text-destructive border-destructive/35',
  rejected: 'bg-muted text-foreground/75 border-border',
  expired: 'bg-muted text-foreground/75 border-border',
}

async function jsonFetch(url: string, init?: Parameters<typeof fetch>[1]) {
  const response = await fetch(url, init)
  const data = await response.json().catch(() => ({}))
  return { ok: response.ok, status: response.status, data }
}

export function AiChatPanel({ businessId, role }: { businessId: string; role: BusinessRole }) {
  const isManager = role === 'owner' || role === 'admin'

  const [settings, setSettings] = useState<Settings | null>(null)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [settingsBusy, setSettingsBusy] = useState(false)

  const [conversations, setConversations] = useState<AiConversation[]>([])
  const [conversationsError, setConversationsError] = useState<string | null>(null)

  const [active, setActive] = useState<ConversationDetail | null>(null)
  const [activeLoading, setActiveLoading] = useState(false)

  const [newTitle, setNewTitle] = useState('')
  const [creating, setCreating] = useState(false)

  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [sendPhase, setSendPhase] = useState<'idle' | 'sending' | 'connecting' | 'responding'>('idle')
  const abortRef = useRef<AbortController | null>(null)

  const threadRef = useRef<HTMLDivElement>(null)
  const ui = useQotanUiContextOptional()
  const lastQueryRef = useRef<string>('')
  const [showMeTarget, setShowMeTarget] = useState<string | null>(null)
  const [showSpotlight, setShowSpotlight] = useState<string | null>(null)

  const loadSettings = useCallback(async () => {
    const { ok, data } = await jsonFetch(`/api/ai/settings?businessId=${businessId}`)
    if (ok) setSettings(data.data)
    else setSettingsError(data.error ?? 'Unable to load AI settings')
  }, [businessId])

  const loadConversations = useCallback(async () => {
    const { ok, data } = await jsonFetch(`/api/ai/conversations?businessId=${businessId}&pageSize=50`)
    if (ok) setConversations(data.data ?? [])
    else setConversationsError(data.error ?? 'Unable to load conversations')
  }, [businessId])

  useEffect(() => {
    loadSettings()
    loadConversations()
  }, [loadSettings, loadConversations])

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight })
  }, [active?.messages.length])

  async function selectConversation(id: string) {
    setActiveLoading(true)
    setActive(null)
    setSendError(null)
    const { ok, data } = await jsonFetch(`/api/ai/conversations/${id}?businessId=${businessId}`)
    setActiveLoading(false)
    if (ok) setActive(data.data)
    else setConversationsError(data.error ?? 'Unable to open conversation')
  }

  async function createConversation(event: FormEvent) {
    event.preventDefault()
    if (creating) return
    setCreating(true)
    setConversationsError(null)
    try {
      const { ok, data } = await jsonFetch(`/api/ai/conversations?businessId=${businessId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 'web', title: newTitle.trim() || null }),
      })
      if (!ok) {
        setConversationsError(data.error ?? 'Unable to create conversation')
        return
      }
      setNewTitle('')
      await loadConversations()
      setActive({ ...data.data, messages: [] })
    } finally {
      setCreating(false)
    }
  }

  function cancelStream() {
    abortRef.current?.abort()
    setSending(false)
    setSendPhase('idle')
  }

  async function sendMessage(contentOverride?: string) {
    const content = (contentOverride ?? draft).trim()
    if (!content || sending || !active) return
    lastQueryRef.current = content
    setShowMeTarget(null)
    setShowSpotlight(null)
    setSending(true)
    setSendError(null)
    setSendPhase('sending')

    const optimisticUser: AiMessage = {
      id: `temp-${Date.now()}`,
      conversation_id: active.id,
      business_id: businessId,
      role: 'user',
      content,
      metadata: {},
      created_at: new Date().toISOString(),
    }
    const assistantPlaceholderId = `assistant-stream-${Date.now()}`
    const placeholderAssistant: AiMessage = {
      id: assistantPlaceholderId,
      conversation_id: active.id,
      business_id: businessId,
      role: 'assistant',
      content: '',
      metadata: {},
      created_at: new Date().toISOString(),
    }
    setActive({ ...active, messages: [...active.messages, optimisticUser, placeholderAssistant] })
    setDraft('')

    const controller = new AbortController()
    abortRef.current = controller
    const frontendTimeout = setTimeout(() => controller.abort(), 35000)

    try {
      setSendPhase('connecting')
      const response = await fetch(`/api/ai/conversations/${active.id}/messages/stream?businessId=${businessId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, uiContext: ui?.context ?? null }),
        signal: controller.signal,
      })

      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        const msg = data.error ?? `Request failed (${response.status})`
        setSendError(msg)
        // remove placeholder
        setActive((current) => (current ? { ...current, messages: current.messages.filter((m) => m.id !== assistantPlaceholderId) } : current))
        return
      }

      if (!response.body) {
        setSendError('No response stream')
        setActive((current) => (current ? { ...current, messages: current.messages.filter((m) => m.id !== assistantPlaceholderId) } : current))
        return
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let accumulated = ''
      let finalAssistantId: string | null = null
      let finalMeta: Record<string, unknown> | null = null
      let hasFirstToken = false

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const jsonStr = line.slice(6).trim()
          if (!jsonStr) continue
          try {
            const chunk = JSON.parse(jsonStr) as {
              text?: string
              done?: boolean
              error?: string
              errorCode?: string
              assistantMessageId?: string
              model?: string
              sources?: string[]
              queryType?: string
            }
            if (chunk.error) {
              setSendError(chunk.error)
              // keep accumulated as partial if any, otherwise remove placeholder
              if (!accumulated) {
                setActive((cur) => (cur ? { ...cur, messages: cur.messages.filter((m) => m.id !== assistantPlaceholderId) } : cur))
              }
              continue
            }
            if (chunk.text) {
              if (!hasFirstToken) {
                hasFirstToken = true
                setSendPhase('responding')
              }
              accumulated += chunk.text
              setActive((cur) => {
                if (!cur) return cur
                return {
                  ...cur,
                  messages: cur.messages.map((m) => (m.id === assistantPlaceholderId ? { ...m, content: accumulated } : m)),
                }
              })
            }
            if (chunk.assistantMessageId) finalAssistantId = chunk.assistantMessageId
            if (chunk.sources || chunk.queryType) finalMeta = { sources: chunk.sources, queryType: chunk.queryType, model: chunk.model }
            if (chunk.done) {
              // finalize placeholder
              setActive((cur) => {
                if (!cur) return cur
                return {
                  ...cur,
                  messages: cur.messages.map((m) =>
                    m.id === assistantPlaceholderId
                      ? {
                          ...m,
                          id: finalAssistantId ?? m.id,
                          content: accumulated || m.content,
                          metadata: { ...(finalMeta ?? {}), content: accumulated } as unknown as Record<string, unknown>,
                        }
                      : m,
                  ),
                }
              })
            }
          } catch {
            // ignore parse errors
          }
        }
      }

      // Contextual SHOW ME suggestion (uses UI context + last query)
      const qlc = lastQueryRef.current.toLowerCase()
      const section = ui?.context.section
      if (accumulated && section && section !== 'unknown') {
        if (section === 'automations' && /how do i create|create.*automation|show me/i.test(qlc)) setShowMeTarget('new-rule')
        else if (section === 'knowledge' && /how do i teach|teach/i.test(qlc)) setShowMeTarget('nav-knowledge')
        else if ((section === 'customers' || section === 'orders' || section === 'products') && /what can i do here|how do i use|how does this work/i.test(qlc)) setShowMeTarget(`nav-${section}`)
        else if (/show me|how do i use this|what is this/i.test(qlc)) setShowMeTarget(`nav-${section}`)
      }

      // If no content and no error, remove placeholder and show error
      if (!accumulated) {
        // check if placeholder still empty and no error set
        // keep error already set, otherwise remove
        const hasError = sendError
        if (!hasError) {
          setActive((cur) => (cur ? { ...cur, messages: cur.messages.filter((m) => m.id !== assistantPlaceholderId) } : cur))
          setSendError('No response received')
        }
      }
    } catch (err) {
      const isAbort = err instanceof DOMException && err.name === 'AbortError'
      if (isAbort) {
        setSendError('Request timed out or cancelled. Please try again.')
        // keep partial accumulated if any, otherwise remove placeholder
        setActive((cur) => {
          if (!cur) return cur
          const placeholder = cur.messages.find((m) => m.id === assistantPlaceholderId)
          if (placeholder && !placeholder.content) {
            return { ...cur, messages: cur.messages.filter((m) => m.id !== assistantPlaceholderId) }
          }
          return cur
        })
      } else {
        setSendError('Unable to send message')
        setActive((cur) => (cur ? { ...cur, messages: cur.messages.filter((m) => m.id !== assistantPlaceholderId) } : cur))
      }
    } finally {
      clearTimeout(frontendTimeout)
      setSending(false)
      setSendPhase('idle')
      abortRef.current = null
    }
  }

  async function closeConversation() {
    if (!active) return
    const { ok } = await jsonFetch(`/api/ai/conversations/${active.id}?businessId=${businessId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'closed' }),
    })
    if (ok) {
      setActive({ ...active, status: 'closed' })
      await loadConversations()
    }
  }

  async function toggleEnabled() {
    if (!settings) return
    setSettingsBusy(true)
    const { ok } = await jsonFetch(`/api/ai/settings?businessId=${businessId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !settings.enabled }),
    })
    setSettingsBusy(false)
    if (ok) {
      setSettings({ ...settings, enabled: !settings.enabled })
      setSettingsError(null)
    } else {
      setSettingsError('Unable to update AI settings')
    }
  }

  return (
    <section>
      <div className="mb-6 rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-lg bg-primary/12">
              <Bot className="size-4.5 text-primary" />
            </div>
            <div>
              <p className="text-sm font-semibold">{settings?.agentName ?? 'Qotan Assistant'}</p>
              <p className="text-[11px] text-muted-foreground/80">
                {settings ? (settings.enabled ? 'Enabled — responding to messages' : 'Disabled — not responding') : 'Loading…'}
              </p>
            </div>
          </div>
          {isManager && (
            <button
              onClick={toggleEnabled}
              disabled={settingsBusy || !settings}
              className={`rounded-lg px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${
                settings?.enabled ? 'bg-muted text-foreground/75' : 'bg-primary text-white'
              }`}
            >
              {settingsBusy ? '…' : settings?.enabled ? 'Disable agent' : 'Enable agent'}
            </button>
          )}
        </div>
        {settingsError && <div className="mt-4 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{settingsError}</div>}
      </div>

      <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
        <div className="flex flex-col gap-6">
          <form onSubmit={createConversation} className="rounded-xl border border-border bg-card p-4">
            <h3 className="text-xs font-semibold">New conversation</h3>
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Title (optional)"
              className="mt-3 w-full rounded-lg border border-input px-3 py-2.5 text-xs outline-none focus:border-ring"
            />
            <button
              type="submit"
              disabled={creating}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Plus className="size-3.5" />
              Start conversation
            </button>
          </form>

          <div className="rounded-xl border border-border bg-card p-4">
            <h3 className="mb-3 text-xs font-semibold">Conversations</h3>
            {conversationsError && <p className="text-[11px] text-destructive">{conversationsError}</p>}
            <div className="flex max-h-[420px] flex-col gap-1.5 overflow-y-auto">
              {conversations.length === 0 && !conversationsError && (
                <p className="text-[11px] leading-5 text-muted-foreground/80">No conversations yet. Start one to test the agent.</p>
              )}
              {conversations.map((conversation) => (
                <button
                  key={conversation.id}
                  onClick={() => selectConversation(conversation.id)}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                    active?.id === conversation.id ? 'bg-primary/12' : 'hover:bg-muted/60'
                  }`}
                >
                  <Inbox className="size-4 shrink-0 text-muted-foreground/80" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium">{conversation.title || 'Untitled conversation'}</span>
                    <span className="block text-[10px] capitalize text-muted-foreground/80">
                      {conversation.status === 'closed' ? 'Closed' : 'Open'} · {new Date(conversation.updated_at).toLocaleDateString()}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex min-h-[520px] flex-col rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between border-b border-border px-5 py-4">
            <div>
              <p className="text-sm font-semibold">{active?.title || 'New conversation'}</p>
              <p className="text-[11px] text-muted-foreground/80">
                {active ? (active.status === 'closed' ? 'Closed' : 'Open') : 'Select or start a conversation'}
              </p>
            </div>
            {active && active.status !== 'closed' && (
              <button onClick={closeConversation} className="flex items-center gap-1.5 rounded-lg bg-muted px-3 py-1.5 text-[11px] font-semibold text-foreground/75 hover:bg-accent">
                <X className="size-3.5" />
                Close
              </button>
            )}
          </div>

          <div ref={threadRef} className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-5">
            {activeLoading && <p className="text-xs text-muted-foreground/80">Loading conversation…</p>}
            {!active && !activeLoading && (
              <div className="flex flex-1 flex-col items-center justify-center text-center">
                <MessageSquare className="size-8 text-muted-foreground/45" />
                <p className="mt-3 max-w-xs text-xs leading-5 text-muted-foreground/80">
                  Start a conversation on the left, then send a message to test how the AI agent answers with your business knowledge.
                </p>
              </div>
            )}
            {active && active.messages.length === 0 && !activeLoading && (
              <div className="flex flex-1 flex-col items-center justify-center text-center">
                <Bot className="size-8 text-muted-foreground/45" />
                <p className="mt-3 max-w-xs text-xs leading-5 text-muted-foreground/80">
                  {settings?.enabled === false
                    ? 'The AI agent is disabled. Enable it to chat with the assistant.'
                    : settings?.greeting || 'Send a message to begin the conversation.'}
                </p>
              </div>
            )}
            {active?.messages.map((message) => {
              const action = message.role === 'assistant' ? (message.metadata?.action as ActionTurnMetadata | undefined) : undefined
              return (
                <div key={message.id} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[75%] whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-xs leading-5 ${
                      message.role === 'user' ? 'bg-primary text-white' : 'bg-muted text-foreground'
                    }`}
                  >
                    {message.content}
                    {sending && message.role === 'assistant' && message.id.startsWith('assistant-stream-') && !message.content && (
                      <span className="inline-flex gap-1 align-middle">
                        <span className="size-1.5 animate-bounce rounded-full bg-foreground/60 [animation-delay:-0.3s]" />
                        <span className="size-1.5 animate-bounce rounded-full bg-foreground/60 [animation-delay:-0.15s]" />
                        <span className="size-1.5 animate-bounce rounded-full bg-foreground/60" />
                      </span>
                    )}
                    {sending && message.role === 'assistant' && message.id.startsWith('assistant-stream-') && message.content && (
                      <span className="ml-0.5 inline-block size-2 animate-pulse rounded-full bg-primary/60 align-middle" />
                    )}
                    {action && (
                      <div className="mt-2 rounded-lg border border-border bg-card px-3 py-2">
                        <div className="flex items-center gap-2">
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${ACTION_STATUS_STYLE[action.status] ?? ACTION_STATUS_STYLE.expired}`}>
                            {ACTION_STATUS_LABEL[action.status] ?? action.status}
                          </span>
                          <span className="text-[10px] font-medium capitalize text-foreground/75">{action.name.replace(/_/g, ' ')}</span>
                        </div>
                        {action.status === 'proposed' && (
                          <button
                            onClick={() => sendMessage('yes')}
                            disabled={sending}
                            className="mt-2 rounded-lg bg-primary px-3 py-1.5 text-[11px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            Confirm
                          </button>
                        )}
                      </div>
                    )}
                    {message.role === 'assistant' && Array.isArray(message.metadata?.sources) && message.metadata.sources.length > 0 && (
                      <div className="mt-1.5 border-t border-border pt-1.5 text-[10px] text-muted-foreground/80">
                        Sources: {(message.metadata.sources as string[]).join(', ')}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {sendError && <div className="mx-5 mb-3 rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">{sendError}</div>}

          {sending && (
            <div className="mx-5 mb-3 flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2">
              <span className="text-[11px] text-muted-foreground">
                {sendPhase === 'sending' && 'QOTAN is working…'}
                {sendPhase === 'connecting' && 'Connecting…'}
                {sendPhase === 'responding' && 'QOTAN is responding…'}
                {sendPhase === 'idle' && 'Working…'}
              </span>
              <button
                type="button"
                onClick={cancelStream}
                className="rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-semibold hover:bg-muted"
              >
                Stop generating
              </button>
            </div>
          )}

          {showMeTarget && !sending && (
            <div className="mx-5 mb-3 flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2">
              <span className="text-xs text-foreground">Want me to show you where?</span>
              <button onClick={() => setShowSpotlight(showMeTarget)} className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white">Show me</button>
              <button onClick={() => setShowMeTarget(null)} className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs">Dismiss</button>
            </div>
          )}
          {showSpotlight && <QotanSpotlight targetId={showSpotlight} onClose={() => setShowSpotlight(null)} />}

          <form
            onSubmit={(e) => {
              e.preventDefault()
              sendMessage()
            }}
            className="flex items-center gap-3 border-t border-border px-5 py-4"
          >
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  sendMessage()
                }
              }}
              rows={1}
              placeholder="Type a customer question…"
              disabled={!active || active.status === 'closed' || sending}
              className="flex-1 resize-none rounded-lg border border-input px-3 py-2.5 text-xs outline-none focus:border-ring disabled:cursor-not-allowed disabled:bg-muted/60"
            />
            <button
              type="submit"
              disabled={!active || active.status === 'closed' || sending || !draft.trim()}
              className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-white disabled:cursor-not-allowed disabled:opacity-40"
              title="Send"
            >
              <Send className="size-4" />
            </button>
          </form>
        </div>
      </div>
    </section>
  )
}
