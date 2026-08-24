'use client'

import { useCallback, useEffect, useState } from 'react'

interface Props {
  targetId: string | null
  onClose?: () => void
}

// Reusable spotlight overlay — dim + cutout + highlight
export function QotanSpotlight({ targetId, onClose }: Props) {
  const [rect, setRect] = useState<DOMRect | null>(null)
  const [prefersReduced, setPrefersReduced] = useState(false)

  const update = useCallback(() => {
    if (!targetId) { setRect(null); return }
    const el = document.querySelector(`[data-tour-id="${targetId}"]`) as HTMLElement | null
    if (!el) { setRect(null); return }
    setRect(el.getBoundingClientRect())
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [targetId])

  useEffect(() => {
    if (typeof window !== 'undefined') setPrefersReduced(window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [update])

  if (!targetId || !rect) return null

  return (
    <>
      <div className="fixed inset-0 z-30 bg-black/55 backdrop-blur-[1px]" onClick={onClose} aria-hidden />
      <div
        className="pointer-events-none fixed z-30 rounded-xl border border-white/20 shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
        style={{
          left: rect.left - 8,
          top: rect.top - 8,
          width: rect.width + 16,
          height: rect.height + 16,
          transition: prefersReduced ? 'none' : 'all 200ms ease',
        }}
        aria-hidden
      />
    </>
  )
}

export function ShowMeButton({ targetId, label = 'Show me' }: { targetId: string; label?: string }) {
  const [active, setActive] = useState(false)

  if (active) {
    return <QotanSpotlight targetId={targetId} onClose={() => setActive(false)} />
  }

  return (
    <>
      <button
        onClick={() => setActive(true)}
        className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary/90"
      >
        {label}
      </button>
      {active && <QotanSpotlight targetId={targetId} onClose={() => setActive(false)} />}
    </>
  )
}
