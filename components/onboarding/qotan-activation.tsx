'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Sparkles, X, ChevronRight, Lightbulb, Users, BookOpen, Waypoints, Command, MessageSquare, Upload, CheckCircle2 } from 'lucide-react'

import { QotanCore, type CoreState } from '@/components/ui/qotan-core'

type TourStep =
  | 'activating'
  | 'command_center'
  | 'customers'
  | 'knowledge'
  | 'teach_qotan'
  | 'connect_channel'
  | 'import_data'
  | 'automations'
  | 'command_console'
  | 'first_ai_interaction'
  | 'go_live_checklist'
  | 'complete'

const STEP_ORDER: TourStep[] = [
  'activating',
  'command_center',
  'customers',
  'knowledge',
  'teach_qotan',
  'connect_channel',
  'import_data',
  'automations',
  'command_console',
  'first_ai_interaction',
  'go_live_checklist',
  'complete',
]

const STEP_LABEL: Record<TourStep, string> = {
  activating: 'Activation',
  command_center: 'Command Center',
  customers: 'Customers',
  knowledge: 'Knowledge',
  teach_qotan: 'Teach QOTAN',
  connect_channel: 'Connect Channel',
  import_data: 'Import Data',
  automations: 'Automations',
  command_console: 'Command Console',
  first_ai_interaction: 'First AI',
  go_live_checklist: 'Go-Live Checklist',
  complete: 'Complete',
}

const DB_STATE_MAP: Record<TourStep, string> = {
  activating: 'activating',
  command_center: 'command_center',
  customers: 'customers',
  knowledge: 'knowledge',
  teach_qotan: 'teach_qotan',
  connect_channel: 'connect_channel',
  import_data: 'import_data',
  automations: 'automations',
  command_console: 'command_console',
  first_ai_interaction: 'first_ai_interaction',
  go_live_checklist: 'go_live_checklist',
  complete: 'complete',
}

interface Props {
  businessId: string
  businessName: string
  onExit: () => void
  onNavigate: (section: string) => void
}

