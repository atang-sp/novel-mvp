import { z } from 'zod'
import { getLocale, getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'
import { createClient } from '@/utils/supabase/server'
import { readGenerationDiagnostics, readRecentAppErrors, readRecentAlerts, readWritingLatency, type AppErrorLogRow, type AppAlertRow } from '@/lib/read-generation-diagnostics'

export const dynamic = 'force-dynamic'

function paramString(value: string | string[] | undefined, max = 100): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function seconds(ms: number | null) {
  if (ms == null) return '—'
  return ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' s'
}

function ErrorLogTable({
  rows,
  timestamp,
  t,
  linkRequestIds,
}: {
  rows: AppErrorLogRow[]
  timestamp: (value: string | null) => string
  t: (key: string) => string
  linkRequestIds?: boolean
}) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-white">
      <table className="w-full text-left text-xs sm:text-sm">
        <thead className="border-b bg-stone-100">
          <tr>
            <th className="whitespace-nowrap px-3 py-2" scope="col">{t('time')}</th>
            <th className="whitespace-nowrap px-3 py-2" scope="col">{t('filterLevel')}</th>
            <th className="whitespace-nowrap px-3 py-2" scope="col">{t('source')}</th>
            <th className="whitespace-nowrap px-3 py-2" scope="col">{t('code')}</th>
            <th className="whitespace-nowrap px-3 py-2" scope="col">{t('http')}</th>
            <th className="whitespace-nowrap px-3 py-2" scope="col">{t('provider')}</th>
            <th className="whitespace-nowrap px-3 py-2" scope="col">{t('requestId')}</th>
            <th className="whitespace-nowrap px-3 py-2" scope="col">{t('message')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id} className="border-b align-top last:border-0">
              <td className="whitespace-nowrap px-3 py-2" title={row.created_at}>{timestamp(row.created_at)}</td>
              <td className="px-3 py-2 font-mono">{row.level}</td>
              <td className="whitespace-nowrap px-3 py-2 font-mono">{row.source}<div className="text-[11px] text-stone-500">{row.route}</div></td>
              <td className="px-3 py-2 font-mono">{row.error_code}
                {row.resolution && <div className="mt-1 font-sans font-medium">{t(row.resolution)}</div>}
              </td>
              <td className="px-3 py-2">{row.http_status ?? '—'}{row.upstream_status ? ` / ${row.upstream_status}` : ''}</td>
              <td className="px-3 py-2 font-mono">{row.provider ?? '—'}</td>
              <td className="px-3 py-2 font-mono text-[11px]">
                {row.request_id ? (
                  linkRequestIds ? (
                    <Link href={`/admin/generation-diagnostics?requestId=${encodeURIComponent(row.request_id)}`} className="underline">
                      {row.request_id}
                    </Link>
                  ) : row.request_id
                ) : '—'}
              </td>
              <td className="max-w-md px-3 py-2 break-words">
                <div>{row.message ?? '—'}</div>
                {row.details && (
                  <pre className="mt-1 max-h-24 overflow-auto rounded bg-stone-50 p-1.5 text-[11px] text-stone-600">
                    {JSON.stringify(row.details)}
                  </pre>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default async function GenerationDiagnosticsPage({ searchParams }: {
  searchParams: Promise<{
    requestId?: string | string[]
    errorCode?: string | string[]
    source?: string | string[]
    level?: string | string[]
    storyId?: string | string[]
  }>
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  const t = await getTranslations('GenerationDiagnostics')
  const locale = await getLocale()
  const params = await searchParams
  const requestId = paramString(params.requestId)
  const errorCode = paramString(params.errorCode, 64)
  const source = paramString(params.source, 64)
  const levelRaw = paramString(params.level, 10)
  const level = levelRaw === 'warn' || levelRaw === 'error' ? levelRaw : undefined
  const storyId = paramString(params.storyId)
  const validId = z.string().uuid().safeParse(requestId).success
  const [results, recentErrors, recentAlerts, latency] = await Promise.all([
    validId ? readGenerationDiagnostics(user, requestId) : Promise.resolve(null),
    readRecentAppErrors(user, { errorCode, source, level, storyId, limit: 30 }),
    readRecentAlerts(user, 20),
    readWritingLatency(user),
  ])
  const interruptions = new Map((recentErrors?.rows ?? [])
    .filter(row => row.request_id && row.error_code === 'GENERATION_CONNECTION_INTERRUPTED' && row.source.startsWith('client:'))
    .map(row => [row.request_id, row.resolution]))
  const outcomes = [...interruptions.values()]
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium', timeZone: 'UTC' })
  const timestamp = (value: string | null) => value ? date.format(new Date(value)) : '—'

  return (
    <main className="px-4 py-8 sm:px-6 text-stone-900">
      <div className="mx-auto max-w-6xl space-y-6">
        <h1 className="text-2xl font-bold">{t('title')}</h1>
        <form className="flex flex-wrap items-end gap-2" method="get">
          <label className="grid w-full max-w-md gap-1 text-sm font-medium">
            {t('requestId')}
            <input name="requestId" defaultValue={requestId} required maxLength={80} spellCheck={false}
              className="rounded-md border border-stone-300 bg-white px-3 py-2 font-mono" />
          </label>
          <button type="submit" className="rounded-md bg-stone-900 px-4 py-2 text-sm text-white">{t('search')}</button>
        </form>
        {requestId && !validId && <p role="alert">{t('invalidId')}</p>}
        {results?.unavailable && <p role="alert">{t('unavailable')}</p>}
        {results && !results.unavailable && (
          <>
            <section className="space-y-2">
              <h2 className="font-semibold">{t('ledger')}</h2>
              {results.ledger ? (
                <dl className="grid gap-2 rounded-lg border bg-white p-4 text-sm sm:grid-cols-2">
                  <div><dt>{t('ledgerStatus')}</dt><dd className="font-mono">{results.ledger.status}</dd></div>
                  <div><dt>{t('reservedAt')}</dt><dd>{timestamp(results.ledger.reserved_at)}</dd></div>
                  <div><dt>{t('settledAt')}</dt><dd>{timestamp(results.ledger.settled_at)}</dd></div>
                  <div><dt>{t('creditsNet')}</dt><dd>{results.credits}</dd></div>
                  <div><dt>{t('code')}</dt><dd className="break-all font-mono">{results.ledger.error_code ?? '—'}</dd></div>
                </dl>
              ) : <p className="text-sm text-stone-600">{t('noLedger')}</p>}
            </section>
            <section className="space-y-2">
              <h2 className="font-semibold">{t('timeline')}</h2>
              {results.events.length ? (
                <div className="overflow-x-auto rounded-lg border bg-white">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b bg-stone-100"><tr>
                      {['time', 'event', 'http', 'code', 'outcome', 'elapsed'].map(key => <th className="whitespace-nowrap px-3 py-2" scope="col" key={key}>{t(key)}</th>)}
                    </tr></thead>
                    <tbody>
                      {results.events.map(event => (
                        <tr key={`${event.story_id}:${event.user_id}:${event.event}`} className="border-b last:border-0">
                          <td className="whitespace-nowrap px-3 py-2" title={event.observed_at}>{timestamp(event.observed_at)}</td>
                          <td className="whitespace-nowrap px-3 py-2">{t(event.event)}</td>
                          <td className="px-3 py-2">{event.http_status ?? '—'}</td>
                          <td className="px-3 py-2 font-mono">{event.code ?? '—'}</td>
                          <td className="px-3 py-2 font-mono">{event.outcome ?? '—'}</td>
                          <td className="px-3 py-2">{event.elapsed_ms ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="text-sm text-stone-600">{t('noEvents')}</p>}
            </section>
            <section className="space-y-2">
              <h2 className="font-semibold">{t('errorLogs')}</h2>
              {results.errorLogs.length
                ? <ErrorLogTable rows={results.errorLogs} timestamp={timestamp} t={t} />
                : <p className="text-sm text-stone-600">{t('noErrorLogs')}</p>}
            </section>
          </>
        )}
        <section className="space-y-3 border-t border-stone-200 pt-6">
          <h2 className="text-lg font-semibold">{t('latency.title')}</h2>
          {!latency ? <p role="status">{t('unavailable')}</p> : <>
            <p className="text-xs text-stone-600">{t('latency.note')}</p>
            {([60, 1440] as const).map(minutes => {
              const saves = latency.find(row => row.minutes === minutes && row.operation === 'evaluate' && row.outcome === 'ok')
              return (
                <div key={minutes} className="overflow-x-auto rounded-lg border bg-white">
                  <table className="w-full whitespace-nowrap text-right text-xs tabular-nums">
                    <caption className="whitespace-normal px-3 py-2 text-left text-sm font-semibold">
                      {t(minutes === 60 ? 'latency.hour' : 'latency.day')}
                      {saves && (saves.fresh_saves > 0 || saves.reuses > 0) && (
                        <span className="ml-4 text-xs font-normal text-stone-700">
                          {t('latency.save')} · {t('latency.fresh')} {seconds(saves.fresh_ms)} (n={saves.fresh_saves})
                          {' · '}{t('latency.reused')} {seconds(saves.reused_ms)} (n={saves.reuses})
                        </span>
                      )}
                    </caption>
                    <thead className="bg-stone-100">
                      <tr>
                        {(['operation', 'outcome', 'samples', 'retry', 'reuse'] as const).map(key =>
                          <th key={key} scope="col" className="px-3 py-2 first:text-left">{t('latency.' + key)}</th>)}
                        {['P50', 'P95', 'P99', t('latency.first'), t('latency.context'), t('latency.model'), t('latency.perK')].map(label =>
                          <th key={label} scope="col" className="px-3 py-2">{label}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {(['generate', 'evaluate', 'refine'] as const).flatMap(op =>
                        (['ok', 'issues', 'failed'] as const).map(outcome => {
                          const d = latency.find(row => row.minutes === minutes && row.operation === op && row.outcome === outcome)
                          if (!d && outcome !== 'ok') return null
                          return <tr key={op + outcome} className="border-t">
                            <th scope="row" className="px-3 py-2 text-left">{t('latency.' + op)}</th>
                            <td className={outcome === 'failed' ? 'text-red-700' : outcome === 'issues' ? 'text-amber-800' : 'text-emerald-800'}>
                              {t('latency.' + outcome)}
                            </td>
                            <td className="px-3">{d?.samples ?? 0}</td>
                            <td className="px-3">{d?.retry_samples
                              ? `${(100 * d.retries / d.retry_samples).toFixed(1)}% (${d.retries}/${d.retry_samples})` : '—'}</td>
                            <td className="px-3">{op === 'evaluate' && d ? d.reuses : '—'}</td>
                            {(['p50_ms','p95_ms','p99_ms','first_ms','context_ms','model_ms','per_k_ms'] as const).map(key =>
                              <td className="px-3" key={key}>{seconds(d?.[key] ?? null)}</td>)}
                          </tr>
                        }))}
                    </tbody>
                  </table>
                </div>
              )
            })}
          </>}
        </section>
        {recentAlerts && recentAlerts.rows.length > 0 && (
          <section className="space-y-3 border-t border-red-200 pt-6">
            <h2 className="text-lg font-semibold text-red-900">Alerts</h2>
            <div className="overflow-x-auto rounded-lg border border-red-200 bg-white">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="border-b bg-red-50">
                  <tr>
                    <th className="whitespace-nowrap px-3 py-2" scope="col">{t('time')}</th>
                    <th className="whitespace-nowrap px-3 py-2" scope="col">Type</th>
                    <th className="whitespace-nowrap px-3 py-2" scope="col">{t('code')}</th>
                    <th className="whitespace-nowrap px-3 py-2" scope="col">{t('source')}</th>
                    <th className="whitespace-nowrap px-3 py-2" scope="col">Count</th>
                    <th className="whitespace-nowrap px-3 py-2" scope="col">Threshold</th>
                    <th className="whitespace-nowrap px-3 py-2" scope="col">{t('requestId')}</th>
                  </tr>
                </thead>
                <tbody>
                  {recentAlerts.rows.map((row: AppAlertRow) => (
                    <tr key={row.id} className="border-b align-top last:border-0">
                      <td className="whitespace-nowrap px-3 py-2" title={row.created_at}>{timestamp(row.created_at)}</td>
                      <td className="px-3 py-2 font-mono">{row.alert_type}</td>
                      <td className="px-3 py-2 font-mono">{row.error_code ?? '—'}</td>
                      <td className="px-3 py-2 font-mono">{row.source ?? '—'}</td>
                      <td className="px-3 py-2 font-semibold text-red-700">{row.hit_count}</td>
                      <td className="px-3 py-2">{row.threshold} / {row.window_minutes}min</td>
                      <td className="px-3 py-2 font-mono text-[11px]">
                        {row.sample_request_id ? (
                          <Link href={`/admin/generation-diagnostics?requestId=${encodeURIComponent(row.sample_request_id)}`} className="underline">
                            {row.sample_request_id.slice(0, 12)}...
                          </Link>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section className="space-y-3 border-t border-stone-200 pt-6">
          <h2 className="text-lg font-semibold">{t('recentErrors')}</h2>
          <form className="flex flex-wrap items-end gap-3" method="get">
            {validId && <input type="hidden" name="requestId" value={requestId} />}
            <label className="grid gap-1 text-xs font-medium">
              {t('filterCode')}
              <input name="errorCode" defaultValue={errorCode} maxLength={64} spellCheck={false}
                className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 font-mono text-sm" />
            </label>
            <label className="grid gap-1 text-xs font-medium">
              {t('filterSource')}
              <input name="source" defaultValue={source} maxLength={64} spellCheck={false}
                className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 font-mono text-sm" />
            </label>
            <label className="grid gap-1 text-xs font-medium">
              {t('filterLevel')}
              <select name="level" defaultValue={level ?? ''} className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-sm">
                <option value="">{t('allLevels')}</option>
                <option value="error">error</option>
                <option value="warn">warn</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs font-medium">
              {t('filterStoryId')}
              <input name="storyId" defaultValue={storyId} maxLength={64} spellCheck={false}
                className="rounded-md border border-stone-300 bg-white px-2.5 py-1.5 font-mono text-sm" />
            </label>
            <button type="submit" className="rounded-md bg-stone-900 px-3 py-1.5 text-sm text-white">{t('filterSubmit')}</button>
            <Link href="/admin/generation-diagnostics" className="rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm">{t('resetFilters')}</Link>
          </form>
          {recentErrors?.unavailable ? (
            <p role="alert" className="text-sm text-amber-800">{t('errorLogsUnavailable')}</p>
          ) : recentErrors?.rows.length ? (
            <>
              {outcomes.length > 0 && <p className="text-sm text-stone-600">{t('interruptionSummary', {
                count: outcomes.length,
                completed: outcomes.filter(value => value === 'generationFinished').length,
                refunded: outcomes.filter(value => value === 'generationRefunded').length,
                failed: outcomes.filter(value => value === 'generationFailed').length,
              })}</p>}
              <ErrorLogTable rows={recentErrors.rows} timestamp={timestamp} t={t} linkRequestIds />
            </>
          ) : (
            <p className="text-sm text-stone-600">{t('noErrorLogs')}</p>
          )}
        </section>
      </div>
    </main>
  )
}
