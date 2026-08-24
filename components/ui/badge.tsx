import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

export type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'core'

const TONE_CLASS: Record<Tone, string> = {
  neutral: 'border-border bg-muted/70 text-muted-foreground',
  primary: 'border-primary/30 bg-primary/12 text-primary',
  success: 'border-success/30 bg-success/10 text-success',
  warning: 'border-warning/30 bg-warning/10 text-warning',
  danger: 'border-destructive/35 bg-destructive/10 text-destructive',
  info: 'border-info/30 bg-info/10 text-info',
  core: 'border-core/35 bg-core/10 text-core-strong',
}

/** Semantic status badge. One dialect for the entire product. */
export function Badge({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: Tone
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide',
        TONE_CLASS[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

/** Bare status dot for dense rows and timelines. */
export function StatusDot({ tone = 'neutral', pulse, className }: { tone?: Tone; pulse?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('relative inline-flex size-2 shrink-0 rounded-full', className)}
      style={{ background: `var(--${tone === 'danger' ? 'destructive' : tone === 'core' ? 'core' : tone})` }}
    >
      {pulse && <span className="q-ping-soft absolute inset-0 rounded-full" style={{ background: 'inherit' }} />}
    </span>
  )
}
