import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { isAdminUser } from '@/lib/admin-auth'
import { buildAnalyticsCsv, parseAnalyticsPeriod } from '@/lib/admin-analytics-types'
import { getDetailedAnalyticsData } from '@/app/[locale]/admin/analytics/actions'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const daysParam = new URL(request.url).searchParams.get('days')
  const period = parseAnalyticsPeriod(daysParam)
  const { detailed, fallbackUsage, forum } = await getDetailedAnalyticsData(period)

  const todayStr = new Date().toISOString().slice(0, 10)

  if (detailed) {
    const csv = buildAnalyticsCsv(detailed, forum)
    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="analytics_${period}d_${todayStr}.csv"`,
      },
    })
  }

  if (!fallbackUsage) {
    return NextResponse.json({ error: 'Admin usage metrics unavailable' }, { status: 500 })
  }

  const lines: string[] = []
  lines.push('metric,value')
  lines.push(`total_users,${fallbackUsage.totalUsers}`)
  lines.push(`signed_in_today,${fallbackUsage.signedInToday}`)
  lines.push(`signed_in_30d,${fallbackUsage.signedIn30d}`)
  lines.push(`net_generation_credits_30d,${fallbackUsage.netCredits30d}`)
  lines.push('')
  lines.push('date,new_registrations,net_generation_credits')
  for (let i = 0; i < fallbackUsage.registrationTrend.length; i++) {
    const reg = fallbackUsage.registrationTrend[i]
    const con = fallbackUsage.consumptionTrend[i]
    lines.push(`${reg.date},${reg.count},${con?.count ?? 0}`)
  }

  return new NextResponse(`\uFEFF${lines.join('\n')}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="analytics_${todayStr}.csv"`,
    },
  })
}
