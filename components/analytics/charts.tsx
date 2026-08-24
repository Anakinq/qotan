'use client'

import type { CSSProperties, ReactNode } from 'react'
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts'

/* CSS custom properties resolve in SVG paint attributes, keeping every chart on-theme. */
const CHART_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)']

const GRID_STROKE = 'var(--border)'
const TICK_STYLE = { fontSize: 11, fill: 'var(--muted-foreground)' }
const TOOLTIP_STYLE: CSSProperties = {
  fontSize: 12,
  borderRadius: 10,
  border: '1px solid var(--border)',
  background: 'var(--popover)',
  color: 'var(--popover-foreground)',
  boxShadow: '0 12px 32px rgb(0 0 0 / 0.35)',
}

interface RevenueChartProps {
  data: any[]
  title: string
  height?: number
}

function ChartFrame({ title, children, height }: { title: string; children: ReactNode; height: number }) {
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <h3 className="mb-4 text-[13px] font-semibold">{title}</h3>
      <div style={{ height }}>
        {children}
      </div>
    </div>
  )
}

export function RevenueLineChart({ data, title, height = 300 }: RevenueChartProps) {
  if (data.length === 0) {
    return <EmptyChart title={title} />
  }

  return (
    <ChartFrame title={title} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
          <XAxis dataKey="period" tick={TICK_STYLE} axisLine={false} tickLine={false} dy={8} />
          <YAxis tick={TICK_STYLE} axisLine={false} tickLine={false} width={44} />
          <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ stroke: GRID_STROKE }} />
          <Line type="monotone" dataKey="revenue" stroke="var(--chart-1)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
        </LineChart>
      </ResponsiveContainer>
    </ChartFrame>
  )
}

export function OrderVolumeChart({ data, title, height = 300 }: RevenueChartProps) {
  if (data.length === 0) {
    return <EmptyChart title={title} />
  }

  return (
    <ChartFrame title={title} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
          <XAxis dataKey="period" tick={TICK_STYLE} axisLine={false} tickLine={false} dy={8} />
          <YAxis tick={TICK_STYLE} axisLine={false} tickLine={false} width={44} />
          <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: 'var(--muted)', opacity: 0.5 }} />
          <Bar dataKey="count" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={36} />
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  )
}

interface BarChartProps {
  data: { name: string; value: number }[]
  title: string
  height?: number
  valueLabel?: string
}

export function HorizontalBarChart({ data, title, height = 300, valueLabel = 'Value' }: BarChartProps) {
  if (data.length === 0) {
    return <EmptyChart title={title} />
  }

  return (
    <ChartFrame title={title} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical">
          <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} horizontal={false} />
          <XAxis type="number" tick={TICK_STYLE} axisLine={false} tickLine={false} />
          <YAxis type="category" dataKey="name" tick={TICK_STYLE} axisLine={false} tickLine={false} width={120} />
          <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: 'var(--muted)', opacity: 0.5 }} />
          <Bar dataKey="value" fill="var(--chart-2)" radius={[0, 4, 4, 0]} name={valueLabel} maxBarSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  )
}

interface PieChartProps {
  data: { name: string; value: number }[]
  title: string
  height?: number
}

export function SegmentPieChart({ data, title, height = 300 }: PieChartProps) {
  if (data.length === 0) {
    return <EmptyChart title={title} />
  }

  return (
    <ChartFrame title={title} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            cx="50%"
            cy="50%"
            innerRadius={60}
            outerRadius={100}
            paddingAngle={3}
            dataKey="value"
            nameKey="name"
            strokeWidth={0}
          >
            {data.map((_, index) => (
              <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
            ))}
          </Pie>
          <Tooltip contentStyle={TOOLTIP_STYLE} />
          <Legend
            wrapperStyle={{ fontSize: 11 }}
            formatter={(value: string) => <span className="text-muted-foreground">{value}</span>}
          />
        </PieChart>
      </ResponsiveContainer>
    </ChartFrame>
  )
}

interface ChannelBarChartProps {
  data: { channel: string; published: number; failed: number }[]
  title: string
  height?: number
}

export function ChannelBarChart({ data, title, height = 300 }: ChannelBarChartProps) {
  if (data.length === 0) {
    return <EmptyChart title={title} />
  }

  return (
    <ChartFrame title={title} height={height}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
          <XAxis dataKey="channel" tick={TICK_STYLE} axisLine={false} tickLine={false} dy={8} />
          <YAxis tick={TICK_STYLE} axisLine={false} tickLine={false} width={44} />
          <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: 'var(--muted)', opacity: 0.5 }} />
          <Legend wrapperStyle={{ fontSize: 11 }} iconType="circle" iconSize={8} />
          <Bar dataKey="published" fill="var(--success)" radius={[4, 4, 0, 0]} name="Published" maxBarSize={28} />
          <Bar dataKey="failed" fill="var(--destructive)" radius={[4, 4, 0, 0]} name="Failed" maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </ChartFrame>
  )
}

function EmptyChart({ title }: { title: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <h3 className="mb-4 text-[13px] font-semibold">{title}</h3>
      <div className="flex h-[200px] items-center justify-center text-[12px] text-muted-foreground">No data available for this period</div>
    </div>
  )
}
