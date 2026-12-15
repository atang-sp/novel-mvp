'use client'

import {
  ResponsiveContainer,
  AreaChart,
  Area,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  BarChart,
  Bar,
  Legend,
} from 'recharts'
import { useTranslations } from 'next-intl'
import type { DailyCount } from './actions'
import type {
  DailyGenerationPeriodPoint,
  DailyTokenUsage,
  DailyTrend30dPoint,
  TrialDailyPoint,
} from '@/lib/admin-analytics-types'

function formatDateLabel(date: string) {
  return date.slice(5)
}

function formatCompactNumber(value: number) {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(value)
}

export function RegistrationChart({ data }: { data: DailyCount[] }) {
  const t = useTranslations('AdminAnalytics')
  return (
    <ResponsiveContainer width="100%" height={260}>
      <AreaChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
        <XAxis dataKey="date" tickFormatter={formatDateLabel} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <Tooltip labelFormatter={v => String(v)} formatter={(v) => [String(v ?? 0), t('registrationTrend')]} />
        <Area type="monotone" dataKey="count" stroke="#3b82f6" fill="#dbeafe" strokeWidth={2} />
      </AreaChart>
    </ResponsiveContainer>
  )
}

export type ConsumptionChartPoint = DailyCount & {
  grossReserved?: number
  refundedCredits?: number
}

export function ConsumptionChart({ data }: { data: ConsumptionChartPoint[] }) {
  const t = useTranslations('AdminAnalytics')
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
        <XAxis dataKey="date" tickFormatter={formatDateLabel} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <Tooltip
          labelFormatter={v => String(v)}
          formatter={(v, _name, item) => {
            const payload = item?.payload as ConsumptionChartPoint | undefined
            if (payload && typeof payload.grossReserved === 'number' && typeof payload.refundedCredits === 'number') {
              return [
                `${String(v ?? 0)} (${t('charts.reserved')}: ${payload.grossReserved}, ${t('charts.refunded')}: ${payload.refundedCredits})`,
                t('consumptionTrend'),
              ]
            }
            return [String(v ?? 0), t('consumptionTrend')]
          }}
        />
        <Bar dataKey="count" fill="#f59e0b" radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}

export function UserActivityChart({ data }: { data: DailyTrend30dPoint[] }) {
  const t = useTranslations('AdminAnalytics')
  return (
    <ResponsiveContainer width="100%" height={260}>
      <ComposedChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
        <XAxis dataKey="date" tickFormatter={formatDateLabel} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <Tooltip labelFormatter={v => String(v)} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Area
          type="monotone"
          dataKey="registrations"
          name={t('charts.registrations')}
          stroke="#3b82f6"
          fill="#dbeafe"
          strokeWidth={2}
        />
        <Line
          type="monotone"
          dataKey="activeWriters"
          name={t('charts.activeWriters')}
          stroke="#8b5cf6"
          strokeWidth={2}
          dot={false}
        />
        <Line
          type="monotone"
          dataKey="chaptersSaved"
          name={t('charts.chaptersSaved')}
          stroke="#10b981"
          strokeWidth={2}
          dot={false}
        />
      </ComposedChart>
    </ResponsiveContainer>
  )
}

export function GenerationOutcomeChart({ data }: { data: DailyGenerationPeriodPoint[] }) {
  const t = useTranslations('AdminAnalytics')
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
        <XAxis dataKey="date" tickFormatter={formatDateLabel} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <Tooltip labelFormatter={v => String(v)} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="succeeded" stackId="gen" name={t('charts.succeeded')} fill="#10b981" />
        <Bar dataKey="refunded" stackId="gen" name={t('charts.refunded')} fill="#f59e0b" />
        <Bar dataKey="failed" stackId="gen" name={t('charts.failed')} fill="#f43f5e" radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}

export function TokenUsageTrendChart({ data }: { data: DailyTokenUsage[] }) {
  const t = useTranslations('AdminAnalytics')
  const chartData = data.map(item => ({
    date: item.date,
    uncachedInput: Math.max(0, item.input - item.cached),
    cached: item.cached,
    output: item.output,
  }))

  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={chartData} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
        <XAxis dataKey="date" tickFormatter={formatDateLabel} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <YAxis tickFormatter={formatCompactNumber} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <Tooltip labelFormatter={v => String(v)} formatter={(v) => Number(v ?? 0).toLocaleString()} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="uncachedInput" stackId="tok" name={t('charts.uncachedInput')} fill="#3b82f6" />
        <Bar dataKey="cached" stackId="tok" name={t('charts.cachedInput')} fill="#14b8a6" />
        <Bar dataKey="output" stackId="tok" name={t('charts.output')} fill="#f59e0b" radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}

export function TrialTrendChart({ data }: { data: TrialDailyPoint[] }) {
  const t = useTranslations('AdminAnalytics')
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
        <XAxis dataKey="date" tickFormatter={formatDateLabel} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <Tooltip labelFormatter={v => String(v)} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="opens" name={t('charts.trialOpens')} fill="#a8a29e" radius={[2, 2, 0, 0]} />
        <Bar dataKey="starts" name={t('charts.trialStarts')} fill="#3b82f6" radius={[2, 2, 0, 0]} />
        <Bar dataKey="writes" name={t('charts.trialWrites')} fill="#10b981" radius={[2, 2, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}

export function ForumDailyChart({
  data,
}: {
  data: Array<{ date: string; conversions: number; points: number; credits: number }>
}) {
  const t = useTranslations('AdminForumCredits')
  return (
    <ResponsiveContainer width="100%" height={180}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
        <XAxis dataKey="date" tickFormatter={formatDateLabel} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} stroke="#a8a29e" />
        <Tooltip labelFormatter={v => String(v)} />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="credits" name={t('credits')} fill="#f59e0b" radius={[3, 3, 0, 0]} />
        <Bar dataKey="conversions" name={t('completed')} fill="#10b981" radius={[3, 3, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  )
}
