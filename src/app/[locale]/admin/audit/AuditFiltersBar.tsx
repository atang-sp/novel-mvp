'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useState, useCallback } from 'react'
import { Search, X, Filter } from 'lucide-react'
import { useTranslations } from 'next-intl'

const SOURCES = [
  'all',
  'invite',
  'generation_reserve',
  'generation_refund',
  'admin_grant',
  'sso_grant',
  'admin_deduct',
] as const

const GENERATION_STATUSES = [
  'all',
  'reserved',
  'running',
  'succeeded',
  'failed',
  'refunded',
  'refund_pending',
] as const

const HAS_ERROR_OPTIONS = ['all', 'error', 'no_error'] as const

export function AuditFiltersBar() {
  const t = useTranslations('AdminAudit')
  const router = useRouter()
  const searchParams = useSearchParams()

  const [source, setSource] = useState(searchParams.get('source') || 'all')
  const [userId, setUserId] = useState(searchParams.get('userId') || '')
  const [dateFrom, setDateFrom] = useState(searchParams.get('dateFrom') || '')
  const [dateTo, setDateTo] = useState(searchParams.get('dateTo') || '')
  const [errorCode, setErrorCode] = useState(searchParams.get('errorCode') || '')
  const [hasError, setHasError] = useState(searchParams.get('hasError') || 'all')
  const [generationStatus, setGenerationStatus] = useState(searchParams.get('generationStatus') || 'all')

  const handleApply = useCallback(() => {
    const params = new URLSearchParams()
    if (source && source !== 'all') params.set('source', source)
    if (userId.trim()) params.set('userId', userId.trim())
    if (dateFrom) params.set('dateFrom', dateFrom)
    if (dateTo) params.set('dateTo', dateTo)
    if (errorCode.trim()) params.set('errorCode', errorCode.trim())
    if (hasError && hasError !== 'all') params.set('hasError', hasError)
    if (generationStatus && generationStatus !== 'all') params.set('generationStatus', generationStatus)
    params.delete('page')
    router.push(`?${params.toString()}`)
  }, [source, userId, dateFrom, dateTo, errorCode, hasError, generationStatus, router])

  const handleClear = useCallback(() => {
    setSource('all')
    setUserId('')
    setDateFrom('')
    setDateTo('')
    setErrorCode('')
    setHasError('all')
    setGenerationStatus('all')
    router.push('?')
  }, [router])

  return (
    <div className="bg-white rounded-2xl border border-stone-200 shadow-sm p-4">
      <div className="flex items-center gap-2 mb-3">
        <Filter className="w-4 h-4 text-stone-500" />
        <span className="text-sm font-medium text-stone-700">{t('filters')}</span>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label className="text-xs text-stone-500">{t('sourceFilter')}</label>
          <select
            value={source}
            onChange={e => setSource(e.target.value)}
            className="block px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            {SOURCES.map(s => (
              <option key={s} value={s}>{s === 'all' ? t('allSources') : s}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-xs text-stone-500">{t('userIdFilter')}</label>
          <input
            type="text"
            value={userId}
            onChange={e => setUserId(e.target.value)}
            placeholder={t('userIdPlaceholder')}
            className="block w-48 px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs text-stone-500">{t('dateFrom')}</label>
          <input
            type="date"
            value={dateFrom}
            onChange={e => setDateFrom(e.target.value)}
            className="block px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs text-stone-500">{t('dateTo')}</label>
          <input
            type="date"
            value={dateTo}
            onChange={e => setDateTo(e.target.value)}
            className="block px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs text-stone-500">{t('errorCodeFilter')}</label>
          <input
            type="text"
            value={errorCode}
            onChange={e => setErrorCode(e.target.value)}
            placeholder={t('errorCodePlaceholder')}
            className="block w-40 px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 font-mono"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs text-stone-500">{t('hasErrorFilter')}</label>
          <select
            value={hasError}
            onChange={e => setHasError(e.target.value)}
            className="block px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            {HAS_ERROR_OPTIONS.map(o => (
              <option key={o} value={o}>{t(`hasError_${o}`)}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label className="text-xs text-stone-500">{t('generationStatusFilter')}</label>
          <select
            value={generationStatus}
            onChange={e => setGenerationStatus(e.target.value)}
            className="block px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          >
            {GENERATION_STATUSES.map(s => (
              <option key={s} value={s}>{s === 'all' ? t('allStatuses') : s}</option>
            ))}
          </select>
        </div>
        <button
          onClick={handleApply}
          className="px-3 py-1.5 bg-stone-900 text-white rounded-lg text-xs font-medium hover:bg-stone-800 transition-colors"
        >
          <Search className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleClear}
          className="px-3 py-1.5 border border-stone-200 rounded-lg text-xs text-stone-500 hover:bg-stone-50 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  )
}
