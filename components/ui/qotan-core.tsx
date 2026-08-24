import { cn } from '@/lib/utils'

/**
 * The QOTAN presence — a minimal energy core that renders the assistant's
 * operating state across the interface. Abstract by design: intelligence,
 * not decoration.
 */
export type CoreState = 'idle' | 'thinking' | 'analyzing' | 'acting' | 'success' | 'warning' | 'error'

const STATE_META: Record<CoreState, { label: string; color: string }> = {
  idle: { label: 'Standing by', color: 'var(--core)' },
  thinking: { label: 'Thinking', color: 'var(--core-strong)' },
  analyzing: { label: 'Analyzing', color: 'var(--info)' },
  acting: { label: 'Acting', color: 'var(--primary)' },
  success: { label: 'Complete', color: 'var(--success)' },
  warning: { label: 'Needs attention', color: 'var(--warning)' },
  error: { label: 'Error', color: 'var(--destructive)' },
}

const SIZE_PX = { xs: 14, sm: 18, md: 26, lg: 38 } as const

export function QotanCore({
  state = 'idle',
  size = 'md',
  className,
}: {
  state?: CoreState
  size?: keyof typeof SIZE_PX
  className?: string
}) {
  const px = SIZE_PX[size]
  const meta = STATE_META[state]
  const busy = state === 'thinking' || state === 'acting'
  const alert = state === 'warning' || state === 'error'

  return (
    <span
      role="img"
      aria-label={`QOTAN status: ${meta.label}`}
      data-state={state}
      className={cn('relative inline-grid shrink-0 place-items-center', className)}
      style={{ width: px, height: px }}
    >
      {/* Ambient field */}
      <span
        aria-hidden
        className={cn(
          'absolute inset-0 rounded-full blur-[6px] transition-opacity duration-500',
          state === 'idle' && 'q-idle opacity-60',
          busy && 'q-ping-soft',
          alert && !busy && 'q-idle',
        )}
        style={{ background: meta.color, opacity: state === 'idle' ? undefined : 0.55 }}
      />

      {/* Attention ring */}
      {alert && (
        <span
          aria-hidden
          className="q-ping-soft absolute inset-0 rounded-full border"
          style={{ borderColor: meta.color }}
        />
      )}

      {/* Orbit track */}
      <svg viewBox="0 0 24 24" width={px} height={px} aria-hidden className="relative">
        <circle cx="12" cy="12" r="8.6" fill="none" stroke={meta.color} strokeOpacity="0.3" strokeWidth="1" />
        {(busy || state === 'analyzing') && (
          <circle
            cx="12"
            cy="12"
            r="8.6"
            fill="none"
            stroke={meta.color}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeDasharray={state === 'analyzing' ? '10 44' : '16 38'}
            className={state === 'analyzing' ? '' : 'q-spin'}
            style={{
              transformOrigin: '12px 12px',
              ...(state === 'analyzing' ? { animation: 'q-spin 2.4s linear infinite' } : {}),
            }}
          />
        )}
        {/* Core */}
        <circle cx="12" cy="12" r={busy ? 4 : 3.4} fill={meta.color} className="transition-all duration-300" />
      </svg>
    </span>
  )
}

/** Compact "QOTAN · state" readout for headers and rails. */
export function CoreStatusLine({ state = 'idle', className }: { state?: CoreState; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <QotanCore state={state} size="sm" />
      <span className="q-label">
        <span className="text-foreground">QOTAN</span>
        <span aria-hidden> · </span>
        {STATE_META[state].label}
      </span>
    </span>
  )
}

export { STATE_META as CORE_STATE_META }
