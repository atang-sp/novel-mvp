import { getTranslations } from 'next-intl/server'
import { Coins, TriangleAlert } from 'lucide-react'
import { Link } from '@/i18n/routing'
import { safePercent, type ForumCreditMetricsData } from '@/lib/admin-analytics-types'
import { ForumDailyChart } from './Charts'

export type { ForumCreditMetricsData }

export async function ForumCreditMetrics({
  data,
  uniqueUsers,
  locale,
}: {
  data: ForumCreditMetricsData | null
  uniqueUsers?: number
  locale: string
}) {
  const t = await getTranslations('AdminForumCredits')
  if (!data) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700">
        {t('unavailable')}
      </div>
    )
  }

  const totalAttempts = data.completed + data.failed + data.pending
  const successRate = safePercent(data.completed, totalAttempts)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' })

  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Coins className="h-5 w-5 text-amber-600" />
          <h2 className="text-lg font-medium text-stone-900">{t('title')}</h2>
        </div>
        {successRate !== null && (
          <span className="text-xs text-stone-500 tabular-nums">
            {t('successRate')}: {successRate.toFixed(1)}%
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          ['completed', data.completed.toLocaleString(locale)],
          ['points', data.points.toLocaleString(locale)],
          ['credits', data.credits.toLocaleString(locale)],
          ['uniqueUsers', uniqueUsers === undefined ? '—' : uniqueUsers.toLocaleString(locale)],
          ['failedPending', `${data.failed.toLocaleString(locale)} / ${data.pending.toLocaleString(locale)}`],
        ].map(([key, value]) => (
          <div key={key} className="rounded-xl border border-stone-200 bg-stone-50/50 p-3.5">
            <p className="text-xs font-medium text-stone-500">{t(key)}</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-stone-900">{value}</p>
          </div>
        ))}
      </div>

      {data.daily.length > 0 && (
        <div className="rounded-xl border border-stone-100 p-3">
          <p className="mb-1 text-xs font-medium text-stone-500">{t('dailyChartTitle')}</p>
          <ForumDailyChart data={data.daily} />
        </div>
      )}

      {data.recent.length === 0 ? (
        <p className="text-sm text-stone-500">{t('empty')}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="border-b bg-stone-50 text-stone-500">
              <tr>
                <th className="px-3 py-2">{t('time')}</th>
                <th className="px-3 py-2">{t('user')}</th>
                <th className="px-3 py-2">{t('points')}</th>
                <th className="px-3 py-2">{t('credits')}</th>
                <th className="px-3 py-2">{t('status')}</th>
                <th className="px-3 py-2">{t('event')}</th>
                <th className="px-3 py-2">{t('errorDetail')}</th>
              </tr>
            </thead>
            <tbody>
              {data.recent.map(row => (
                <tr key={row.id} className="border-b last:border-0">
                  <td className="whitespace-nowrap px-3 py-2">{date.format(new Date(row.created_at))}</td>
                  <td className="px-3 py-2 font-mono text-[11px]">
                    <Link href={`/admin/users/${row.user_id}`} className="text-blue-700 hover:underline">
                      {row.user_id.slice(0, 8)}…
                    </Link>
                  </td>
                  <td className="px-3 py-2 tabular-nums">{row.points}</td>
                  <td className="px-3 py-2 tabular-nums">{row.credits}</td>
                  <td className="px-3 py-2">
                    {row.status === 'failed' ? (
                      <span className="inline-flex items-center gap-1 text-rose-700">
                        <TriangleAlert className="h-3 w-3" />
                        {t('failed')}
                      </span>
                    ) : (
                      t(row.status === 'completed' ? 'completedStatus' : 'pendingStatus')
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono">{row.discourse_event_id ?? '—'}</td>
                  <td className="max-w-xs truncate px-3 py-2 text-xs text-rose-700" title={row.error ?? undefined}>
                    {row.error ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
