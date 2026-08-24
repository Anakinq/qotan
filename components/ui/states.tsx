import type { ComponentType, ReactNode } from 'react'

import { cn } from '@/lib/utils'

/** Empty state — quiet, instructive, never apologetic. */
export function EmptyState({
  title,
  description,
  action,
  icon: Icon,
  className,
}: {
  title: string
  description?: string
  action?: ReactNode
  icon?: ComponentType<{ className?: string }>
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      {Icon && (
        <div className="mb-4 grid size-11 place-items-center rounded-xl border border-border bg-muted/60">
          <Icon className="size-5 text-muted-foreground" />
        </div>
      )}
      <p className="text-sm font-semibold">{title}</p>
      {description && <p className="mt-1.5 max-w-sm text-xs leading-5 text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

/** Inline error note with the single danger dialect. */
export function ErrorNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      role="alert"
      className={cn('rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive', className)}
    >
      {children}
    </div>
  )
}

/** Success note. */
export function SuccessNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div role="status" className={cn('rounded-lg border border-success/30 bg-success/10 px-3 py-2.5 text-xs text-success', className)}>
      {children}
    </div>
  )
}

/** Loading placeholder that keeps layout stable while data arrives. */
export function SkeletonLine({ className }: { className?: string }) {
  return <div aria-hidden className={cn('q-shimmer rounded-md bg-muted-foreground/15', className)} />
}