// Spotlight helper
function useSpotlight(targetId: string | null) {
  const [rect, setRect] = useState<DOMRect | null>(null)

  const update = useCallback(() => {
    if (!targetId) {
      setRect(null)
      return
    }
    const el = document.querySelector(`[data-tour-id="${targetId}"]`) as HTMLElement | null
    if (!el) {
      setRect(null)
      return
    }
    const r = el.getBoundingClientRect()
    setRect(r)
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [targetId])

  useEffect(() => {
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [update])

  return rect
}

export function QotanActivation({ businessId, onExit, onNavigate }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState<TourStep>('activating')
  const [teachInput, setTeachInput] = useState('')
  const [teachBusy, setTeachBusy] = useState(false)
  const [teachResult, setTeachResult] = useState<string | null>(null)
  const [teachProposalId, setTeachProposalId] = useState<string | null>(null)
  const [teachSaved, setTeachSaved] = useState(false)
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiSending, setAiSending] = useState(false)
  const [aiResponse, setAiResponse] = useState('')
  const [aiError, setAiError] = useState<string | null>(null)
  const [aiConversationId, setAiConversationId] = useState<string | null>(null)
  const [goLiveChecks, setGoLiveChecks] = useState<{ id: string; label: string; passed: boolean }[]>([])
  const [goLiveLoading, setGoLiveLoading] = useState(false)

  const coreState: CoreState = useMemo(() => {
    if (step === 'activating') return 'thinking'
    if (step === 'first_ai_interaction' && aiSending) return 'thinking'
    if (step === 'complete') return 'success'
    if (step === 'teach_qotan' && teachBusy) return 'analyzing'
    return 'idle'
  }, [step, aiSending, teachBusy])

  const targetId = useMemo(() => {
    switch (step) {
      case 'command_center': return 'command-center'
      case 'customers': return 'nav-customers'
      case 'knowledge': return 'nav-knowledge'
      case 'teach_qotan': return 'nav-knowledge'
      case 'connect_channel': return 'nav-integrations'
      case 'import_data': return 'nav-knowledge'
      case 'automations': return 'nav-automations'
      case 'command_console': return 'command-console-trigger'
      case 'first_ai_interaction': return 'ai-chat'
      case 'go_live_checklist': return 'nav-settings'
      default: return null
    }
  }, [step])

  const spotlightRect = useSpotlight(targetId)

  const persist = useCallback(async (nextStep: TourStep | 'skipped' | 'complete') => {
    const dbState = nextStep === 'skipped' ? 'skipped' : nextStep === 'complete' ? 'complete' : DB_STATE_MAP[nextStep as TourStep]
    try {
      await fetch(`/api/businesses/${businessId}/onboarding`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: dbState }),
      })
      // telemetry: onboarding_step_completed
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('qotan:analytics', { detail: { event: 'onboarding_step_completed', businessId, step: nextStep } }))
    } catch {
      // local fallback
      try { localStorage.setItem(`qotan:onboarding:${businessId}`, dbState) } catch { /* storage may be unavailable */ }
    }
  }, [businessId])

  const goNext = useCallback(async () => {
    const idx = STEP_ORDER.indexOf(step)
    const next = STEP_ORDER[idx + 1]
    if (!next) return
    if (next === 'complete') {
      await persist('complete')
      setStep('complete')
      // onboarding_completed
      setTimeout(onExit, 1200)
      return
    }
    await persist(next)
    setStep(next)
    // onboarding_step_viewed

    // navigate to relevant section for spotlight
    if (next === 'customers') onNavigate('Customers')
    if (next === 'knowledge' || next === 'teach_qotan') onNavigate('Knowledge')
    if (next === 'automations') onNavigate('Automations')
    if (next === 'command_center') onNavigate('Home')
  }, [step, persist, businessId, onNavigate, onExit])

  const handleSkip = useCallback(async () => {
    await persist('skipped')
    // onboarding_skipped
    onExit()
  }, [persist, businessId, step, onExit])

  // Keep keyboard focus within the onboarding dialog and return it when the dialog closes.
  useEffect(() => {
    const dialog = dialogRef.current
    if (dialog === null) return
    const dialogElement = dialog as HTMLDivElement

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const focusHeading = () => {
      const heading = dialogElement.querySelector<HTMLElement>('h2')
      if (heading) {
        heading.tabIndex = -1
        heading.focus()
      }
    }

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        handleSkip()
        return
      }
      if (e.key !== 'Tab') return

      const focusable = Array.from(
        dialogElement.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.offsetParent !== null)
      if (focusable.length === 0) {
        e.preventDefault()
        dialogElement.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey && (document.activeElement === first || !dialogElement.contains(document.activeElement))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (document.activeElement === last || !dialogElement.contains(document.activeElement))) {
        e.preventDefault()
        first.focus()
      }
    }

    focusHeading()
    dialogElement.addEventListener('keydown', onKey)
    return () => {
      dialogElement.removeEventListener('keydown', onKey)
      previousFocus?.focus()
    }
  }, [handleSkip])

  useEffect(() => {
    const heading = dialogRef.current?.querySelector<HTMLElement>('h2')
    if (heading) {
      heading.tabIndex = -1
      heading.focus()
    }
  }, [step])

  // Reduced motion
  const prefersReducedMotion = useMemo(() => {
    if (typeof window === 'undefined') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }, [])

  // Fetch go-live checklist when step becomes active
  useEffect(() => {
    if (step === 'go_live_checklist') {
      setGoLiveLoading(true)
      fetch(`/api/business/go-live-checklist?businessId=${encodeURIComponent(businessId)}`)
        .then(res => res.json())
        .then(data => {
          if (data.ok && data.data) {
            setGoLiveChecks(data.data.checks)
          }
        })
        .catch(err => {
          console.error('Failed to fetch go-live checklist', err)
        })
        .finally(() => {
          setGoLiveLoading(false)
        })
    }
  }, [step, businessId])

  async function handleTeach() {
    if (!teachInput.trim()) return
    setTeachBusy(true)
    setTeachResult(null)
    setTeachProposalId(null)
    setTeachSaved(false)
    try {
      const res = await fetch(`/api/ai/teach?businessId=${businessId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: teachInput.trim() }),
      })
      const data = await res.json()
      if (!res.ok) {
        setTeachResult(data.error ?? 'Could not save')
      } else {
        setTeachResult(data.data?.message ?? 'Review this update before saving it.')
        setTeachProposalId(data.data?.proposal?.id ?? null)
        // qotan_knowledge_taught
      }
    } catch {
      setTeachResult('Something went wrong')
    } finally {
      setTeachBusy(false)
    }
  }

  async function handleTeachDecision(action: 'confirm' | 'reject') {
    if (!teachProposalId) return
    setTeachBusy(true)
    try {
      const res = await fetch(`/api/ai/teach/${teachProposalId}?businessId=${businessId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Could not update the proposal')

      setTeachProposalId(null)
      if (action === 'confirm') {
        setTeachSaved(true)
        setTeachResult(`Saved to your business information. ${data.data?.message ?? ''}`.trim())
        setTeachInput('')
      } else {
        setTeachSaved(false)
        setTeachResult('Discarded. You can edit the message and try again.')
      }
    } catch (error) {
      setTeachResult(error instanceof Error ? error.message : 'Could not update the proposal')
    } finally {
      setTeachBusy(false)
    }
  }

  async function handleFirstAi(prompt: string) {
    const q = prompt.trim() || aiPrompt.trim()
    if (!q) return
    setAiSending(true)
    setAiError(null)
    setAiResponse('')
    // first_ai_question
    try {
      // create conversation if needed
      let convId = aiConversationId
      if (!convId) {
        const cRes = await fetch(`/api/ai/conversations?businessId=${businessId}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ channel: 'web', title: 'Activation chat' }),
        })
        const cData = await cRes.json()
        if (!cRes.ok) throw new Error(cData.error ?? 'Could not create conversation')
        convId = cData.data.id
        setAiConversationId(convId)
      }
      const res = await fetch(`/api/ai/conversations/${convId}/messages/stream?businessId=${businessId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: q }),
      })
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.error ?? `Request failed ${res.status}`)
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let acc = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const s = line.slice(6).trim()
          if (!s) continue
          try {
            const ch = JSON.parse(s) as { text?: string; done?: boolean; error?: string }
            if (ch.error) { setAiError(ch.error); continue }
            if (ch.text) { acc += ch.text; setAiResponse(acc) }
            if (ch.done) { /* first_ai_response_success */ }
          } catch { /* ignore malformed stream chunk */ }
        }
      }
      if (!acc && !aiError) setAiError('No response received')
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Something interrupted my response.'
      setAiError(msg)
      // first_ai_response_failure
    } finally {
      setAiSending(false)
    }
  }

  // Render helpers for each step
  const isMobile = typeof window !== 'undefined' ? window.innerWidth < 768 : false

  return (
    <div ref={dialogRef} className="fixed inset-0 z-40 flex flex-col" role="dialog" aria-modal="true" aria-label="QOTAN onboarding" tabIndex={-1}>
      {/* Dim backdrop */}
      <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px]" onClick={handleSkip} />

      {/* Spotlight cutout */}
      {spotlightRect && (
        <div
          className="pointer-events-none absolute rounded-xl border border-white/20 shadow-[0_0_0_9999px_rgba(0,0,0,0.55)] transition-all duration-300"
          style={{
            left: spotlightRect.left - 8,
            top: spotlightRect.top - 8,
            width: spotlightRect.width + 16,
            height: spotlightRect.height + 16,
            transition: prefersReducedMotion ? 'none' : undefined,
          }}
          aria-hidden
        />
      )}

      {/* Content */}
      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-4">
        {/* Header: QotanCore */}
        <div className="mb-6 flex flex-col items-center">
          <QotanCore state={coreState} size="lg" />
          <p aria-live="polite" aria-atomic="true" className="mt-3 text-xs font-medium tracking-widest text-white/70">
            QOTAN • Step {STEP_ORDER.indexOf(step) + 1} of {STEP_ORDER.length}: {STEP_LABEL[step]}
          </p>
        </div>

        {/* Card - desktop centered, mobile bottom sheet */}
        <div
          className={`w-full max-w-[560px] rounded-2xl border border-border bg-card p-6 shadow-2xl ${isMobile ? 'mb-0 mt-auto rounded-b-none' : ''}`}
          style={{ transition: prefersReducedMotion ? 'none' : 'all 200ms ease' }}
        >
          {step === 'activating' && (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold tracking-tight">Hi. I&apos;m QOTAN.</h2>
              <p className="text-sm leading-6 text-muted-foreground">I&apos;m your intelligent business assistant. I can help you understand your customers, answer questions, automate repetitive work, and keep an eye on your business.</p>
              <p className="text-sm font-medium">Let me show you how we work together.</p>
              <div className="flex gap-3 pt-2">
                <button onClick={goNext} className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground">
                  Show me <ChevronRight className="size-4" />
                </button>
                <button onClick={handleSkip} className="inline-flex h-10 flex-1 items-center justify-center rounded-lg border border-border bg-card px-4 text-sm font-semibold">
                  I&apos;ll explore myself
                </button>
              </div>
              <p className="text-center text-[11px] text-muted-foreground/70">Press Esc to exit anytime</p>
            </div>
          )}

          {step === 'command_center' && (
            <div className="space-y-3">
              <p className="q-label text-primary">Command Center</p>
              <h2 className="text-base font-semibold">This is your Command Center.</h2>
              <p className="text-sm leading-6 text-muted-foreground">I watch what&apos;s happening across your business and surface things that may need your attention — health, activity, alerts and insights.</p>
              <p className="text-xs text-muted-foreground/80">As your business starts operating, this is where I&apos;ll surface important changes and opportunities.</p>
              <div className="flex justify-end pt-2">
                <button onClick={goNext} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground">Got it <ChevronRight className="size-4" /></button>
              </div>
            </div>
          )}

          {step === 'customers' && (
            <div className="space-y-3">
              <p className="q-label text-primary flex items-center gap-2"><Users className="size-3.5" /> Customers</p>
              <h2 className="text-base font-semibold">These are your customers.</h2>
              <p className="text-sm leading-6 text-muted-foreground">You&apos;ll see conversations, activity and signals here. You can see what customers are asking and who needs attention.</p>
              <div className="flex justify-between pt-2">
                <button onClick={handleSkip} className="text-xs text-muted-foreground underline">Skip tour</button>
                <button onClick={goNext} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground">Next <ChevronRight className="size-4" /></button>
              </div>
            </div>
          )}

          {step === 'knowledge' && (
            <div className="space-y-3">
              <p className="q-label text-primary flex items-center gap-2"><BookOpen className="size-3.5" /> Knowledge</p>
              <h2 className="text-base font-semibold">This is my memory.</h2>
              <p className="text-sm leading-6 text-muted-foreground">Tell me business facts in your own words. One sentence is enough, and you can update details later as you chat.</p>
              <p className="text-xs font-medium">I&apos;ll ask when a detail is missing and show you any change before I save it.</p>
              <div className="flex justify-end pt-2">
                <button onClick={goNext} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground">Teach me something <ChevronRight className="size-4" /></button>
              </div>
            </div>
          )}

          {step === 'teach_qotan' && (
            <div className="space-y-3">
              <h2 className="text-base font-semibold">Let&apos;s teach me something.</h2>
              <p className="text-sm text-muted-foreground">Tell me one thing customers should know. I&apos;ll ask if a detail is unclear.</p>
              <p className="text-xs text-muted-foreground/70">Example: “We deliver across Lagos.”</p>
              <div className="flex gap-2">
                <input
                  value={teachInput}
                  onChange={(e) => setTeachInput(e.target.value)}
                  aria-label="Business fact to teach QOTAN"
                  placeholder="We deliver across Lagos."
                  className="flex-1 rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none focus:border-ring"
                />
                <button onClick={handleTeach} disabled={teachBusy || !teachInput.trim() || !!teachProposalId} className="rounded-lg bg-primary px-4 text-xs font-semibold text-white disabled:opacity-50">{teachBusy ? 'Saving…' : 'Review'}</button>
              </div>
              {teachResult && (
                <div aria-live="polite" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2.5 text-xs">
                  <p className="font-medium">{teachProposalId ? 'Review this update:' : teachSaved ? 'Saved:' : 'What happened:'}</p>
                  <p className="mt-1 text-muted-foreground">{teachResult}</p>
                  {teachProposalId && (
                    <div className="mt-3 flex gap-2">
                      <button onClick={() => handleTeachDecision('confirm')} disabled={teachBusy} className="rounded-md bg-primary px-3 py-1.5 font-semibold text-white disabled:opacity-50">Confirm &amp; save</button>
                      <button onClick={() => handleTeachDecision('reject')} disabled={teachBusy} className="rounded-md border border-border bg-background px-3 py-1.5 font-semibold disabled:opacity-50">Discard</button>
                    </div>
                  )}
                </div>
              )}
              <div className="flex justify-between pt-1">
                <button onClick={goNext} className="text-xs text-muted-foreground underline">Skip</button>
                <button onClick={goNext} disabled={!teachSaved} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">Continue <ChevronRight className="size-4" /></button>
              </div>
            </div>
          )}

          {step === 'connect_channel' && (
            <div className="space-y-3">
              <p className="q-label text-primary flex items-center gap-2"><MessageSquare className="size-3.5" /> Connect Channel</p>
              <h2 className="text-base font-semibold">Connect a messaging channel.</h2>
              <p className="text-sm leading-6 text-muted-foreground">Let your customers reach you where they already are — WhatsApp or Telegram. I&apos;ll handle conversations and hand off when you need to step in.</p>
              <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-2 text-xs">
                <div className="flex items-center gap-2" role="status" aria-live="polite">
                  <span className="size-5 rounded-full bg-green-100 text-green-700 grid place-items-center">W</span>
                  <div><p className="font-medium">WhatsApp</p><p className="text-muted-foreground">Business API via Meta</p></div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="size-5 rounded-full bg-blue-100 text-blue-700 grid place-items-center">T</span>
                  <div><p className="font-medium">Telegram</p><p className="text-muted-foreground">Bot API</p></div>
                </div>
              </div>
              <div className="flex justify-between pt-1">
                <button onClick={goNext} className="text-xs text-muted-foreground underline">Skip for now</button>
                <button onClick={() => { onNavigate('Integrations'); goNext() }} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground">Connect a channel <ChevronRight className="size-4" /></button>
              </div>
            </div>
          )}

          {step === 'import_data' && (
            <div className="space-y-3">
              <p className="q-label text-primary flex items-center gap-2"><Upload className="size-3.5" /> Import Your Data</p>
              <h2 className="text-base font-semibold">Bring in products, FAQs and policies from CSV.</h2>
              <p className="text-sm leading-6 text-muted-foreground">Upload a CSV with columns like name, SKU, price, description. I&apos;ll preview and import it so you don&apos;t have to enter everything manually.</p>
              <div className="flex justify-between pt-1">
                <button onClick={goNext} className="text-xs text-muted-foreground underline">Skip</button>
                <button onClick={() => { onNavigate('Knowledge'); goNext() }} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground">Import from CSV <ChevronRight className="size-4" /></button>
              </div>
            </div>
          )}

          {step === 'automations' && (
            <div className="space-y-3">
              <p className="q-label text-primary flex items-center gap-2"><Waypoints className="size-3.5" /> Automations</p>
              <h2 className="text-base font-semibold">This is where you let me handle repetitive work.</h2>
              <p className="text-sm leading-6 text-muted-foreground">Customer message → QOTAN → response, or low inventory → alert. You can create rules that tell me what to do automatically.</p>
              <div className="flex justify-end pt-2">
                <button onClick={goNext} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground">Got it <ChevronRight className="size-4" /></button>
              </div>
            </div>
          )}

          {step === 'command_console' && (
            <div className="space-y-3">
              <p className="q-label text-primary flex items-center gap-2"><Command className="size-3.5" /> Command Console</p>
              <h2 className="text-base font-semibold">And this is how you call me from anywhere.</h2>
              <p className="text-sm leading-6 text-muted-foreground">Press <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-xs">⌘K</kbd> to open the command console.</p>
              <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
                Try asking: <span className="font-medium">“What can you help me with?”</span>
              </div>
              <div className="flex justify-end pt-2">
                <button onClick={goNext} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground">Try it <ChevronRight className="size-4" /></button>
              </div>
            </div>
          )}

          {step === 'first_ai_interaction' && (
            <div className="space-y-3">
              <h2 className="text-base font-semibold flex items-center gap-2"><Sparkles className="size-4 text-primary" /> Now let&apos;s talk.</h2>
              <p className="text-sm text-muted-foreground">Ask me anything — this is the real QOTAN streaming live.</p>
              <div className="grid gap-1.5">
                {["What can you help me with?","How can you help me sell more?","What do you know about my business?"].map((p) => (
                  <button key={p} onClick={() => { setAiPrompt(p); handleFirstAi(p) }} className="rounded-lg border border-border bg-card px-3 py-2 text-left text-xs hover:bg-muted">
                    {p}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  aria-label="Question for QOTAN"
                  placeholder="Type a question…"
                  className="flex-1 rounded-lg border border-input px-3 py-2 text-sm outline-none focus:border-ring"
                  onKeyDown={(e) => { if (e.key === 'Enter') handleFirstAi(aiPrompt) }}
                />
                <button onClick={() => handleFirstAi(aiPrompt)} disabled={aiSending || !aiPrompt.trim()} className="rounded-lg bg-primary px-4 text-xs font-semibold text-white disabled:opacity-50">
                  {aiSending ? 'Thinking…' : 'Ask'}
                </button>
              </div>
              {(aiResponse || aiError) && (
                <div aria-live={aiError ? 'assertive' : 'polite'} className={`rounded-xl px-3.5 py-3 text-xs leading-6 ${aiError ? 'border border-destructive/30 bg-destructive/10 text-destructive' : 'bg-muted'}`}>
                  {aiError ? (
                    <>
                      <p>Something interrupted my response.</p>
                      <div className="mt-2 flex gap-2">
                        <button onClick={() => handleFirstAi(aiPrompt)} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white">Try again</button>
                        <button onClick={goNext} className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold">Continue exploring</button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground mb-1"><QotanCore state={aiSending ? 'thinking' : 'success'} size="xs" /> QOTAN</div>
                      <p className="whitespace-pre-wrap">{aiResponse}{aiSending && <span className="ml-1 inline-block size-2 animate-pulse rounded-full bg-primary" />}</p>
                    </>
                  )}
                </div>
              )}
              {aiResponse && !aiSending && (
                <div className="rounded-lg border border-border bg-card p-3 text-xs leading-5 text-muted-foreground">
                  <p className="flex items-center gap-2 font-medium text-foreground"><Lightbulb className="size-3.5" /> You don&apos;t need special commands. Just tell me what you need.</p>
                  <p className="mt-1">Examples: “How many customers bought this month?” • “Help me write a promotion.” • “Tell me what I should focus on today.”</p>
                </div>
              )}
              <div className="flex justify-between pt-1">
                <button onClick={handleSkip} className="text-xs text-muted-foreground underline">Skip</button>
                <button onClick={goNext} disabled={!aiResponse || aiSending} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">Finish <ChevronRight className="size-4" /></button>
              </div>
            </div>
          )}

          {step === 'go_live_checklist' && (
            <div className="space-y-3">
              <p className="q-label text-primary flex items-center gap-2"><CheckCircle2 className="size-3.5" /> Go-Live Checklist</p>
              <h2 className="text-base font-semibold">Final check before going live.</h2>
              <p className="text-sm leading-6 text-muted-foreground">Make sure everything is set up and test one more time.</p>
              <div className="space-y-2 text-xs">
                <p className="sr-only" role="status" aria-live="polite">
                  {goLiveLoading
                    ? 'Loading go-live checklist.'
                    : `${goLiveChecks.filter((check) => check.passed).length} of ${goLiveChecks.length} checklist items complete.`}
                </p>
                {goLiveLoading ? (
                  <div className="flex items-center gap-2">
                    <span className="size-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                    <span className="text-muted-foreground">Loading checklist...</span>
                  </div>
                ) : (
                  goLiveChecks.map((item) => (
                    <div key={item.id} className="flex items-center gap-2">
                      <span className={`size-4 rounded border grid place-items-center ${item.passed ? 'border-success/30 bg-success/10 text-success' : 'border-destructive/30 bg-destructive/10 text-destructive'}`}>
                        {item.passed ? (
                          <CheckCircle2 className="size-2.5" />
                        ) : (
                          <span className="size-2.5">✕</span>
                        )}
                      </span>
                      <span>{item.label}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="flex justify-between pt-2">
                <button onClick={goNext} className="text-xs text-muted-foreground underline">Go back</button>
                <button onClick={goNext} disabled={goLiveLoading || goLiveChecks.some(c => !c.passed)} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">
                  Go live <ChevronRight className="size-4" />
                </button>
              </div>
            </div>
          )}

          {step === 'complete' && (
            <div className="space-y-3 text-center">
              <QotanCore state="success" size="lg" />
              <h2 className="text-base font-semibold">You&apos;re all set.</h2>
              <p className="text-sm text-muted-foreground">You can always ask “Show me around” or “How do I use this?” — I&apos;ll know where you are and guide you.</p>
              <button onClick={onExit} className="mx-auto inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-6 text-xs font-semibold text-primary-foreground">Start using QOTAN</button>
            </div>
          )}
        </div>

        {/* Progress dots */}
        <div className="mt-4 flex items-center gap-1.5" aria-hidden="true">
          {STEP_ORDER.filter(s => s !== 'complete').map((s) => (
            <span key={s} className={`h-1.5 rounded-full transition-all ${s === step ? 'w-6 bg-white' : STEP_ORDER.indexOf(s) < STEP_ORDER.indexOf(step) ? 'w-1.5 bg-white/60' : 'w-1.5 bg-white/25'}`} />
          ))}
        </div>

        {/* Close */}
        <button onClick={handleSkip} aria-label="Close tour" className="absolute right-4 top-4 grid size-9 place-items-center rounded-full bg-black/40 text-white backdrop-blur">
          <X className="size-4" />
        </button>
      </div>
    </div>
  )
}

export function useOnboardingState(businessId: string | null) {
  const [state, setState] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!businessId) { setLoading(false); return }
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/businesses/${businessId}/onboarding`)
        const data = await res.json()
        if (!cancelled && res.ok) setState(data.data.onboarding_state)
        else if (!cancelled) {
          const ls = localStorage.getItem(`qotan:onboarding:${businessId}`)
          setState(ls ?? 'not_started')
        }
      } catch {
        const ls = typeof window !== 'undefined' ? localStorage.getItem(`qotan:onboarding:${businessId}`) : null
        if (!cancelled) setState(ls ?? 'not_started')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [businessId])

  return { state, loading, setState }
}
