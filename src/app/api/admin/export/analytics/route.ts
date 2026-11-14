import { createClient } from '@/utils/supabase/server'
import { isAdminUser } from '@/lib/admin-auth'
import { NextResponse } from 'next/server'
import { getAnalyticsData } from '@/app/[locale]/admin/analytics/actions'

export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const data = await getAnalyticsData()

  const lines: string[] = []
  lines.push('metric,value')
  lines.push(`total_users,${data.totalUsers}`)
  lines.push(`dau,${data.dau}`)
  lines.push(`mau,${data.mau}`)
  lines.push(`consumed_30d,${data.totalConsumed}`)
  lines.push('')
  lines.push('date,new_registrations,credits_consumed')
  for (let i = 0; i < data.registrationTrend.length; i++) {
    const reg = data.registrationTrend[i]
    const con = data.consumptionTrend[i]
    lines.push(`${reg.date},${reg.count},${con?.count ?? 0}`)
  }

  const csv = lines.join('\n')

  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="analytics_${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  })
}
