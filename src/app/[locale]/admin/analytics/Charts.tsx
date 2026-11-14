'use client'

import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, BarChart, Bar } from 'recharts'
import type { DailyCount } from './actions'

function formatDateLabel(date: string) {
  return date.slice(5)
}

export function RegistrationChart({ data }: { data: DailyCount[] }) {
  return (
    <ResponsiveContainer width="100%" height={280}>
      <AreaChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
        <XAxis dataKey="date" tickFormatter={formatDateLabel} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <Tooltip labelFormatter={v => String(v)} formatter={(v) => [String(v), 'New users']} />
        <Area type="monotone" dataKey="count" stroke="#3b82f6" fill="#dbeafe" strokeWidth={2} />
      </AreaChart>
    </ResponsiveContainer>
  )
}

export function ConsumptionChart({ data }: { data: DailyCount[] }) {
  return (
    <ResponsiveContainer width="100%" height={280}>
      <BarChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
        <XAxis dataKey="date" tickFormatter={formatDateLabel} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <Tooltip labelFormatter={v => String(v)} formatter={(v) => [String(v), 'Credits used']} />
        <Bar dataKey="count" fill="#f59e0b" radius={[2, 2, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}
