'use server'

import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'

export type DailyCount = { date: string; count: number }

export type AnalyticsData = {
  registrationTrend: DailyCount[]
  consumptionTrend: DailyCount[]
  dau: number
  mau: number
  totalUsers: number
  totalConsumed: number
}

export async function getAnalyticsData(): Promise<AnalyticsData> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error('Permission denied')
  }

  const adminSupabase = getSupabaseAdmin()

  const now = new Date()
  const today = now.toISOString().slice(0, 10)
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)

  const { data: usersData } = await adminSupabase.auth.admin.listUsers({ page: 1, perPage: 1000 })
  const allUsers = usersData?.users ?? []
  const totalUsers = (usersData && 'total' in usersData ? usersData.total : null) || allUsers.length

  const registrationMap = new Map<string, number>()
  let dau = 0
  let mau = 0

  for (const u of allUsers) {
    if (u.created_at) {
      const d = u.created_at.slice(0, 10)
      if (d >= thirtyDaysAgo) {
        registrationMap.set(d, (registrationMap.get(d) || 0) + 1)
      }
    }
    if (u.last_sign_in_at) {
      const signInDate = u.last_sign_in_at.slice(0, 10)
      if (signInDate === today) dau++
      if (signInDate >= thirtyDaysAgo) mau++
    }
  }

  const registrationTrend: DailyCount[] = []
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    registrationTrend.push({ date: d, count: registrationMap.get(d) || 0 })
  }

  const { data: txData } = await adminSupabase
    .from('credit_transactions')
    .select('amount, created_at')
    .eq('source', 'generation_reserve')
    .gte('created_at', thirtyDaysAgo + 'T00:00:00.000Z')
    .order('created_at', { ascending: true })

  const consumptionMap = new Map<string, number>()
  let totalConsumed = 0
  for (const tx of txData ?? []) {
    const d = tx.created_at.slice(0, 10)
    const cost = Math.abs(tx.amount)
    consumptionMap.set(d, (consumptionMap.get(d) || 0) + cost)
    totalConsumed += cost
  }

  const consumptionTrend: DailyCount[] = []
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
    consumptionTrend.push({ date: d, count: consumptionMap.get(d) || 0 })
  }

  return {
    registrationTrend,
    consumptionTrend,
    dau,
    mau,
    totalUsers,
    totalConsumed,
  }
}
