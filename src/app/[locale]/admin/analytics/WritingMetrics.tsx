import { getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'
import {
  avgTokensPerRequest,
  cacheHitRate,
  inputOutputRatio,
  safePercent,
  type DetailedAnalyticsData,
} from '@/lib/admin-analytics-types'
import type { LegacyWritingMetricsData } from './actions'
import { TrialTrendChart } from './Charts'

export async function WritingMetrics({
  data,
  detailed,
  period,
  locale,
}: {
  data?: LegacyWritingMetricsData | null
  detailed?: DetailedAnalyticsData | null
  period: number
  locale: string
}) {
  const t = await getTranslations('WritingMetrics')
  const number = (value: number | null | undefined) =>
    value === null || value === undefined ? '—' : value.toLocaleString(locale)
  const coverage = (part: number, total: number) => `${number(part)} / ${number(total)}`
  const percent = (value: number | null) => (value === null ? '—' : `${value.toFixed(1)}%`)
  const card = 'rounded-2xl border border-stone-200 bg-white p-5 shadow-sm'
  const heading = 'font-semibold text-stone-900'
  const note = 'text-xs leading-5 text-stone-500'

  if (!detailed && !data) {
    return (
      <p role="alert" className={card}>
        {t('error')}
      </p>
    )
  }

  if (detailed) {
    const summary = detailed.tokens.summary
    const f = detailed.trial.funnel
    const totalCacheHit = cacheHitRate(summary.cached, summary.input)
    const totalAvgReq = avgTokensPerRequest(summary.tokens, summary.measured)
    const ioRatio = inputOutputRatio(summary.input, summary.output)
    const coveragePct = safePercent(summary.measured, summary.requests)

    const trialSteps: Array<[string, number, number]> = [
      ['ageConfirmed', f.ageConfirmed, f.opens],
      ['start', f.openedStarts, f.opens],
      ['finish', f.openedCompletions, f.opens],
      ['continue', f.continues, f.completions],
      ['third', f.thirds, f.starts],
      ['readEnd', f.readEnds, f.starts],
      ['write', f.writes, f.starts],
    ]

    const hasTrialTrend = detailed.trial.daily.some(
      d => d.opens > 0 || d.starts > 0 || d.completions > 0 || d.writes > 0
    )

    return (
      <section className="space-y-4" id="writing">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-stone-900">
            {t('title')} <span className={note}>UTC</span>
          </h2>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className={card}>
            <h3 className={heading}>{t('tokens')}</h3>
            <p className="my-3 text-3xl font-semibold tabular-nums text-stone-900">{number(summary.tokens)}</p>
            <div className="space-y-1 text-sm tabular-nums">
              <div className="flex justify-between py-0.5">
                <span className="text-stone-600">{t('input')}</span>
                <span className="font-medium">{number(summary.input)}</span>
              </div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-600">{t('output')}</span>
                <span className="font-medium">{number(summary.output)}</span>
              </div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-600">{t('cached')}</span>
                <span className="font-medium">{number(summary.cached)}</span>
              </div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-600">{t('cacheRate')}</span>
                <span className="font-medium">{percent(totalCacheHit)}</span>
              </div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-600">{t('avgPerRequest')}</span>
                <span className="font-medium">{number(totalAvgReq)}</span>
              </div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-600">{t('ioRatio')}</span>
                <span className="font-medium">{ioRatio === null ? '—' : `${ioRatio.toFixed(2)} : 1`}</span>
              </div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-600">{t('coverage')}</span>
                <span className="font-medium">
                  {coverage(summary.measured, summary.requests)}
                  {coveragePct !== null ? ` (${coveragePct.toFixed(1)}%)` : ''}
                </span>
              </div>
            </div>
            <p className={`${note} mt-3`}>{t('usageNote')}</p>
          </div>

          <div className={card}>
            <h3 className={heading}>{t('trial')}</h3>
            {trialSteps.map(([key, value, total]) => (
              <div key={key} className="mt-2.5">
                <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                  <span className="text-stone-700">{t(key)}</span>
                  <span className="whitespace-nowrap tabular-nums">
                    <span className={note}>{coverage(value, total)}</span>
                    {' · '}
                    {total
                      ? (value / total).toLocaleString(locale, {
                          style: 'percent',
                          maximumFractionDigits: 1,
                        })
                      : '—'}
                  </span>
                </div>
                <div className="h-1.5 rounded bg-stone-100">
                  <div
                    className="h-full rounded bg-emerald-600"
                    style={{ width: total ? `${Math.min(100, (value / total) * 100)}%` : 0 }}
                  />
                </div>
              </div>
            ))}
            <p className={`${note} mt-3`}>{t('trialNote')}</p>
          </div>
        </div>

        {(hasTrialTrend || detailed.trial.stories.length > 0) && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className={card}>
              <h3 className={`${heading} mb-2`}>{t('trialDailyTitle')}</h3>
              {hasTrialTrend ? (
                <TrialTrendChart data={detailed.trial.daily} />
              ) : (
                <p className={note}>{t('empty')}</p>
              )}
            </div>
            <div className={`${card} space-y-2`}>
              <h3 className={heading}>{t('trialStoriesTitle')}</h3>
              {detailed.trial.stories.length === 0 ? (
                <p className={note}>{t('empty')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full whitespace-nowrap text-right text-xs sm:text-sm tabular-nums">
                    <thead className="border-b border-stone-200 text-xs text-stone-500">
                      <tr>
                        <th scope="col" className="p-2 text-left">{t('story')}</th>
                        <th scope="col" className="p-2">{t('opensCol')}</th>
                        <th scope="col" className="p-2">{t('startsCol')}</th>
                        <th scope="col" className="p-2">{t('completionsCol')}</th>
                        <th scope="col" className="p-2">{t('thirdsCol')}</th>
                        <th scope="col" className="p-2">{t('readEndsCol')}</th>
                        <th scope="col" className="p-2">{t('writesCol')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {detailed.trial.stories.map(row => (
                        <tr key={row.story_id}>
                          <td className="p-2 text-left font-mono text-xs">
                            <div className="flex items-center gap-1.5">
                              {row.is_public ? (
                                <Link href={`/read/${row.story_id}`} className="text-blue-700 hover:underline">
                                  {row.story_id.slice(0, 8)}…
                                </Link>
                              ) : (
                                <span>{row.story_id.slice(0, 8)}…</span>
                              )}
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-sans ${
                                  row.is_public
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-stone-100 text-stone-500'
                                }`}
                              >
                                {row.is_public ? t('publicBadge') : t('privateBadge')}
                              </span>
                            </div>
                          </td>
                          <td className="p-2">{number(row.opens)}</td>
                          <td className="p-2">{number(row.starts)}</td>
                          <td className="p-2">{number(row.completions)}</td>
                          <td className="p-2">{number(row.thirds)}</td>
                          <td className="p-2">{number(row.read_ends)}</td>
                          <td className="p-2 font-medium text-emerald-700">{number(row.writes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        <div className={`${card} space-y-3`}>
          <h3 className={heading}>{t('draws')}</h3>
          {detailed.draws.length === 0 ? (
            <p className={note}>{t('empty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
                <thead className="text-xs text-stone-500">
                  <tr>
                    <th scope="col" className="p-2 text-left">{t('mode')}</th>
                    <th scope="col" className="p-2">{t('rounds')}</th>
                    <th scope="col" className="p-2">{t('distribution')}</th>
                    <th scope="col" className="p-2">{t('average')}</th>
                    <th scope="col" className="p-2">{t('perRound')}</th>
                    <th scope="col" className="p-2">{t('coverage')}</th>
                  </tr>
                </thead>
                <tbody>
                  {detailed.draws.map(row => (
                    <tr key={String(row.on_demand)} className="border-t border-stone-100">
                      <td className="p-2 text-left">{t(row.on_demand ? 'new' : 'legacy')}</td>
                      <td className="p-2">{number(row.rounds)}</td>
                      <td className="p-2">{[row.one, row.two, row.three].map(number).join(' / ')}</td>
                      <td className="p-2">{row.rounds > 0 ? (row.attempts / row.rounds).toFixed(2) : '—'}</td>
                      <td className="p-2">{number(row.average_tokens)}</td>
                      <td className="p-2">{coverage(row.measured, row.rounds)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className={note}>{t('drawNote')}</p>
        </div>

        <div className={`${card} space-y-4`}>
          <div className="space-y-2">
            <h3 className={heading}>{t('top')}</h3>
            {detailed.tokens.stories.length === 0 ? (
              <p className={note}>{t('empty')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full whitespace-nowrap text-right text-xs sm:text-sm tabular-nums">
                  <thead className="border-b border-stone-200 text-xs text-stone-500">
                    <tr>
                      <th scope="col" className="p-2 text-left">{t('story')}</th>
                      <th scope="col" className="p-2">{t('chaptersCol')}</th>
                      <th scope="col" className="p-2">{t('charsCol')}</th>
                      <th scope="col" className="p-2">{t('genSuccessCol')}</th>
                      <th scope="col" className="p-2">{t('tokens')}</th>
                      <th scope="col" className="p-2">{t('input')}</th>
                      <th scope="col" className="p-2">{t('output')}</th>
                      <th scope="col" className="p-2">{t('cached')}</th>
                      <th scope="col" className="p-2">{t('cacheRate')}</th>
                      <th scope="col" className="p-2">{t('avgPerRequest')}</th>
                      <th scope="col" className="p-2">{t('coverage')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {detailed.tokens.stories.map(row => (
                      <tr key={row.story_id}>
                        <td className="p-2 text-left font-mono text-xs">
                          <div className="flex items-center gap-1.5">
                            {row.is_public ? (
                              <Link href={`/read/${row.story_id}`} className="text-blue-700 hover:underline">
                                {row.story_id}
                              </Link>
                            ) : (
                              <span>{row.story_id}</span>
                            )}
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-sans ${
                                row.is_public
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-stone-100 text-stone-500'
                              }`}
                            >
                              {row.is_public ? t('publicBadge') : t('privateBadge')}
                            </span>
                          </div>
                        </td>
                        <td className="p-2">{number(row.retained_chapters)}</td>
                        <td className="p-2 text-stone-600">{number(row.total_chars)}</td>
                        <td className="p-2">
                          {row.period_requests > 0
                            ? `${number(row.period_succeeded)} / ${number(row.period_requests)}`
                            : '—'}
                        </td>
                        <td className="p-2 font-semibold">{number(row.tokens)}</td>
                        <td className="p-2">{number(row.input)}</td>
                        <td className="p-2">{number(row.output)}</td>
                        <td className="p-2">{number(row.cached)}</td>
                        <td className="p-2">{percent(cacheHitRate(row.cached, row.input))}</td>
                        <td className="p-2">{number(avgTokensPerRequest(row.tokens, row.measured))}</td>
                        <td className="p-2">{coverage(row.measured, row.requests)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="space-y-2 border-t border-stone-100 pt-4">
            <h3 className={heading}>{t('models')}</h3>
            {detailed.tokens.models.length === 0 ? (
              <p className={note}>{t('empty')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
                  <thead className="border-b border-stone-200 text-xs text-stone-500">
                    <tr>
                      <th scope="col" className="p-2 text-left">{t('model')}</th>
                      <th scope="col" className="p-2">{t('tokens')}</th>
                      <th scope="col" className="p-2">{t('input')}</th>
                      <th scope="col" className="p-2">{t('output')}</th>
                      <th scope="col" className="p-2">{t('cached')}</th>
                      <th scope="col" className="p-2">{t('cacheRate')}</th>
                      <th scope="col" className="p-2">{t('avgPerRequest')}</th>
                      <th scope="col" className="p-2">{t('coverage')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {detailed.tokens.models.map((row, idx) => (
                      <tr key={row.model ?? `unknown-${idx}`}>
                        <td className="p-2 text-left font-mono text-xs">{row.model ?? t('unknown')}</td>
                        <td className="p-2 font-semibold">{number(row.tokens)}</td>
                        <td className="p-2">{number(row.input)}</td>
                        <td className="p-2">{number(row.output)}</td>
                        <td className="p-2">{number(row.cached)}</td>
                        <td className="p-2">{percent(cacheHitRate(row.cached, row.input))}</td>
                        <td className="p-2">{number(avgTokensPerRequest(row.tokens, row.measured))}</td>
                        <td className="p-2">{coverage(row.measured, row.requests)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </section>
    )
  }

  // Legacy fallback view when detailed RPC is unavailable
  const legacy = data!
  const { funnel: f, summary } = legacy
  const steps: [string, number, number][] = [
    ['start', f.opened_starts, f.opens],
    ['finish', f.opened_completions, f.opens],
    ['continue', f.continues, f.completions],
    ['third', f.thirds, f.starts],
    ['write', f.writes, f.starts],
  ]

  function table(labels: string[], rows: string[][]) {
    if (!rows.length) return <p className={note}>{t('empty')}</p>
    return (
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
          <thead className="text-xs text-stone-500">
            <tr>
              {labels.map(label => (
                <th key={label} scope="col" className="p-2 first:text-left">
                  {t(label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row[0]} className="border-t border-stone-100">
                {row.map((value, i) => (
                  <td key={i} className="p-2 first:text-left">
                    {value}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  function usageTable(key: 'model' | 'story', rows: LegacyWritingMetricsData['stories']) {
    return table(
      [key, 'tokens', 'input', 'output', 'cached', 'coverage'],
      rows.map(row => [
        row.story_id ?? row.model ?? t('unknown'),
        number(row.tokens),
        number(row.input),
        number(row.output),
        number(row.cached),
        coverage(row.measured, row.requests),
      ])
    )
  }

  return (
    <section className="space-y-4" id="writing">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          {t('title')} <span className={note}>UTC</span>
        </h2>
        <div className="flex rounded-lg border bg-white p-1 text-sm">
          {[1, 7, 14].map(days => (
            <Link
              key={days}
              href={`/admin/analytics?days=${days}#writing`}
              aria-current={period === days ? 'page' : undefined}
              className={`rounded-md px-3 py-1.5 ${period === days ? 'bg-stone-900 text-white' : 'hover:bg-stone-100'}`}
            >
              {days === 1 ? t('yesterday') : t('days', { days })}
            </Link>
          ))}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className={card}>
          <h3 className={heading}>{t('tokens')}</h3>
          <p className="my-3 text-3xl font-semibold tabular-nums">{number(summary.tokens)}</p>
          {(['input', 'output', 'cached', 'coverage'] as const).map(key => (
            <div key={key} className="flex justify-between py-1 text-sm">
              <span>{t(key)}</span>
              <span>
                {key === 'coverage' ? coverage(summary.measured, summary.requests) : number(summary[key])}
              </span>
            </div>
          ))}
          <p className={`${note} mt-3`}>{t('usageNote')}</p>
        </div>
        <div className={card}>
          <h3 className={heading}>{t('trial')}</h3>
          {steps.map(([key, value, total]) => (
            <div key={key} className="mt-3">
              <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                <span>{t(key)}</span>
                <span className="whitespace-nowrap tabular-nums">
                  <span className={note}>{coverage(value, total)}</span>
                  {' · '}
                  {total
                    ? (value / total).toLocaleString(locale, { style: 'percent', maximumFractionDigits: 1 })
                    : '—'}
                </span>
              </div>
              <div className="h-1 rounded bg-stone-100">
                <div
                  className="h-full rounded bg-emerald-600"
                  style={{ width: total ? `${(value / total) * 100}%` : 0 }}
                />
              </div>
            </div>
          ))}
          <p className={`${note} mt-3`}>{t('trialNote')}</p>
        </div>
      </div>
      <div className={`${card} space-y-3`}>
        <h3 className={heading}>{t('draws')}</h3>
        {table(
          ['mode', 'rounds', 'distribution', 'average', 'perRound', 'coverage'],
          legacy.draws.map(row => [
            t(row.on_demand ? 'new' : 'legacy'),
            number(row.rounds),
            [row.one, row.two, row.three].map(number).join(' / '),
            (row.attempts / row.rounds).toFixed(2),
            number(row.average_tokens),
            coverage(row.measured, row.rounds),
          ])
        )}
        <p className={note}>{t('drawNote')}</p>
      </div>
      <div className={`${card} space-y-3`}>
        <h3 className={heading}>{t('top')}</h3>
        {usageTable('story', legacy.stories)}
        <h3 className={heading}>{t('models')}</h3>
        {usageTable('model', legacy.models)}
      </div>
    </section>
  )
}
