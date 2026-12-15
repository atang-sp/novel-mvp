import { getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'
import {
  formatDurationMs,
  safePercent,
  type DetailedAnalyticsData,
} from '@/lib/admin-analytics-types'

const KIND_KEYS = new Set(['chapter', 'psychology', 'action', 'plot'])
const OP_KEYS = new Set(['generate', 'evaluate', 'refine'])

export async function OperationsMetrics({
  data,
  locale,
}: {
  data: DetailedAnalyticsData
  locale: string
}) {
  const t = await getTranslations('AdminAnalytics')
  const fmt = (n: number | null) => (n === null ? '—' : n.toLocaleString(locale))
  const pct = (part: number, total: number) => {
    const value = safePercent(part, total)
    return value === null ? '—' : `${value.toFixed(1)}%`
  }
  const dateFmt = new Intl.DateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'UTC',
  })

  const { generation, content, latency } = data
  const reviewTotal = content.reviewStatus.passed + content.reviewStatus.skipped + content.reviewStatus.unverified

  return (
    <section className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Generation by Kind */}
        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-stone-900">{t('generationKind.title')}</h2>
              <p className="mt-0.5 text-xs text-stone-500">
                {t('generationKind.subtitle', {
                  total: fmt(generation.total),
                  inProgress: fmt(generation.inProgress),
                })}
              </p>
            </div>
          </div>
          {generation.byKind.length === 0 ? (
            <p className="text-xs text-stone-500">{t('emptyPeriod')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
                <thead className="border-b border-stone-200 text-xs text-stone-500">
                  <tr>
                    <th scope="col" className="py-2 pr-2 text-left">{t('generationKind.kind')}</th>
                    <th scope="col" className="px-2 py-2">{t('generationKind.total')}</th>
                    <th scope="col" className="px-2 py-2">{t('generationKind.succeeded')}</th>
                    <th scope="col" className="px-2 py-2">{t('generationKind.refunded')}</th>
                    <th scope="col" className="px-2 py-2">{t('generationKind.cancelled')}</th>
                    <th scope="col" className="px-2 py-2">{t('generationKind.successRate')}</th>
                    <th scope="col" className="py-2 pl-2">{t('generationKind.avgDuration')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {generation.byKind.map(row => (
                    <tr key={row.kind}>
                      <td className="py-2 pr-2 text-left font-medium text-stone-800">
                        {KIND_KEYS.has(row.kind) ? t(`kinds.${row.kind}`) : row.kind}
                      </td>
                      <td className="px-2 py-2">{fmt(row.total)}</td>
                      <td className="px-2 py-2 text-emerald-700">{fmt(row.succeeded)}</td>
                      <td className="px-2 py-2 text-amber-700">{fmt(row.refunded)}</td>
                      <td className="px-2 py-2 text-stone-600">{fmt(row.cancelled)}</td>
                      <td className="px-2 py-2 font-medium">{pct(row.succeeded, row.total)}</td>
                      <td className="py-2 pl-2 text-stone-600">{formatDurationMs(row.avgDurationMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Top Error Codes */}
        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-stone-900">{t('errors.title')}</h2>
              <p className="mt-0.5 text-xs text-stone-500">{t('errors.subtitle')}</p>
            </div>
            <Link
              href="/admin/generation-diagnostics"
              className="text-xs font-medium text-blue-700 hover:underline"
            >
              {t('errors.openDiagnostics')}
            </Link>
          </div>
          {generation.topErrors.length === 0 ? (
            <p className="text-xs text-stone-500">{t('errors.empty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
                <thead className="border-b border-stone-200 text-xs text-stone-500">
                  <tr>
                    <th scope="col" className="py-2 pr-2 text-left">{t('errors.code')}</th>
                    <th scope="col" className="px-2 py-2">{t('errors.genCount')}</th>
                    <th scope="col" className="px-2 py-2">{t('errors.appLogCount')}</th>
                    <th scope="col" className="px-2 py-2">{t('errors.affectedUsers')}</th>
                    <th scope="col" className="py-2 pl-2">{t('errors.lastSeen')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {generation.topErrors.map(row => (
                    <tr key={row.code}>
                      <td className="py-2 pr-2 text-left font-mono text-xs">
                        <Link
                          href={`/admin/generation-diagnostics?errorCode=${encodeURIComponent(row.code)}`}
                          className="text-rose-700 hover:underline"
                        >
                          {row.code}
                        </Link>
                      </td>
                      <td className="px-2 py-2">{fmt(row.generationCount)}</td>
                      <td className="px-2 py-2">{fmt(row.appLogCount)}</td>
                      <td className="px-2 py-2">{fmt(row.affectedUsers)}</td>
                      <td className="py-2 pl-2 text-xs text-stone-500">
                        {row.lastSeen ? dateFmt.format(new Date(row.lastSeen)) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Latency + Content / Memory Health */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-stone-900">{t('latency.title')}</h2>
              <p className="mt-0.5 text-xs text-stone-500">{t('latency.note')}</p>
            </div>
            <Link
              href="/admin/generation-diagnostics"
              className="text-xs font-medium text-blue-700 hover:underline"
            >
              {t('errors.openDiagnostics')}
            </Link>
          </div>
          {latency.length === 0 ? (
            <p className="text-xs text-stone-500">{t('emptyPeriod')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-right text-xs sm:text-sm tabular-nums">
                <thead className="border-b border-stone-200 text-xs text-stone-500">
                  <tr>
                    <th scope="col" className="py-2 pr-2 text-left">{t('latency.operation')}</th>
                    <th scope="col" className="px-2 py-2">{t('latency.samples')}</th>
                    <th scope="col" className="px-2 py-2">{t('latency.okRate')}</th>
                    <th scope="col" className="px-2 py-2">{t('latency.retry')}</th>
                    <th scope="col" className="px-2 py-2">P50</th>
                    <th scope="col" className="px-2 py-2">P95</th>
                    <th scope="col" className="px-2 py-2">{t('latency.ttft')}</th>
                    <th scope="col" className="py-2 pl-2">{t('latency.perK')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {latency.map(row => (
                    <tr key={row.operation}>
                      <td className="py-2 pr-2 text-left font-medium text-stone-800">
                        {OP_KEYS.has(row.operation) ? t(`latency.${row.operation}`) : row.operation}
                      </td>
                      <td className="px-2 py-2">{fmt(row.samples)}</td>
                      <td className="px-2 py-2 text-emerald-700">{pct(row.ok, row.samples)}</td>
                      <td className="px-2 py-2 text-stone-600">
                        {row.retrySamples > 0 ? pct(row.retries, row.retrySamples) : '—'}
                      </td>
                      <td className="px-2 py-2">{formatDurationMs(row.p50Ms)}</td>
                      <td className="px-2 py-2">{formatDurationMs(row.p95Ms)}</td>
                      <td className="px-2 py-2 text-stone-600">{formatDurationMs(row.p50FirstTextMs)}</td>
                      <td className="py-2 pl-2 text-stone-600">{formatDurationMs(row.p50PerKMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Content, Review Status, Memory Pipeline & Feedbacks */}
        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm space-y-4">
          <div>
            <h2 className="text-base font-semibold text-stone-900">{t('contentHealth.title')}</h2>
            <p className="mt-0.5 text-xs text-stone-500">{t('contentHealth.subtitle')}</p>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 text-sm">
            <div className="rounded-xl bg-stone-50 p-3">
              <div className="text-xs text-stone-500">{t('contentHealth.stories')}</div>
              <div className="mt-0.5 font-semibold tabular-nums text-stone-900">
                {fmt(content.totalStories)}
                <span className="ml-1.5 text-xs font-normal text-stone-500">
                  ({t('contentHealth.publicCount', { count: fmt(content.publicStories) })})
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-stone-500">
                {t('contentHealth.activeStories', { count: fmt(content.activeStoriesInPeriod) })}
              </div>
            </div>
            <div className="rounded-xl bg-stone-50 p-3">
              <div className="text-xs text-stone-500">{t('contentHealth.chaptersPeriod')}</div>
              <div className="mt-0.5 font-semibold tabular-nums text-stone-900">
                {fmt(content.savedChaptersInPeriod)}
                <span className="ml-1.5 text-xs font-normal text-stone-500">
                  / {fmt(content.totalRetainedChapters)}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-stone-500">
                {t('contentHealth.withdrawnCount', { count: fmt(content.withdrawnChaptersInPeriod) })}
              </div>
            </div>
            <div className="rounded-xl bg-stone-50 p-3 col-span-2 sm:col-span-1">
              <div className="text-xs text-stone-500">{t('contentHealth.charsSaved')}</div>
              <div className="mt-0.5 font-semibold tabular-nums text-stone-900">{fmt(content.charsSavedInPeriod)}</div>
              <div className="mt-0.5 text-[11px] text-stone-500">
                {t('contentHealth.avgChars', { count: fmt(content.avgCharsPerChapter) })}
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3 text-xs">
            <div className="rounded-xl border border-stone-100 p-3">
              <div className="font-medium text-stone-700 mb-1.5">{t('contentHealth.reviewTitle')}</div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-500">{t('contentHealth.reviewPassed')}</span>
                <span className="tabular-nums font-medium text-emerald-700">
                  {fmt(content.reviewStatus.passed)} ({pct(content.reviewStatus.passed, reviewTotal)})
                </span>
              </div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-500">{t('contentHealth.reviewSkipped')}</span>
                <span className="tabular-nums font-medium text-amber-700">{fmt(content.reviewStatus.skipped)}</span>
              </div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-500">{t('contentHealth.reviewUnverified')}</span>
                <span className="tabular-nums font-medium text-stone-600">{fmt(content.reviewStatus.unverified)}</span>
              </div>
            </div>

            <div className="rounded-xl border border-stone-100 p-3">
              <div className="font-medium text-stone-700 mb-1.5">{t('contentHealth.memoryTitle')}</div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-500">{t('contentHealth.memoryPeriod')}</span>
                <span className="tabular-nums font-medium text-stone-900">
                  {fmt(content.memoryJobs.periodSucceeded)} / {fmt(content.memoryJobs.periodTotal)}
                </span>
              </div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-500">{t('contentHealth.memoryPending')}</span>
                <span className="tabular-nums font-medium text-stone-700">{fmt(content.memoryJobs.currentPending)}</span>
              </div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-500">{t('contentHealth.memoryFailedDead')}</span>
                <span className={`tabular-nums font-medium ${content.memoryJobs.currentFailed + content.memoryJobs.currentDeadLetter > 0 ? 'text-rose-700' : 'text-stone-700'}`}>
                  {fmt(content.memoryJobs.currentFailed)} / {fmt(content.memoryJobs.currentDeadLetter)}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-stone-100 p-3">
              <div className="font-medium text-stone-700 mb-1.5">{t('contentHealth.feedbackTitle')}</div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-500">{t('contentHealth.thumbsUp')}</span>
                <span className="tabular-nums font-medium text-emerald-700">{fmt(content.feedbacks.thumbsUp)}</span>
              </div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-500">{t('contentHealth.thumbsDown')}</span>
                <span className="tabular-nums font-medium text-rose-700">{fmt(content.feedbacks.thumbsDown)}</span>
              </div>
              <div className="flex justify-between py-0.5">
                <span className="text-stone-500">{t('contentHealth.feedbackText')}</span>
                <span className="tabular-nums font-medium text-stone-700">{fmt(content.feedbacks.text)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
