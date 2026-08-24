'use client'

import { useCallback, useRef, useState, type FormEvent } from 'react'
import { Send, Bot, User, Loader2 } from 'lucide-react'

import type { AdvisorMessage } from '@/lib/analytics/types'

interface AdvisorChatProps {
  businessId: string
}

export function AdvisorChat({ businessId }: AdvisorChatProps) {
  const [messages, setMessages] = useState<AdvisorMessage[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const text = input.trim()
    if (!text || loading) return

    const userMessage: AdvisorMessage = { role: 'user', content: text }
    setMessages((prev) => [...prev, userMessage])
    setInput('')
    setLoading(true)
    setError(null)

    try {
      const response = await fetch(`/api/businesses/${businessId}/analytics/advisor`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          history: messages.slice(-20),
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error ?? 'Unable to get a response')
      }

      const assistantMessage: AdvisorMessage = { role: 'assistant', content: data.data.response }
      setMessages((prev) => [...prev, assistantMessage])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred')
    } finally {
      setLoading(false)
      scrollToBottom()
    }
  }

  function handleClear() {
    setMessages([])
    setError(null)
  }

  return (
    <div className="rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-3">
        <div className="flex items-center gap-2">
          <Bot className="size-4 text-primary" />
          <h3 className="text-[13px] font-semibold text-foreground">AI Business Advisor</h3>
        </div>
        {messages.length > 0 && (
          <button
            onClick={handleClear}
            className="text-[11px] text-muted-foreground/80 hover:text-primary"
          >
            Clear chat
          </button>
        )}
      </div>

      <div className="flex h-[400px] flex-col overflow-y-auto p-5">
        {messages.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <Bot className="mb-3 size-8 text-primary/40" />
            <p className="text-[13px] font-medium text-foreground/75">Ask about your business analytics</p>
            <p className="mt-1 max-w-[280px] text-[11px] text-muted-foreground/80">
              I can help you understand revenue trends, customer behavior, inventory status, and marketing performance.
            </p>
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-4">
            {messages.map((msg, i) => (
              <div key={i} className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                {msg.role === 'assistant' && (
                  <div className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/12">
                    <Bot className="size-3.5 text-primary" />
                  </div>
                )}
                <div
                  className={`max-w-[80%] rounded-xl px-4 py-2.5 text-[12px] leading-5 ${
                    msg.role === 'user'
                      ? 'bg-primary text-white'
                      : 'bg-muted/60 text-foreground'
                  }`}
                >
                  {msg.content}
                </div>
                {msg.role === 'user' && (
                  <div className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/12">
                    <User className="size-3.5 text-primary" />
                  </div>
                )}
              </div>
            ))}
            {loading && (
              <div className="flex gap-3">
                <div className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/12">
                  <Bot className="size-3.5 text-primary" />
                </div>
                <div className="flex items-center gap-2 rounded-xl bg-muted/60 px-4 py-2.5">
                  <Loader2 className="size-3.5 animate-spin text-primary" />
                  <span className="text-[11px] text-muted-foreground/80">Thinking...</span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>
        )}

        {error && (
          <div className="mt-2 rounded-lg bg-destructive/12 px-3 py-2 text-[11px] text-destructive">
            {error}
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2 border-t border-border p-4">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about your revenue, customers, inventory..."
          disabled={loading}
          className="flex-1 rounded-lg border border-border bg-muted/50 px-3 py-2 text-[12px] text-foreground placeholder:text-muted-foreground/60 focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring/20 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="grid size-9 place-items-center rounded-lg bg-primary text-white hover:bg-primary disabled:opacity-50"
        >
          <Send className="size-4" />
        </button>
      </form>
    </div>
  )
}
