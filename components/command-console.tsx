'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowUp, X } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { QotanCore, type CoreState } from '@/components/ui/qotan-core'
import { useQotanUiContextOptional } from '@/lib/qotan/ui-context-provider'
import type { AiMessage } from '@/lib/types/database'

interface CommandConsoleProps {
  businessId: string
  businessName: string
  onClose: () => void
  onNavigate: (section: 'Home' | 'Products' | 'Orders' | 'Customers' | 'Analytics' | 'Conversations') => void
}

interface ActionTurnMetadata {
  name: string
  status: string
  message: string
  summary?: string
}

const ACTION_STATUS_LABEL: Record<string, string> = {
  proposed: 'Awaiting confirmation',
  confirmed: 'Confirmed',
  executed: 'Completed',
  failed: 'Failed',
  rejected: 'Declined',
  expired: 'Expired',
}

function actionTone(status: string): 'warning' | 'info' | 'success' | 'danger' | 'neutral' {
  switch (status) {
    case 'proposed':
      return 'warning'
    case 'confirmed':
      return 'info'
    case 'executed':
      return 'success'
    case 'failed':
      return 'danger'
    default:
      return 'neutral'
  }
}

type Suggestion = {
  label: string
  prompt?: string
  section?: CommandConsoleProps['onNavigate'] extends (s: infer S) => void ? S : never
}

const SUGGESTIONS: Suggestion[] = [
  { label: "Show today's problems", section: 'Home' },
  { label: 'Check inventory', prompt: 'Which products are low or out of stock?' },
  { label: 'How did sales look this week?', prompt: 'Summarize my recent sales.' },
  { label: 'Customers to follow up', section: 'Customers' },
]

