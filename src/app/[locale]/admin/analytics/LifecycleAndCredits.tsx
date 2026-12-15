import { getTranslations } from 'next-intl/server'
import { safePercent, type DetailedAnalyticsData } from '@/lib/admin-analytics-types'

const SOURCE_KEYS = new Set([
  'invite',
  'sso_grant',
  'forum_grant',
  'admin_grant',
  'admin_deduct',
  'generation_reserve',
  'generation_refund',
])

export async function LifecycleAndCredits({
  data,
  locale,
}: {
  data: DetailedAnalyticsData
  locale: string
}) {
  const t = await getTranslations('AdminAnalytics')
  const fmt = (n: number) => n.toLocaleString(locale)
  const pct = (part: number, total: number) => {
    const value = safePercent(part, total)
    return value === null ? '—' : `${value.toFixed(1)}%`
  }

  const f = data.lifecycleFunnel
  const stages: Array<{ key: string; count: number; prev: number | null }> = [
    { key: 'registered', count: f.registered, prev: null },
    { key: 'forumBound', count: f.forumBound, prev: f.registered },
    { key: 'activated', count: f.activated, prev: f.registered },
    { key: 'createdStory', count: f.createdStory, prev: f.activated },
    { key: 'startedGeneration', count: f.startedGeneration, prev: f.createdStory },
    { key: 'savedChapter', count: f.savedChapter, prev: f.startedGeneration },
    { key: 'publishedStory', count: f.publishedStory, prev: f.savedChapter },
  ]

  const totalTxCount = data.credits.bySource.reduce((acc, item) => acc + item.count, 0)
  const totalTxAmount = data.credits.bySource.reduce((acc, item) => acc + item.amount, 0)

  return (
    <section className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-stone-900">{t('lifecycle.title')}</h2>
          <p className="mt-0.5 text-xs text-stone-500">{t('lifecycle.subtitle')}</p>
        </div>
        <div className="space-y-3">
          {stages.map(stage => {
            const width = f.registered > 0 ? Math.min(100, (stage.count / f.registered) * 100) : 0
            return (
              <div key={stage.key}>
                <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                  <span className="font-medium text-stone-700">{t(`lifecycle.${stage.key}`)}</span>
                  <span className="whitespace-nowrap tabular-nums text-xs text-stone-600">
                    <span className="font-semibold text-stone-900">{fmt(stage.count)}</span>
                    {' · '}
                    {pct(stage.count, f.registered)}
                    {stage.prev !== null && (
                      <span className="ml-1.5 text-stone-400">
                        ({t('lifecycle.stepRate')}: {pct(stage.count, stage.prev)})
                      </span>
                    )}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-100">
                  <div className="h-full rounded-full bg-blue-600" style={{ width: `${width}%` }} />
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm flex flex-col">
        <div className="mb-4">
          <h2 className="text-base font-semibold text-stone-900">{t('creditEconomy.title')}</h2>
          <p className="mt-0.5 text-xs text-stone-500">{t('creditEconomy.subtitle')}</p>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl bg-stone-50 px-3 py-2">
            <div className="text-[11px] text-stone-500">{t('creditEconomy.granted')}</div>
            <div className="text-sm font-semibold tabular-nums text-emerald-700">+{fmt(data.credits.periodGranted)}</div>
          </div>
          <div className="rounded-xl bg-stone-50 px-3 py-2">
            <div className="text-[11px] text-stone-500">{t('creditEconomy.reserved')}</div>
            <div className="text-sm font-semibold tabular-nums text-stone-900">-{fmt(data.credits.periodReserved)}</div>
          </div>
          <div className="rounded-xl bg-stone-50 px-3 py-2">
            <div className="text-[11px] text-stone-500">{t('creditEconomy.refunded')}</div>
            <div className="text-sm font-semibold tabular-nums text-amber-700">+{fmt(data.credits.periodRefunded)}</div>
          </div>
          <div className="rounded-xl bg-stone-50 px-3 py-2">
            <div className="text-[11px] text-stone-500">{t('creditEconomy.netGeneration')}</div>
            <div className="text-sm font-semibold tabular-nums text-stone-900">{fmt(data.credits.periodNetGeneration)}</div>
          </div>
        </div>

        {data.credits.bySource.length === 0 ? (
          <p className="text-xs text-stone-500">{t('emptyPeriod')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
              <thead className="border-b border-stone-200 text-xs text-stone-500">
                <tr>
                  <th scope="col" className="py-2 pr-3 text-left">{t('creditEconomy.source')}</th>
                  <th scope="col" className="px-2 py-2">{t('creditEconomy.transactions')}</th>
                  <th scope="col" className="px-2 py-2">{t('creditEconomy.users')}</th>
                  <th scope="col" className="py-2 pl-2">{t('creditEconomy.netAmount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {data.credits.bySource.map(row => (
                  <tr key={row.source}>
                    <td className="py-2 pr-3 text-left font-medium text-stone-700">
                      {SOURCE_KEYS.has(row.source) ? t(`creditSources.${row.source}`) : row.source}
                    </td>
                    <td className="px-2 py-2 text-stone-700">{fmt(row.count)}</td>
                    <td className="px-2 py-2 text-stone-700">{fmt(row.users)}</td>
                    <td className={`py-2 pl-2 font-medium ${row.amount > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {row.amount > 0 ? `+${fmt(row.amount)}` : fmt(row.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-stone-200 font-semibold text-stone-900">
                <tr>
                  <td className="py-2 pr-3 text-left">{t('creditEconomy.total')}</td>
                  <td className="px-2 py-2">{fmt(totalTxCount)}</td>
                  <td className="px-2 py-2">—</td>
                  <td className="py-2 pl-2">{totalTxAmount > 0 ? `+${fmt(totalTxAmount)}` : fmt(totalTxAmount)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </section>
  )
}
