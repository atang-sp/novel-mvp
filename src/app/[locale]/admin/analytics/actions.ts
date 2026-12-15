'use server'

import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'
import type {
  AnalyticsPeriod,
  DetailedAnalyticsData,
  ForumCreditMetricsData,
} from '@/lib/admin-analytics-types'

export type DailyCount = { date: string; count: number }

export type AnalyticsData = {
  registrationTrend: DailyCount[]
  consumptionTrend: DailyCount[]
  signedInToday: number
  signedIn30d: number
  totalUsers: number
  netCredits30d: number
  lifetimeNetCredits: number
}

export type LegacyWritingMetricsData = {
  summary: {
    story_id: string | null
    model: string | null
    requests: number
    measured: number
    tokens: number | null
    input: number | null
    output: number | null
    cached: number | null
  }
  stories: Array<{
    story_id: string | null
    model: string | null
    requests: number
    measured: number
    tokens: number | null
    input: number | null
    output: number | null
    cached: number | null
  }>
  models: Array<{
    story_id: string | null
    model: string | null
    requests: number
    measured: number
    tokens: number | null
    input: number | null
    output: number | null
    cached: number | null
  }>
  funnel: Record<'opens' | 'opened_starts' | 'opened_completions' | 'completions' | 'continues' | 'starts' | 'thirds' | 'writes', number>
  draws: Array<{
    on_demand: boolean
    rounds: number
    attempts: number
    measured: number
    average_tokens: number | null
    one: number
    two: number
    three: number
  }>
}

export type DetailedAnalyticsResult = {
  detailed: DetailedAnalyticsData | null
  fallbackUsage: AnalyticsData | null
  fallbackWriting: LegacyWritingMetricsData | null
  forum: ForumCreditMetricsData | null
}

async function requireAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error('Permission denied')
  }
}

export async function getAnalyticsData(): Promise<AnalyticsData> {
  await requireAdmin()

  const { data, error } = await getSupabaseAdmin().rpc('admin_usage_metrics')
  if (error || !data) throw new Error('Admin usage metrics unavailable')
  return data as AnalyticsData
}

export async function getDetailedAnalyticsData(period: AnalyticsPeriod): Promise<DetailedAnalyticsResult> {
  await requireAdmin()

  const admin = getSupabaseAdmin()
  const [detailedResult, forumResult] = await Promise.all([
    admin.rpc('admin_detailed_analytics', { p_days: period }),
    admin.rpc('admin_forum_credit_metrics', { p_days: period }),
  ])

  const forum = forumResult.error || !forumResult.data
    ? null
    : (forumResult.data as ForumCreditMetricsData)

  if (!detailedResult.error && detailedResult.data) {
    return {
      detailed: detailedResult.data as DetailedAnalyticsData,
      fallbackUsage: null,
      fallbackWriting: null,
      forum,
    }
  }

  const writingDays = period === 30 ? 14 : period
  const [usageResult, writingResult] = await Promise.all([
    admin.rpc('admin_usage_metrics'),
    admin.rpc('admin_writing_metrics', { p_days: writingDays }),
  ])

  return {
    detailed: null,
    fallbackUsage: usageResult.error || !usageResult.data ? null : (usageResult.data as AnalyticsData),
    fallbackWriting: writingResult.error || !writingResult.data ? null : (writingResult.data as LegacyWritingMetricsData),
    forum,
  }
}
