'use server'

import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'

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

export async function getAnalyticsData(): Promise<AnalyticsData> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error('Permission denied')
  }

  const { data, error } = await getSupabaseAdmin().rpc('admin_usage_metrics')
  if (error || !data) throw new Error('Admin usage metrics unavailable')
  return data as AnalyticsData
}
