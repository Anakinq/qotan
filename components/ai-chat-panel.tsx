'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Bot, Inbox, MessageSquare, Plus, Send, X } from 'lucide-react'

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
  proposed: 'bg-[#fff6e5] text-[#9a6b1f] border-[#f3dfb6]',
  confirmed: 'bg-[#eef3ff] text-[#3a58b8] border-[#d6e0fa]',
  executed: 'bg-[#e9f7ef] text-[#1f7a44] border-[#c6e9d5]',
  failed: 'bg-[#fff0ed] text-[#b4553f] border-[#f3d4cd]',
  rejected: 'bg-[#f1f1f5] text-[#656671] border-[#e0e0e6]',
  expired: 'bg-[#f1f1f5] text-[#656671] border-[#e0e0e6]',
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

  const threadRef = useRef<HTMLDivElement>(null)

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

  async function sendMessage(contentOverride?: string) {
    const content = (contentOverride ?? draft).trim()
    if (!content || sending || !active) return
    setSending(true)
    setSendError(null)

    const optimisticUser: AiMessage = {
      id: `temp-${Date.now()}`,
      conversation_id: active.id,
      business_id: businessId,
      role: 'user',
      content,
      metadata: {},
      created_at: new Date().toISOString(),
    }
    setActive({ ...active, messages: [...active.messages, optimisticUser] })
    setDraft('')

    try {
      const { ok, data } = await jsonFetch(`/api/ai/conversations/${active.id}/messages?businessId=${businessId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      })
      if (!ok) {
        setSendError(data.error ?? 'Unable to send message')
        setActive((current) => (current ? { ...current, messages: [...current.messages, optimisticUser] } : current))
        return
      }
      const assistant: AiMessage = {
        id: data.data.assistantMessageId,
        conversation_id: active.id,
        business_id: businessId,
        role: 'assistant',
        content: data.data.message,
        metadata: {
          sources: data.data.sources ?? [],
          ...(data.data.action ? { action: data.data.action } : {}),
        },
        created_at: new Date().toISOString(),
      }
      setActive((current) => (current ? { ...current, messages: [...current.messages, assistant] } : current))
    } catch {
      setSendError('Unable to send message')
    } finally {
      setSending(false)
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
      <div className="mb-6 flex items-end justify-between">
        <div>
          <h2 className="text-[25px] font-semibold tracking-[-.04em]">AI assistant</h2>
          <p className="mt-1 text-[13px] text-[#898a96]">
            Internal test console for the Qotan AI customer agent. Chat here to see how the agent responds with your business&apos;s knowledge.
          </p>
        </div>
      </div>

      <div className="mb-6 rounded-xl border border-[#e8e8ee] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-lg bg-[#eeefff]">
              <Bot className="size-4.5 text-[#5956d6]" />
            </div>
            <div>
              <p className="text-sm font-semibold">{settings?.agentName ?? 'Qotan Assistant'}</p>
              <p className="text-[11px] text-[#9a9ba7]">
                {settings ? (settings.enabled ? 'Enabled — responding to messages' : 'Disabled — not responding') : 'Loading…'}
              </p>
            </div>
          </div>
          {isManager && (
            <button
              onClick={toggleEnabled}
              disabled={settingsBusy || !settings}
              className={`rounded-lg px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${
                settings?.enabled ? 'bg-[#f1f1f5] text-[#656671]' : 'bg-[#5956d6] text-white'
              }`}
            >
              {settingsBusy ? '…' : settings?.enabled ? 'Disable agent' : 'Enable agent'}
            </button>
          )}
        </div>
        {settingsError && <div className="mt-4 rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{settingsError}</div>}
      </div>

      <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
        <div className="flex flex-col gap-6">
          <form onSubmit={createConversation} className="rounded-xl border border-[#e8e8ee] bg-white p-4">
            <h3 className="text-xs font-semibold">New conversation</h3>
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Title (optional)"
              className="mt-3 w-full rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-xs outline-none focus:border-[#5956d6]"
            />
            <button
              type="submit"
              disabled={creating}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-[#5956d6] px-3 py-2.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Plus className="size-3.5" />
              Start conversation
            </button>
          </form>

          <div className="rounded-xl border border-[#e8e8ee] bg-white p-4">
            <h3 className="mb-3 text-xs font-semibold">Conversations</h3>
            {conversationsError && <p className="text-[11px] text-[#b4553f]">{conversationsError}</p>}
            <div className="flex max-h-[420px] flex-col gap-1.5 overflow-y-auto">
              {conversations.length === 0 && !conversationsError && (
                <p className="text-[11px] leading-5 text-[#9a9ba7]">No conversations yet. Start one to test the agent.</p>
              )}
              {conversations.map((conversation) => (
                <button
                  key={conversation.id}
                  onClick={() => selectConversation(conversation.id)}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                    active?.id === conversation.id ? 'bg-[#eeefff]' : 'hover:bg-[#f7f7fa]'
                  }`}
                >
                  <Inbox className="size-4 shrink-0 text-[#9a9ba7]" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium">{conversation.title || 'Untitled conversation'}</span>
                    <span className="block text-[10px] capitalize text-[#9a9ba7]">
                      {conversation.status === 'closed' ? 'Closed' : 'Open'} · {new Date(conversation.updated_at).toLocaleDateString()}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex min-h-[520px] flex-col rounded-xl border border-[#e8e8ee] bg-white">
          <div className="flex items-center justify-between border-b border-[#eeeef2] px-5 py-4">
            <div>
              <p className="text-sm font-semibold">{active?.title || 'New conversation'}</p>
              <p className="text-[11px] text-[#9a9ba7]">
                {active ? (active.status === 'closed' ? 'Closed' : 'Open') : 'Select or start a conversation'}
              </p>
            </div>
            {active && active.status !== 'closed' && (
              <button onClick={closeConversation} className="flex items-center gap-1.5 rounded-lg bg-[#f1f1f5] px-3 py-1.5 text-[11px] font-semibold text-[#656671] hover:bg-[#e7e7ec]">
                <X className="size-3.5" />
                Close
              </button>
            )}
          </div>

          <div ref={threadRef} className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-5">
            {activeLoading && <p className="text-xs text-[#9a9ba7]">Loading conversation…</p>}
            {!active && !activeLoading && (
              <div className="flex flex-1 flex-col items-center justify-center text-center">
                <MessageSquare className="size-8 text-[#d6d6de]" />
                <p className="mt-3 max-w-xs text-xs leading-5 text-[#9a9ba7]">
                  Start a conversation on the left, then send a message to test how the AI agent answers with your business knowledge.
                </p>
              </div>
            )}
            {active && active.messages.length === 0 && !activeLoading && (
              <div className="flex flex-1 flex-col items-center justify-center text-center">
                <Bot className="size-8 text-[#d6d6de]" />
                <p className="mt-3 max-w-xs text-xs leading-5 text-[#9a9ba7]">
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
                      message.role === 'user' ? 'bg-[#5956d6] text-white' : 'bg-[#f1f1f5] text-[#202127]'
                    }`}
                  >
                    {message.content}
                    {action && (
                      <div className="mt-2 rounded-lg border border-[#e0e0e6] bg-white px-3 py-2">
                        <div className="flex items-center gap-2">
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${ACTION_STATUS_STYLE[action.status] ?? ACTION_STATUS_STYLE.expired}`}>
                            {ACTION_STATUS_LABEL[action.status] ?? action.status}
                          </span>
                          <span className="text-[10px] font-medium capitalize text-[#656671]">{action.name.replace(/_/g, ' ')}</span>
                        </div>
                        {action.status === 'proposed' && (
                          <button
                            onClick={() => sendMessage('yes')}
                            disabled={sending}
                            className="mt-2 rounded-lg bg-[#5956d6] px-3 py-1.5 text-[11px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            Confirm
                          </button>
                        )}
                      </div>
                    )}
                    {message.role === 'assistant' && Array.isArray(message.metadata?.sources) && message.metadata.sources.length > 0 && (
                      <div className="mt-1.5 border-t border-[#e0e0e6] pt-1.5 text-[10px] text-[#9a9ba7]">
                        Sources: {(message.metadata.sources as string[]).join(', ')}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          {sendError && <div className="mx-5 mb-3 rounded-lg border border-[#f3d4cd] bg-[#fff3f0] px-3 py-2.5 text-xs text-[#b4553f]">{sendError}</div>}

          <form
            onSubmit={(e) => {
              e.preventDefault()
              sendMessage()
            }}
            className="flex items-center gap-3 border-t border-[#eeeef2] px-5 py-4"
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
              className="flex-1 resize-none rounded-lg border border-[#e5e5eb] px-3 py-2.5 text-xs outline-none focus:border-[#5956d6] disabled:cursor-not-allowed disabled:bg-[#f7f7fa]"
            />
            <button
              type="submit"
              disabled={!active || active.status === 'closed' || sending || !draft.trim()}
              className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#5956d6] text-white disabled:cursor-not-allowed disabled:opacity-40"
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
