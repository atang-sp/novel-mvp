import { createClient } from '@/utils/supabase/server'
import { isAdminUser } from '@/lib/admin-auth'
import { redirect } from 'next/navigation'
import { Link } from '@/i18n/routing'
import { ArrowLeft, Users, Zap, Activity, TrendingUp } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { getAnalyticsData } from './actions'
import { RegistrationChart, ConsumptionChart } from './Charts'
import { ExportCsvButton } from '../ExportCsvButton'

export const dynamic = 'force-dynamic'

export default async function AdminAnalyticsPage() {
  const locale = await getLocale()
  const t = await getTranslations('AdminAnalytics')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    redirect('/')
  }

  const data = await getAnalyticsData()

  return (
    <div className="min-h-screen bg-stone-50 py-12 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-center gap-4">
          <Link
            href="/admin"
            className="p-2 rounded-lg border border-stone-200 bg-white text-stone-600 hover:bg-stone-50 transition-colors"
            title={t('back')}
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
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
            <p className="text-2xl font-bold text-stone-900">{data.dau.toLocaleString(locale)}</p>
          </div>
          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-2">
              <TrendingUp className="w-4 h-4 text-violet-600" />
              <span className="text-xs font-medium text-stone-500">{t('mau')}</span>
            </div>
            <p className="text-2xl font-bold text-stone-900">{data.mau.toLocaleString(locale)}</p>
          </div>
          <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
            <div className="flex items-center gap-2 mb-2">
              <Zap className="w-4 h-4 text-amber-600" />
              <span className="text-xs font-medium text-stone-500">{t('consumed30d')}</span>
            </div>
            <p className="text-2xl font-bold text-stone-900">{data.totalConsumed.toLocaleString(locale)}</p>
          </div>
        </div>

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
