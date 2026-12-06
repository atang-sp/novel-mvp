import { z } from 'zod'
import { redirect } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'
import { createClient } from '@/utils/supabase/server'
import { isAdminUser } from '@/lib/admin-auth'
import { readGenerationDiagnostics, readRecentAppErrors, readRecentAlerts, readLatencyPercentiles, type AppErrorLogRow, type AppAlertRow } from '@/lib/read-generation-diagnostics'

export const dynamic = 'force-dynamic'

function paramString(value: string | string[] | undefined, max = 100): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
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
              <td className="px-3 py-2 font-mono">{row.error_code}</td>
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
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !isAdminUser(user)) redirect('/')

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
    readLatencyPercentiles(user),
  ])
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium', timeZone: 'UTC' })
  const timestamp = (value: string | null) => value ? date.format(new Date(value)) : '—'

  return (
    <main className="min-h-screen bg-stone-50 px-4 py-10 text-stone-900">
      <div className="mx-auto max-w-6xl space-y-6">
        <Link href="/admin" className="text-sm font-medium underline">{t('back')}</Link>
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
        {latency && (
          <section className="space-y-3 border-t border-blue-200 pt-6">
            <h2 className="text-lg font-semibold text-blue-900">Latency (last 60 min)</h2>
            <div className="grid gap-4 sm:grid-cols-3">
              {(['generate', 'evaluate', 'refine'] as const).map(op => {
                const d = latency[op]
                return (
                  <div key={op} className="rounded-lg border border-blue-200 bg-white p-4 text-sm">
                    <h3 className="mb-2 font-semibold capitalize">{op}</h3>
                    {d ? (
                      <dl className="grid grid-cols-2 gap-1 text-xs">
                        <dt>Samples</dt><dd className="font-mono">{d.sample_count}</dd>
                        <dt>P50</dt><dd className="font-mono">{d.p50_total_ms != null ? `${Math.round(d.p50_total_ms)}ms` : '—'}</dd>
                        <dt>P95</dt><dd className="font-mono">{d.p95_total_ms != null ? `${Math.round(d.p95_total_ms)}ms` : '—'}</dd>
                        <dt>P99</dt><dd className="font-mono">{d.p99_total_ms != null ? `${Math.round(d.p99_total_ms)}ms` : '—'}</dd>
                        {op === 'generate' && d.p50_first_text_ms != null && (
                          <><dt>First text P50</dt><dd className="font-mono">{Math.round(d.p50_first_text_ms)}ms</dd></>
                        )}
                        {d.p50_model_ms != null && (
                          <><dt>Model P50</dt><dd className="font-mono">{Math.round(d.p50_model_ms)}ms</dd></>
                        )}
                      </dl>
                    ) : <p className="text-xs text-stone-500">No data</p>}
                  </div>
                )
              })}
            </div>
          </section>
        )}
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
            <ErrorLogTable rows={recentErrors.rows} timestamp={timestamp} t={t} linkRequestIds />
          ) : (
            <p className="text-sm text-stone-600">{t('noErrorLogs')}</p>
          )}
        </section>
      </div>
    </main>
  )
}