export function CommandConsole({ businessId, businessName, onClose, onNavigate }: CommandConsoleProps) {
  const [messages, setMessages] = useState<AiMessage[]>([])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [coreState, setCoreState] = useState<CoreState>('idle')
  const [flash, setFlash] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const ui = useQotanUiContextOptional()

  const threadRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: 'smooth' })
  }, [messages.length, busy])

  const send = useCallback(
    async (contentOverride?: string) => {
      const content = (contentOverride ?? draft).trim()
      if (!content || busy) return
      setBusy(true)
      setError(null)
      setCoreState('thinking')
      const optimistic: AiMessage = {
        id: `local-${Date.now()}`,
        conversation_id: conversationId ?? '',
        business_id: businessId,
        role: 'user',
        content,
        metadata: {},
        created_at: new Date().toISOString(),
      }
      setMessages((current) => [...current, optimistic])
      setDraft('')

      try {
        let id = conversationId
        if (!id) {
          const created = await fetch(`/api/ai/conversations?businessId=${businessId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ channel: 'web', title: content.slice(0, 60) }),
          }).then((response) => response.json())
          if (!created.ok) throw new Error(created.error ?? 'Unable to reach QOTAN')
          id = created.data.id as string
          setConversationId(id)
        }

        const response = await fetch(`/api/ai/conversations/${id}/messages?businessId=${businessId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content, uiContext: ui?.context ?? null }),
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error ?? 'QOTAN could not respond')

        setMessages((current) => [
          ...current,
          {
            id: data.data.assistantMessageId,
            conversation_id: id!,
            business_id: businessId,
            role: 'assistant',
            content: data.data.message,
            metadata: {
              sources: data.data.sources ?? [],
              ...(data.data.action ? { action: data.data.action } : {}),
            },
            created_at: new Date().toISOString(),
          },
        ])
        setCoreState('success')
        window.setTimeout(() => setFlash(true), 10)
        window.setTimeout(() => {
          setCoreState((state) => (state === 'success' ? 'idle' : state))
          setFlash(false)
        }, 1600)
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : 'QOTAN could not respond')
        setCoreState('error')
        window.setTimeout(() => setCoreState('idle'), 2000)
      } finally {
        setBusy(false)
      }
    },
    [busy, businessId, conversationId, draft],
  )

  function runSuggestion(suggestion: Suggestion) {
    if (suggestion.section) {
      onClose()
      onNavigate(suggestion.section)
      return
    }
    void send(suggestion.prompt)
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    void send()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-start sm:p-[8vh_1rem_1rem]">
      <div className="absolute inset-0 bg-background/75 backdrop-blur-sm" onClick={onClose} aria-hidden />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="QOTAN command console"
        className="q-glass animate-in fade-in slide-in-from-bottom-4 relative flex max-h-[86vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border shadow-2xl shadow-black/40 sm:max-h-[80vh] sm:max-w-2xl sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-3">
            <QotanCore state={coreState} size="sm" />
            <div>
              <p className="text-xs font-semibold tracking-wide">QOTAN</p>
              <p className="text-[10px] text-muted-foreground">Operating {businessName}</p>
            </div>
          </div>
          <button onClick={onClose} aria-label="Close console" className="grid size-8 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
            <X className="size-4" />
          </button>
        </div>

        {/* Thread */}
        <div ref={threadRef} className="flex-1 overflow-y-auto px-5 py-6">
          {messages.length === 0 && !busy && (
            <div className="flex flex-col items-center py-6 text-center">
              <QotanCore state="idle" size="lg" className="mb-5" />
              <p className="text-xl font-semibold tracking-[-0.02em]">What would you like to do?</p>
              <p className="mt-2 max-w-sm text-xs leading-5 text-muted-foreground">
                Ask in plain language — QOTAN answers from your business memory and can act on orders.
              </p>
              <div className="mt-6 grid w-full max-w-md gap-2">
                {SUGGESTIONS.map((suggestion, index) => (
                  <button
                    key={suggestion.label}
                    onClick={() => runSuggestion(suggestion)}
                    onMouseEnter={() => setHighlight(index)}
                    disabled={busy}
                    className={`flex items-center justify-between rounded-lg border px-4 py-3 text-left text-[13px] font-medium transition-colors disabled:opacity-50 ${
                      index === highlight
                        ? 'border-ring/60 bg-card'
                        : 'border-border bg-card/60 hover:border-ring/45 hover:bg-card'
                    }`}
                  >
                    {suggestion.label}
                    <ArrowUp className={`size-3.5 -rotate-45 ${index === highlight ? 'text-primary' : 'text-muted-foreground'}`} />
                  </button>
                ))}
              </div>
              <p className="mt-3 text-[10px] text-muted-foreground/60">
                <kbd className="font-mono">↑↓</kbd> navigate · <kbd className="font-mono">Enter</kbd> run
              </p>
            </div>
          )}

          <div className="flex flex-col gap-5">
            {messages.map((message) => {
              const action = message.role === 'assistant' ? (message.metadata?.action as ActionTurnMetadata | undefined) : undefined
              const sources = Array.isArray(message.metadata?.sources) ? (message.metadata.sources as string[]) : []
              if (message.role === 'user') {
                return (
                  <div key={message.id} className="flex justify-end">
                    <p className="max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-[13px] leading-6 text-primary-foreground">
                      {message.content}
                    </p>
                  </div>
                )
              }
              return (
                <div key={message.id} className="flex gap-3">
                  <QotanCore state={flash ? 'success' : 'idle'} size="sm" className="mt-1" />
                  <div className="min-w-0 max-w-[85%]">
                    <p className="whitespace-pre-wrap text-[13px] leading-6">{message.content}</p>
                    {action && (
                      <div className="mt-2.5 rounded-lg border border-border bg-card px-3.5 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={actionTone(action.status)}>{ACTION_STATUS_LABEL[action.status] ?? action.status}</Badge>
                          <span className="text-[11px] font-semibold capitalize">{action.name.replace(/_/g, ' ').toLowerCase()}</span>
                        </div>
                        {(action.summary || action.message) && (
                          <p className="mt-1.5 text-[11px] leading-4.5 text-muted-foreground">{action.summary ?? action.message}</p>
                        )}
                        {action.status === 'proposed' && (
                          <button
                            onClick={() => void send('yes')}
                            disabled={busy}
                            className="mt-2.5 inline-flex h-7 items-center rounded-lg bg-primary px-3 text-[11px] font-semibold text-primary-foreground disabled:opacity-60"
                          >
                            Confirm
                          </button>
                        )}
                      </div>
                    )}
                    {sources.length > 0 && (
                      <p className="mt-2 text-[10px] text-muted-foreground/70">From: {sources.join(', ')}</p>
                    )}
                  </div>
                </div>
              )
            })}
            {busy && (
              <div className="flex items-center gap-3">
                <QotanCore state="thinking" size="sm" />
                <span className="q-label q-shimmer">Working…</span>
              </div>
            )}
          </div>

          {error && <p className="mt-4 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
        </div>

        {/* Composer */}
        <form onSubmit={handleSubmit} className="border-t border-border p-4">
          <div className="flex items-end gap-2 rounded-xl border border-input bg-background/50 p-2 transition-colors focus-within:border-ring">
            <textarea
              ref={inputRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                const emptyState = messages.length === 0 && !busy && SUGGESTIONS.length > 0
                if (emptyState && event.key === 'ArrowDown') {
                  event.preventDefault()
                  setHighlight((h) => (h + 1) % SUGGESTIONS.length)
                  return
                }
                if (emptyState && event.key === 'ArrowUp') {
                  event.preventDefault()
                  setHighlight((h) => (h - 1 + SUGGESTIONS.length) % SUGGESTIONS.length)
                  return
                }
                if (emptyState && event.key === 'Enter' && draft.trim() === '') {
                  event.preventDefault()
                  runSuggestion(SUGGESTIONS[highlight])
                  return
                }
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  void send()
                }
              }}
              rows={1}
              placeholder="Tell QOTAN what to do…"
              disabled={busy}
              className="max-h-32 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-[13px] outline-none placeholder:text-muted-foreground/60"
            />
            <button
              type="submit"
              disabled={busy || !draft.trim()}
              aria-label="Send"
              className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground transition-opacity disabled:opacity-35"
            >
              <ArrowUp className="size-4" />
            </button>
          </div>
          <p className="mt-2 px-1 text-center text-[10px] text-muted-foreground/60">
            QOTAN proposes actions before executing anything that changes your records.
          </p>
        </form>
      </div>
    </div>
  )
}

export default CommandConsole
