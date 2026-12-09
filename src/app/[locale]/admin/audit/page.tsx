import { Link } from '@/i18n/routing'
import { FileText, Bug } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { getAuditLogs } from './actions'
import { AuditFiltersBar } from './AuditFiltersBar'
import { ExportCsvButton } from '../ExportCsvButton'
import { Suspense } from 'react'

export const dynamic = 'force-dynamic'

const SOURCE_COLORS: Record<string, string> = {
  invite: 'bg-blue-100 text-blue-700',
  generation_reserve: 'bg-rose-100 text-rose-700',
  generation_refund: 'bg-emerald-100 text-emerald-700',
  admin_grant: 'bg-purple-100 text-purple-700',
  sso_grant: 'bg-indigo-100 text-indigo-700',
  admin_deduct: 'bg-amber-100 text-amber-700',
}

const STATUS_COLORS: Record<string, string> = {
  reserved: 'bg-stone-100 text-stone-600',
  running: 'bg-blue-100 text-blue-700',
  succeeded: 'bg-emerald-100 text-emerald-700',
  failed: 'bg-rose-100 text-rose-700',
  refunded: 'bg-amber-100 text-amber-700',
  refund_pending: 'bg-orange-100 text-orange-700',
}

function formatDate(value: string | null | undefined, locale: string) {
  if (!value) return '—'
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Shanghai',
  }).format(new Date(value))
}

type SearchParams = {
  source?: string; userId?: string; dateFrom?: string; dateTo?: string
  errorCode?: string; hasError?: string; generationStatus?: string; page?: string
}

