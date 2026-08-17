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
    <div className="rounded-xl border border-[#e8e8ee] bg-white">
      <div className="flex items-center justify-between border-b border-[#e8e8ee] px-5 py-3">
        <div className="flex items-center gap-2">
          <Bot className="size-4 text-[#5956d6]" />
          <h3 className="text-[13px] font-semibold text-[#202127]">AI Business Advisor</h3>
        </div>
        {messages.length > 0 && (
          <button
            onClick={handleClear}
            className="text-[11px] text-[#9a9ba7] hover:text-[#5956d6]"
          >
            Clear chat
          </button>
        )}
      </div>

      <div className="flex h-[400px] flex-col overflow-y-auto p-5">
        {messages.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <Bot className="mb-3 size-8 text-[#d5d4f9]" />
            <p className="text-[13px] font-medium text-[#656671]">Ask about your business analytics</p>
            <p className="mt-1 max-w-[280px] text-[11px] text-[#9a9ba7]">
              I can help you understand revenue trends, customer behavior, inventory status, and marketing performance.
            </p>
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-4">
            {messages.map((msg, i) => (
              <div key={i} className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                {msg.role === 'assistant' && (
                  <div className="grid size-7 shrink-0 place-items-center rounded-full bg-[#eeefff]">
                    <Bot className="size-3.5 text-[#5956d6]" />
                  </div>
                )}
                <div
                  className={`max-w-[80%] rounded-xl px-4 py-2.5 text-[12px] leading-5 ${
                    msg.role === 'user'
                      ? 'bg-[#5956d6] text-white'
                      : 'bg-[#f7f7fa] text-[#202127]'
                  }`}
                >
                  {msg.content}
                </div>
                {msg.role === 'user' && (
                  <div className="grid size-7 shrink-0 place-items-center rounded-full bg-[#eeefff]">
                    <User className="size-3.5 text-[#5956d6]" />
                  </div>
                )}
              </div>
            ))}
            {loading && (
              <div className="flex gap-3">
                <div className="grid size-7 shrink-0 place-items-center rounded-full bg-[#eeefff]">
                  <Bot className="size-3.5 text-[#5956d6]" />
                </div>
                <div className="flex items-center gap-2 rounded-xl bg-[#f7f7fa] px-4 py-2.5">
                  <Loader2 className="size-3.5 animate-spin text-[#5956d6]" />
                  <span className="text-[11px] text-[#9a9ba7]">Thinking...</span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>
        )}

        {error && (
          <div className="mt-2 rounded-lg bg-[#fce8e8] px-3 py-2 text-[11px] text-[#cf222e]">
            {error}
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2 border-t border-[#e8e8ee] p-4">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about your revenue, customers, inventory..."
          disabled={loading}
          className="flex-1 rounded-lg border border-[#e8e8ee] bg-[#fafafa] px-3 py-2 text-[12px] text-[#202127] placeholder:text-[#c4c5ce] focus:border-[#5956d6] focus:outline-none focus:ring-1 focus:ring-[#5956d6]/20 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="grid size-9 place-items-center rounded-lg bg-[#5956d6] text-white hover:bg-[#4f4bc9] disabled:opacity-50"
        >
          <Send className="size-4" />
        </button>
      </form>
    </div>
  )
}
