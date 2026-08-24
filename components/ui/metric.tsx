import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

/**
 * A live metric. Numbers render in the mono readout face; deltas and
 * QOTAN's reading of the number travel with it, because a number without
 * interpretation is just decoration.
 */
export function Metric({
  label,
  value,
  hint,
  delta,
  deltaTone = 'neutral',
  className,
}: {
  label: string
  value: ReactNode
  hint?: string
  delta?: string
  deltaTone?: 'neutral' | 'success' | 'warning' | 'danger'
  className?: string
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <p className="q-label truncate">{label}</p>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="q-num truncate text-[26px] leading-none font-semibold tracking-[-0.02em]">{value}</span>
        {delta && (
          <span
            className={cn(
              'text-[11px] font-semibold',
              deltaTone === 'success' && 'text-success',
              deltaTone === 'warning' && 'text-warning',
              deltaTone === 'danger' && 'text-destructive',
              deltaTone === 'neutral' && 'text-muted-foreground',
            )}
          >
            {delta}
          </span>
        )}
      </div>
      {hint && <p className="mt-1.5 truncate text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  )
}
