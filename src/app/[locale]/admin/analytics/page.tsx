import {
  Activity,
  BookOpen,
  Coins,
  Cpu,
  PenTool,
  ShieldCheck,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'
import {
  avgTokensPerRequest,
  cacheHitRate,
  parseAnalyticsPeriod,
  safePercent,
  type AnalyticsPeriod,
} from '@/lib/admin-analytics-types'
import { ExportCsvButton } from '../ExportCsvButton'
import { getDetailedAnalyticsData } from './actions'
import {
  ConsumptionChart,
  GenerationOutcomeChart,
  RegistrationChart,
  TokenUsageTrendChart,
  UserActivityChart,
} from './Charts'
import { ForumCreditMetrics } from './ForumCreditMetrics'
import { LifecycleAndCredits } from './LifecycleAndCredits'
import { OperationsMetrics } from './OperationsMetrics'
import { TopUsersTable } from './TopUsersTable'
import { WritingMetrics } from './WritingMetrics'

export const dynamic = 'force-dynamic'

const PERIOD_OPTIONS: AnalyticsPeriod[] = [1, 7, 14, 30]

export default async function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>
}) {
  const locale = await getLocale()
  const t = await getTranslations('AdminAnalytics')
  const { days } = await searchParams
  const period = parseAnalyticsPeriod(days)

  const { detailed, fallbackUsage, fallbackWriting, forum } = await getDetailedAnalyticsData(period)

  const fmt = (value: number | null | undefined) =>
    value === null || value === undefined ? '—' : value.toLocaleString(locale)
  const pct = (part: number, total: number) => {
    const val = safePercent(part, total)
    return val === null ? '—' : `${val.toFixed(1)}%`
  }

  return (
    <div className="py-8 px-4 sm:px-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header + Period Selector + CSV Export */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold text-stone-900 tracking-tight">{t('title')}</h1>
            <p className="mt-1 text-sm text-stone-500">{t('subtitle')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <nav aria-label={t('periodLabel')} className="flex rounded-lg border border-stone-200 bg-white p-1 text-sm shadow-sm">
              {PERIOD_OPTIONS.map(d => (
                <Link
                  key={d}
                  href={`/admin/analytics?days=${d}`}
                  aria-current={period === d ? 'page' : undefined}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                    period === d ? 'bg-stone-900 text-white' : 'text-stone-600 hover:bg-stone-100'
                  }`}
                >
                  {d === 1 ? t('periods.yesterday') : t('periods.days', { days: d })}
                </Link>
              ))}
            </nav>
            <ExportCsvButton href={`/api/admin/export/analytics?days=${period}`} />
          </div>
        </div>

        {detailed ? (
          <>
            {/* Section 1: 8 Core KPI Cards */}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
                <div className="flex items-center gap-2 mb-2">
                  <Users className="w-4 h-4 text-blue-600" />
                  <span className="text-xs font-medium text-stone-500">{t('totalUsers')}</span>
                </div>
                <p className="text-2xl font-bold tabular-nums text-stone-900">{fmt(detailed.users.total)}</p>
                <p className="mt-1 text-xs text-stone-500 tabular-nums">
                  {t('kpiSub.newAndActivated', {
                    newCount: fmt(detailed.users.newInPeriod),
                    rate: pct(detailed.users.activated, detailed.users.total),
                  })}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
                <div className="flex items-center gap-2 mb-2">
                  <Activity className="w-4 h-4 text-emerald-600" />
                  <span className="text-xs font-medium text-stone-500">{t('kpi.dauWauMau')}</span>
                </div>
                <p className="text-2xl font-bold tabular-nums text-stone-900">
                  {fmt(detailed.users.signedInToday)} / {fmt(detailed.users.signedIn7d)} / {fmt(detailed.users.signedIn30d)}
                </p>
                <p className="mt-1 text-xs text-stone-500 tabular-nums">
                  {t('kpiSub.stickiness', {
                    rate: pct(detailed.users.signedInToday, detailed.users.signedIn30d),
                  })}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
                <div className="flex items-center gap-2 mb-2">
                  <PenTool className="w-4 h-4 text-violet-600" />
                  <span className="text-xs font-medium text-stone-500">{t('kpi.activeWriters')}</span>
                </div>
                <p className="text-2xl font-bold tabular-nums text-stone-900">
                  {fmt(detailed.users.activeWritersInPeriod)}
                </p>
                <p className="mt-1 text-xs text-stone-500 tabular-nums">
                  {t('kpiSub.perWriter', {
                    gens:
                      detailed.users.activeWritersInPeriod > 0
                        ? (detailed.generation.total / detailed.users.activeWritersInPeriod).toFixed(1)
                        : '—',
                    credits:
                      detailed.users.activeWritersInPeriod > 0
                        ? (detailed.credits.periodNetGeneration / detailed.users.activeWritersInPeriod).toFixed(1)
                        : '—',
                  })}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
                <div className="flex items-center gap-2 mb-2">
                  <Zap className="w-4 h-4 text-amber-600" />
                  <span className="text-xs font-medium text-stone-500">{t('kpi.periodNetCredits')}</span>
                </div>
                <p className="text-2xl font-bold tabular-nums text-stone-900">
                  {fmt(detailed.credits.periodNetGeneration)}
                </p>
                <p className="mt-1 text-xs text-stone-500 tabular-nums">
                  {t('kpiSub.lifetimeAndRefund', {
                    lifetime: fmt(detailed.credits.lifetimeNetGeneration),
                    refundRate: pct(detailed.credits.periodRefunded, detailed.credits.periodReserved),
                  })}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
                <div className="flex items-center gap-2 mb-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span className="text-xs font-medium text-stone-500">{t('kpi.genSuccessRate')}</span>
                </div>
                <p className="text-2xl font-bold tabular-nums text-stone-900">
                  {pct(detailed.generation.succeeded, detailed.generation.total)}
                </p>
                <p className="mt-1 text-xs text-stone-500 tabular-nums">
                  {t('kpiSub.genBreakdown', {
                    succeeded: fmt(detailed.generation.succeeded),
                    total: fmt(detailed.generation.total),
                    cancelled: fmt(detailed.generation.cancelled),
                  })}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
                <div className="flex items-center gap-2 mb-2">
                  <BookOpen className="w-4 h-4 text-teal-600" />
                  <span className="text-xs font-medium text-stone-500">{t('kpi.contentOutput')}</span>
                </div>
                <p className="text-2xl font-bold tabular-nums text-stone-900">
                  {fmt(detailed.content.savedChaptersInPeriod)}
                </p>
                <p className="mt-1 text-xs text-stone-500 tabular-nums">
                  {t('kpiSub.contentDetail', {
                    stories: fmt(detailed.content.newStoriesInPeriod),
                    chars: fmt(detailed.content.charsSavedInPeriod),
                  })}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
                <div className="flex items-center gap-2 mb-2">
                  <Cpu className="w-4 h-4 text-indigo-600" />
                  <span className="text-xs font-medium text-stone-500">{t('kpi.tokenUsage')}</span>
                </div>
                <p className="text-2xl font-bold tabular-nums text-stone-900">
                  {fmt(detailed.tokens.summary.tokens)}
                </p>
                <p className="mt-1 text-xs text-stone-500 tabular-nums">
                  {t('kpiSub.tokenDetail', {
                    cacheRate: (() => {
                      const r = cacheHitRate(detailed.tokens.summary.cached, detailed.tokens.summary.input)
                      return r === null ? '—' : `${r.toFixed(1)}%`
                    })(),
                    avg: fmt(avgTokensPerRequest(detailed.tokens.summary.tokens, detailed.tokens.summary.measured)),
                  })}
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
                <div className="flex items-center gap-2 mb-2">
                  <Coins className="w-4 h-4 text-amber-600" />
                  <span className="text-xs font-medium text-stone-500">{t('kpi.creditCirculation')}</span>
                </div>
                <p className="text-2xl font-bold tabular-nums text-stone-900">
                  {fmt(detailed.credits.totalBalance)}
                </p>
                <p className="mt-1 text-xs text-stone-500 tabular-nums">
                  {t('kpiSub.balanceAlerts', {
                    zero: fmt(detailed.credits.zeroBalanceUsers),
                    low: fmt(detailed.credits.lowBalanceUsers),
                  })}
                </p>
              </div>
            </div>

            {/* Section 2: User Lifecycle Funnel & Credit Economy */}
            <LifecycleAndCredits data={detailed} locale={locale} />

            {/* Section 3: Interactive Trend Charts */}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b border-stone-200">
                  <h2 className="text-base font-semibold text-stone-900">{t('charts.userActivityTitle')}</h2>
                  <p className="text-xs text-stone-500 mt-0.5">{t('last30days')}</p>
                </div>
                <div className="p-5">
                  <UserActivityChart data={detailed.dailyTrends30d} />
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b border-stone-200">
                  <h2 className="text-base font-semibold text-stone-900">{t('consumptionTrend')}</h2>
                  <p className="text-xs text-stone-500 mt-0.5">{t('last30days')}</p>
                </div>
                <div className="p-5">
                  <ConsumptionChart
                    data={detailed.dailyTrends30d.map(d => ({
                      date: d.date,
                      count: d.netCredits,
                      grossReserved: d.grossReserved,
                      refundedCredits: d.refundedCredits,
                    }))}
                  />
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b border-stone-200">
                  <h2 className="text-base font-semibold text-stone-900">{t('charts.genOutcomeTitle')}</h2>
                  <p className="text-xs text-stone-500 mt-0.5">{t('charts.periodWindowUtc')}</p>
                </div>
                <div className="p-5">
                  <GenerationOutcomeChart data={detailed.dailyGenerationPeriod} />
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b border-stone-200">
                  <h2 className="text-base font-semibold text-stone-900">{t('charts.tokenTrendTitle')}</h2>
                  <p className="text-xs text-stone-500 mt-0.5">{t('charts.tokenRetentionNote')}</p>
                </div>
                <div className="p-5">
                  <TokenUsageTrendChart data={detailed.tokens.daily} />
                </div>
              </div>
            </div>

            {/* Section 4: Generation Reliability, Errors, Latency & Content Health */}
            <OperationsMetrics data={detailed} locale={locale} />

            {/* Section 5: Token Cost, Models, Draws & Trial Conversion */}
            <WritingMetrics detailed={detailed} period={period} locale={locale} />

            {/* Section 6: Top Active Users */}
            <TopUsersTable users={detailed.topUsers} locale={locale} />

            {/* Section 7: Forum Credit Conversions */}
            <ForumCreditMetrics
              data={forum}
              uniqueUsers={detailed.forum.uniqueUsers}
              locale={locale}
            />
          </>
        ) : (
          <>
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {t('fallbackBanner')}
            </div>

            {fallbackUsage && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
                  <div className="flex items-center gap-2 mb-2">
                    <Users className="w-4 h-4 text-blue-600" />
                    <span className="text-xs font-medium text-stone-500">{t('totalUsers')}</span>
                  </div>
                  <p className="text-2xl font-bold text-stone-900">{fmt(fallbackUsage.totalUsers)}</p>
                </div>
                <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
                  <div className="flex items-center gap-2 mb-2">
                    <Activity className="w-4 h-4 text-emerald-600" />
                    <span className="text-xs font-medium text-stone-500">{t('dau')}</span>
                  </div>
                  <p className="text-2xl font-bold text-stone-900">{fmt(fallbackUsage.signedInToday)}</p>
                </div>
                <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
                  <div className="flex items-center gap-2 mb-2">
                    <TrendingUp className="w-4 h-4 text-violet-600" />
                    <span className="text-xs font-medium text-stone-500">{t('mau')}</span>
                  </div>
                  <p className="text-2xl font-bold text-stone-900">{fmt(fallbackUsage.signedIn30d)}</p>
                </div>
                <div className="bg-white rounded-2xl border border-stone-200 p-5 shadow-sm">
                  <div className="flex items-center gap-2 mb-2">
                    <Zap className="w-4 h-4 text-amber-600" />
                    <span className="text-xs font-medium text-stone-500">{t('consumed30d')}</span>
                  </div>
                  <p className="text-2xl font-bold text-stone-900">{fmt(fallbackUsage.netCredits30d)}</p>
                </div>
              </div>
            )}

            <WritingMetrics data={fallbackWriting} period={period === 30 ? 14 : period} locale={locale} />

            <ForumCreditMetrics data={forum} locale={locale} />

            {fallbackUsage && (
              <>
                <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
                  <div className="px-6 py-5 border-b border-stone-200">
                    <h2 className="text-lg font-medium text-stone-900">{t('registrationTrend')}</h2>
                    <p className="text-xs text-stone-500 mt-1">{t('last30days')}</p>
                  </div>
                  <div className="p-6">
                    <RegistrationChart data={fallbackUsage.registrationTrend} />
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
                  <div className="px-6 py-5 border-b border-stone-200">
                    <h2 className="text-lg font-medium text-stone-900">{t('consumptionTrend')}</h2>
                    <p className="text-xs text-stone-500 mt-1">{t('last30days')}</p>
                  </div>
                  <div className="p-6">
                    <ConsumptionChart data={fallbackUsage.consumptionTrend} />
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}
