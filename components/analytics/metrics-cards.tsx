'use client'

import type { ReactNode } from 'react'
import { TrendingUp, TrendingDown, Minus } from 'lucide-react'

interface MetricCardProps {
  label: string
  value: string
  changePercent: number | null
  subtitle?: string
  icon?: ReactNode
}

export function MetricCard({ label, value, changePercent, subtitle, icon }: MetricCardProps) {
  return (
    <div className="rounded-xl border border-[#e8e8ee] bg-white p-5">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-[11px] font-medium uppercase tracking-[.1em] text-[#9a9ba7]">{label}</span>
        {icon && <span className="text-[#9a9ba7]">{icon}</span>}
      </div>
      <p className="text-[22px] font-semibold tracking-[-.03em] text-[#202127]">{value}</p>
      <div className="mt-2 flex items-center gap-2">
        {changePercent !== null ? (
          <>
            {changePercent > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-[#e6f9ed] px-1.5 py-0.5 text-[10px] font-semibold text-[#1a7f37]">
                <TrendingUp className="size-3" />
                +{changePercent.toFixed(1)}%
              </span>
            ) : changePercent < 0 ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-[#fce8e8] px-1.5 py-0.5 text-[10px] font-semibold text-[#cf222e]">
                <TrendingDown className="size-3" />
                {changePercent.toFixed(1)}%
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-md bg-[#f1f1f5] px-1.5 py-0.5 text-[10px] font-semibold text-[#656671]">
                <Minus className="size-3" />
                0.0%
              </span>
            )}
            <span className="text-[10px] text-[#9a9ba7]">vs previous period</span>
          </>
        ) : (
          <span className="text-[10px] text-[#9a9ba7]">No previous data</span>
        )}
      </div>
      {subtitle && <p className="mt-1 text-[11px] text-[#9a9ba7]">{subtitle}</p>}
    </div>
  )
}

interface MetricsGridProps {
  children: ReactNode
}

export function MetricsGrid({ children }: MetricsGridProps) {
  return <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">{children}</div>
}