export default async function AdminAuditPage({ searchParams }: {
  searchParams: Promise<SearchParams>
}) {
  const locale = await getLocale()
  const t = await getTranslations('AdminAudit')

  const sp = await searchParams
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1)
  const perPage = 50
  const hasError = sp.hasError === 'error' || sp.hasError === 'no_error' ? sp.hasError : undefined

  const { entries, total, totalPages } = await getAuditLogs({
    source: sp.source,
    userId: sp.userId,
    dateFrom: sp.dateFrom,
    dateTo: sp.dateTo,
    errorCode: sp.errorCode,
    hasError: hasError as 'error' | 'no_error' | undefined,
    generationStatus: sp.generationStatus,
    page,
    perPage,
  })

  return (
    <div className="py-8 px-4 sm:px-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <div className="flex items-center gap-4">
          <div className="flex-1">
            <h1 className="text-2xl font-bold text-stone-900 tracking-tight">{t('title')}</h1>
            <p className="mt-1 text-sm text-stone-500">{t('total', { count: total.toLocaleString(locale) })}</p>
          </div>
          <ExportCsvButton href={`/api/admin/export/transactions?${buildExportQuery(sp)}`} />
          <a
            href={`/api/admin/export/failed-calls?${buildFailedCallsQuery(sp)}`}
            download
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 shadow-sm transition-colors"
          >
            <Bug className="w-3.5 h-3.5" />
            {t('exportFailedReport')}
          </a>
        </div>

        <Suspense>
          <AuditFiltersBar />
        </Suspense>

        <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
          <div className="px-6 py-5 border-b border-stone-200 flex items-center gap-2">
            <FileText className="w-5 h-5 text-stone-600" />
            <h2 className="text-lg font-medium text-stone-900">{t('transactionLog')}</h2>
          </div>

          {entries.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-stone-500">{t('noEntries')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1100px] text-left text-sm border-collapse">
                <thead className="bg-stone-50 text-xs font-medium text-stone-500 border-b border-stone-200">
                  <tr>
                    <th className="px-4 py-3">{t('time')}</th>
                    <th className="px-4 py-3">{t('userId')}</th>
                    <th className="px-4 py-3">{t('amount')}</th>
                    <th className="px-4 py-3">{t('source')}</th>
                    <th className="px-4 py-3">{t('requestId')}</th>
                    <th className="px-4 py-3">{t('generationStatusCol')}</th>
                    <th className="px-4 py-3">{t('errorCodeCol')}</th>
                    <th className="px-4 py-3">{t('reference')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {entries.map(entry => (
                    <tr key={entry.id} className="hover:bg-stone-50">
                      <td className="px-4 py-3 text-xs text-stone-600 whitespace-nowrap">{formatDate(entry.created_at, locale)}</td>
                      <td className="px-4 py-3">
                        <Link href={`/admin/users/${entry.user_id}`} className="font-mono text-xs text-blue-700 hover:underline">
                          {entry.user_id.slice(0, 8)}...
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`font-semibold ${entry.amount > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {entry.amount > 0 ? '+' : ''}{entry.amount}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${SOURCE_COLORS[entry.source] || 'bg-stone-100 text-stone-600'}`}>
                          {entry.source}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px]">
                        {entry.request_id ? (
                          <Link
                            href={`/admin/generation-diagnostics?requestId=${encodeURIComponent(entry.request_id)}`}
                            className="text-blue-700 hover:underline"
                          >
                            {entry.request_id.slice(0, 8)}...
                          </Link>
                        ) : (
                          <span className="text-stone-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {entry.generation_status ? (
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_COLORS[entry.generation_status] || 'bg-stone-100 text-stone-600'}`}>
                            {entry.generation_status}
                          </span>
                        ) : (
                          <span className="text-stone-400 text-xs">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {entry.error_code ? (
                          <span className="inline-flex rounded-full px-2 py-0.5 text-xs font-medium bg-rose-100 text-rose-700 font-mono">
                            {entry.error_code}
                          </span>
                        ) : (
                          <span className="text-stone-400 text-xs">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-stone-500 font-mono max-w-[200px] truncate">{entry.reference_key || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2">
            {page > 1 && (
              <Link
                href={`/admin/audit?${buildPageQuery(sp, page - 1)}`}
                className="px-4 py-2 border border-stone-200 rounded-lg text-sm font-medium text-stone-700 bg-white hover:bg-stone-50 transition-colors"
              >
                {t('prev')}
              </Link>
            )}
            <span className="text-sm text-stone-500">
              {t('pageInfo', { current: page.toLocaleString(locale), total: totalPages.toLocaleString(locale) })}
            </span>
            {page < totalPages && (
              <Link
                href={`/admin/audit?${buildPageQuery(sp, page + 1)}`}
                className="px-4 py-2 border border-stone-200 rounded-lg text-sm font-medium text-stone-700 bg-white hover:bg-stone-50 transition-colors"
              >
                {t('next')}
              </Link>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function buildPageQuery(sp: Record<string, string | undefined>, page: number) {
  const params = new URLSearchParams()
  if (sp.source) params.set('source', sp.source)
  if (sp.userId) params.set('userId', sp.userId)
  if (sp.dateFrom) params.set('dateFrom', sp.dateFrom)
  if (sp.dateTo) params.set('dateTo', sp.dateTo)
  if (sp.errorCode) params.set('errorCode', sp.errorCode)
  if (sp.hasError) params.set('hasError', sp.hasError)
  if (sp.generationStatus) params.set('generationStatus', sp.generationStatus)
  params.set('page', String(page))
  return params.toString()
}

function buildExportQuery(sp: Record<string, string | undefined>) {
  const params = new URLSearchParams()
  if (sp.source) params.set('source', sp.source)
  if (sp.userId) params.set('userId', sp.userId)
  if (sp.dateFrom) params.set('dateFrom', sp.dateFrom)
  if (sp.dateTo) params.set('dateTo', sp.dateTo)
  if (sp.errorCode) params.set('errorCode', sp.errorCode)
  if (sp.hasError) params.set('hasError', sp.hasError)
  if (sp.generationStatus) params.set('generationStatus', sp.generationStatus)
  return params.toString()
}

function buildFailedCallsQuery(sp: Record<string, string | undefined>) {
  const params = new URLSearchParams()
  if (sp.dateFrom) params.set('dateFrom', sp.dateFrom)
  if (sp.dateTo) params.set('dateTo', sp.dateTo)
  if (sp.errorCode) params.set('errorCode', sp.errorCode)
  return params.toString()
}
