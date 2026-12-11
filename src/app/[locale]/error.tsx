'use client'

import { useEffect, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import { Link } from '@/i18n/routing'
import { useTranslations } from 'next-intl'
import { isChunkLoadError, reportBoundaryError } from '@/lib/chunk-load-recovery'

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const t = useTranslations('ErrorPage')
  const [reported, setReported] = useState<{ error: Error; id: string } | null>(null)
  const reference = reported?.error === error ? reported.id || error.digest : error.digest

  useEffect(() => {
    setReported({ error, id: reportBoundaryError(error, 'route_error_boundary') })
  }, [error])

  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center p-6 text-center">
      <div className="mb-6 flex h-16 w-16 items-center justify-center rounded-full bg-rose-100 text-rose-600">
        <AlertCircle className="h-8 w-8" />
      </div>
      <h2 className="mb-3 text-2xl font-bold text-stone-900">{t('title')}</h2>
      <p className="mb-4 max-w-md text-sm text-stone-500">
        {t('description')}
      </p>
      {reference && (
        <p className="mb-6 font-mono text-xs text-stone-400 select-all">
          {t('digest', { digest: reference })}
        </p>
      )}
      <div className="flex flex-col sm:flex-row gap-4">
        <button
          onClick={() => isChunkLoadError(error) ? window.location.reload() : reset()}
          className="rounded-xl bg-stone-900 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-stone-800 transition-colors"
        >
          {t('retry')}
        </button>
        <Link
          href="/"
          className="rounded-xl border border-stone-200 bg-white px-6 py-2.5 text-sm font-semibold text-stone-700 shadow-sm hover:bg-stone-50 transition-colors"
        >
          {t('backHome')}
        </Link>
      </div>
    </div>
  )
}
