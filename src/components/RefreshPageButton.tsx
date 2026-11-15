'use client'

import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useTranslations } from 'next-intl'

export default function RefreshPageButton() {
  const t = useTranslations('Navbar')
  const [refreshing, setRefreshing] = useState(false)

  const refresh = () => {
    // Readers can checkpoint their latest text or veto navigation while busy.
    if (!window.dispatchEvent(new Event('novel:before-refresh', { cancelable: true }))) return
    setRefreshing(true)
    const url = new URL(window.location.href)
    url.searchParams.set('_refresh', Date.now().toString())
    // Fetch a new document and its scripts, rather than only refreshing RSC data.
    window.location.replace(url.href)
  }

  return (
    <button type="button" onClick={refresh} disabled={refreshing} title={t('refreshHint')}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stone-200 px-2 py-2 text-xs font-medium text-stone-600 hover:bg-stone-100 disabled:opacity-50">
      <RefreshCw aria-hidden="true" className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
      {refreshing ? t('refreshing') : t('refresh')}
    </button>
  )
}
