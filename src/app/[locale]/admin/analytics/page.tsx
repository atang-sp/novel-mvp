import { WritingMetrics } from './WritingMetrics'
import { ForumCreditMetrics, type ForumCreditMetricsData } from './ForumCreditMetrics'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { Users, Zap, Activity, TrendingUp } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { getAnalyticsData } from './actions'
import { RegistrationChart, ConsumptionChart } from './Charts'
import { ExportCsvButton } from '../ExportCsvButton'

export const dynamic = 'force-dynamic'

export default async function AdminAnalyticsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const locale = await getLocale()
  const t = await getTranslations('AdminAnalytics')

  // Authenticate the admin before issuing either service-role query.
  const data = await getAnalyticsData()
  const { days } = await searchParams
  const period = days === '1' ? 1 : days === '14' ? 14 : 7
  const [result, forumResult] = await Promise.all([
    getSupabaseAdmin().rpc('admin_writing_metrics', { p_days: period }),
    getSupabaseAdmin().rpc('admin_forum_credit_metrics', { p_days: period }),
  ])

  return (
    <div className="py-8 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-center gap-4">
          <div className="flex-1">
            <h1 className="text-2xl font-bold text-stone-900 tracking-tight">{t('title')}</h1>
            <p className="mt-1 text-sm text-stone-500">{t('subtitle')}</p>
          </div>
          <ExportCsvButton href="/api/admin/export/analytics" />
        </div>

        {/* Summary Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-2">
              <Users className="w-4 h-4 text-blue-600" />
              <span className="text-xs font-medium text-stone-500">{t('totalUsers')}</span>
            </div>
            <p className="text-2xl font-bold text-stone-900">{data.totalUsers.toLocaleString(locale)}</p>
          </div>
          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-2">
              <Activity className="w-4 h-4 text-emerald-600" />
              <span className="text-xs font-medium text-stone-500">{t('dau')}</span>
            </div>
            <p className="text-2xl font-bold text-stone-900">{data.signedInToday.toLocaleString(locale)}</p>
          </div>
          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-2">
              <TrendingUp className="w-4 h-4 text-violet-600" />
              <span className="text-xs font-medium text-stone-500">{t('mau')}</span>
            </div>
            <p className="text-2xl font-bold text-stone-900">{data.signedIn30d.toLocaleString(locale)}</p>
          </div>
          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-2">
              <Zap className="w-4 h-4 text-amber-600" />
              <span className="text-xs font-medium text-stone-500">{t('consumed30d')}</span>
            </div>
            <p className="text-2xl font-bold text-stone-900">{data.netCredits30d.toLocaleString(locale)}</p>
          </div>
        </div>

        <WritingMetrics data={result.error ? null : result.data} period={period} locale={locale} />

        <ForumCreditMetrics
          data={forumResult.error ? null : forumResult.data as ForumCreditMetricsData}
          locale={locale}
        />

        {/* Registration Trend */}
        <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
          <div className="px-6 py-5 border-b border-stone-200">
            <h2 className="text-lg font-medium text-stone-900">{t('registrationTrend')}</h2>
            <p className="text-xs text-stone-500 mt-1">{t('last30days')}</p>
          </div>
          <div className="p-6">
            <RegistrationChart data={data.registrationTrend} />
          </div>
        </div>

        {/* Consumption Trend */}
        <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
          <div className="px-6 py-5 border-b border-stone-200">
            <h2 className="text-lg font-medium text-stone-900">{t('consumptionTrend')}</h2>
            <p className="text-xs text-stone-500 mt-1">{t('last30days')}</p>
          </div>
          <div className="p-6">
            <ConsumptionChart data={data.consumptionTrend} />
          </div>
        </div>
      </div>
    </div>
  )
}
