'use client'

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

const CHART_COLORS = ['#5956d6', '#4f4bc9', '#7c79e3', '#9b99ed', '#b8b6f4', '#d5d4f9', '#e8e8ff']

interface RevenueChartProps {
  data: any[]
  title: string
  height?: number
}

export function RevenueLineChart({ data, title, height = 300 }: RevenueChartProps) {
  if (data.length === 0) {
    return <EmptyChart title={title} />
  }

  return (
    <div className="rounded-xl border border-[#e8e8ee] bg-white p-5">
      <h3 className="mb-4 text-[13px] font-semibold text-[#202127]">{title}</h3>
      <ResponsiveContainer width="100%" height={height}>
        <LineChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f5" />
          <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#9a9ba7' }} />
          <YAxis tick={{ fontSize: 11, fill: '#9a9ba7' }} />
          <Tooltip
            contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e8e8ee' }}
          />
          <Line type="monotone" dataKey="revenue" stroke="#5956d6" strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

export function OrderVolumeChart({ data, title, height = 300 }: RevenueChartProps) {
  if (data.length === 0) {
    return <EmptyChart title={title} />
  }

  return (
    <div className="rounded-xl border border-[#e8e8ee] bg-white p-5">
      <h3 className="mb-4 text-[13px] font-semibold text-[#202127]">{title}</h3>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f5" />
          <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#9a9ba7' }} />
          <YAxis tick={{ fontSize: 11, fill: '#9a9ba7' }} />
          <Tooltip
            contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e8e8ee' }}
          />
          <Bar dataKey="count" fill="#5956d6" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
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
    <div className="rounded-xl border border-[#e8e8ee] bg-white p-5">
      <h3 className="mb-4 text-[13px] font-semibold text-[#202127]">{title}</h3>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} layout="vertical">
          <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f5" />
          <XAxis type="number" tick={{ fontSize: 11, fill: '#9a9ba7' }} />
          <YAxis type="category" dataKey="name" tick={{ fontSize: 11, fill: '#9a9ba7' }} width={120} />
          <Tooltip
            contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e8e8ee' }}
          />
          <Bar dataKey="value" fill="#5956d6" radius={[0, 4, 4, 0]} name={valueLabel} />
        </BarChart>
      </ResponsiveContainer>
    </div>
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
    <div className="rounded-xl border border-[#e8e8ee] bg-white p-5">
      <h3 className="mb-4 text-[13px] font-semibold text-[#202127]">{title}</h3>
      <ResponsiveContainer width="100%" height={height}>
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
          >
            {data.map((_, index) => (
              <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
            ))}
          </Pie>
          <Tooltip
            contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e8e8ee' }}
          />
          <Legend
            wrapperStyle={{ fontSize: 11 }}
            formatter={(value: string) => <span className="text-[#656671]">{value}</span>}
          />
        </PieChart>
      </ResponsiveContainer>
    </div>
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
    <div className="rounded-xl border border-[#e8e8ee] bg-white p-5">
      <h3 className="mb-4 text-[13px] font-semibold text-[#202127]">{title}</h3>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f5" />
          <XAxis dataKey="channel" tick={{ fontSize: 11, fill: '#9a9ba7' }} />
          <YAxis tick={{ fontSize: 11, fill: '#9a9ba7' }} />
          <Tooltip contentStyle={{ fontSize: 12, borderRadius: 8, border: '1px solid #e8e8ee' }} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Bar dataKey="published" fill="#1a7f37" radius={[4, 4, 0, 0]} name="Published" />
          <Bar dataKey="failed" fill="#cf222e" radius={[4, 4, 0, 0]} name="Failed" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

function EmptyChart({ title }: { title: string }) {
  return (
    <div className="rounded-xl border border-[#e8e8ee] bg-white p-5">
      <h3 className="mb-4 text-[13px] font-semibold text-[#202127]">{title}</h3>
      <div className="flex h-[200px] items-center justify-center text-[12px] text-[#9a9ba7]">
        No data available for this period
      </div>
    </div>
  )
}
