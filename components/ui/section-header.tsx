import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

/**
 * Page-level header. The kicker line carries the system context ("OPERATE /
 * SALES"), the title carries the moment, the lede explains what QOTAN is
 * doing for you on this screen.
 */
export function SectionHeader({
  kicker,
  title,
  lede,
  actions,
  className,
}: {
  kicker?: string
  title: string
  lede?: string
  actions?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('mb-7 flex flex-wrap items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        {kicker && <p className="q-label mb-2">{kicker}</p>}
        <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.03em]">{title}</h1>
        {lede && <p className="mt-1.5 max-w-2xl text-[13px] leading-6 text-muted-foreground">{lede}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}
