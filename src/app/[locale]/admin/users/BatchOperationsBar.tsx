'use client'

import { useState } from 'react'
import { Users, Loader2, Check, X } from 'lucide-react'
import { batchGrantCredits } from '../actions'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'

export function BatchOperationsBar({
  selectedCount,
  selectedUserIds,
  onClear,
}: {
  selectedCount: number
  selectedUserIds: string[]
  onClear: () => void
}) {
  const locale = useLocale()
  const t = useTranslations('AdminUsers')
  const router = useRouter()
  const [amount, setAmount] = useState(20)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<'success' | 'error' | null>(null)
  const [errorMsg, setErrorMsg] = useState('')

  const handleBatchGrant = async () => {
    if (!Number.isInteger(amount) || amount < 1) return
    setBusy(true)
    setResult(null)
    setErrorMsg('')
    try {
      await batchGrantCredits(selectedUserIds, amount, locale)
      setResult('success')
      setTimeout(() => {
        setResult(null)
        onClear()
        router.refresh()
      }, 1500)
    } catch (e) {
      setResult('error')
      setErrorMsg(e instanceof Error ? e.message : t('batchGrantFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="sticky top-0 z-10 flex items-center gap-4 px-6 py-3 bg-blue-50 border-b border-blue-200 text-sm">
      <div className="flex items-center gap-2 text-blue-700 font-medium">
        <Users className="w-4 h-4" />
        {t('selectedCount', { count: selectedCount })}
      </div>

      <div className="flex items-center gap-2 ml-auto">
        <span className="text-xs text-blue-600">{t('batchGrant')}</span>
        <input
          type="number"
          min={1}
          max={100000}
          step={1}
          value={amount}
          onChange={e => setAmount(Number(e.target.value))}
          className="w-20 px-2 py-1 border border-blue-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          disabled={busy}
        />
        <button
          onClick={handleBatchGrant}
          disabled={busy || !Number.isInteger(amount) || amount < 1}
          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          {t('confirmBatchGrant')}
        </button>
        <button
          onClick={onClear}
          disabled={busy}
          className="inline-flex items-center gap-1 rounded-lg border border-blue-200 px-2.5 py-1.5 text-xs text-blue-600 hover:bg-blue-100 transition-colors disabled:opacity-50"
        >
          <X className="w-3.5 h-3.5" />
          {t('clearSelection')}
        </button>
      </div>

      {result === 'success' && <span className="text-xs text-emerald-600">{t('batchGrantSuccess', { count: amount.toLocaleString(locale), users: selectedCount })}</span>}
      {result === 'error' && <span className="text-xs text-rose-600">{errorMsg}</span>}
    </div>
  )
}
