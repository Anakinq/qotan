import type { ElementType, HTMLAttributes, ReactNode } from 'react'

import { cn } from '@/lib/utils'

type SurfaceLevel = 'base' | 'raised' | 'sunken' | 'accent'

/**
 * The single surface primitive. Everything that reads as a panel, card, or
 * sheet renders through this so elevation stays coherent across the product.
 */
export function Surface({
  level = 'raised',
  as: Tag = 'div',
  className,
  ...props
}: HTMLAttributes<HTMLElement> & { level?: SurfaceLevel; as?: ElementType }) {
  return (
    <Tag
      className={cn(
        'rounded-xl border border-border',
        level === 'raised' && 'bg-card',
        level === 'base' && 'bg-background',
        level === 'sunken' && 'border-transparent bg-muted/60',
        level === 'accent' && 'border-primary/25 bg-primary/[0.07]',
        className,
      )}
      {...props}
    />
  )
}

/** Section header used at the top of every primary surface. */
export function SurfaceHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string
  description?: string
  actions?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h3 className="text-sm font-semibold tracking-[-0.01em]">{title}</h3>
        {description && <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}
