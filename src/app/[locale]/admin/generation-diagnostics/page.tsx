import { z } from 'zod'
import { redirect } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'
import { createClient } from '@/utils/supabase/server'
import { isAdminUser } from '@/lib/admin-auth'
import { readGenerationDiagnostics } from '@/lib/read-generation-diagnostics'

export const dynamic = 'force-dynamic'

export default async function GenerationDiagnosticsPage({ searchParams }: {
  searchParams: Promise<{ requestId?: string | string[] }>
}) {
  const supabase = await createClient()
  const { data: { user }, error } = await supabase.auth.getUser()
  if (error || !isAdminUser(user)) redirect('/')

  const t = await getTranslations('GenerationDiagnostics')
  const locale = await getLocale()
  const query = (await searchParams).requestId
  const requestId = typeof query === 'string' ? query.trim().slice(0, 100) : ''
  const validId = z.string().uuid().safeParse(requestId).success
  const results = validId ? await readGenerationDiagnostics(user, requestId) : null
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium', timeZone: 'UTC' })
  const timestamp = (value: string | null) => value ? date.format(new Date(value)) : '—'

  return (
    <main className="min-h-screen bg-stone-50 px-4 py-10 text-stone-900">
      <div className="mx-auto max-w-5xl space-y-6">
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
          </>
        )}
      </div>
    </main>
  )
}
