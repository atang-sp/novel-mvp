'use client'

import { useState } from 'react'
import { Minus, Loader2, Check, X } from 'lucide-react'
import { deductCredits } from '../actions'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'

export function DeductCreditsButton({ userId, userEmail }: { userId: string; userEmail: string }) {
  const locale = useLocale()
  const t = useTranslations('AdminUsers')
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState(1)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<'success' | 'error' | null>(null)
  const [errorMsg, setErrorMsg] = useState('')

  const handleDeduct = async () => {
    if (!Number.isInteger(amount) || amount < 1 || amount > 100000) return
    if (!reason.trim()) return
    setBusy(true)
    setResult(null)
    setErrorMsg('')
    try {
      await deductCredits(userId, amount, reason, locale)
      setResult('success')
      setTimeout(() => {
        setOpen(false)
        setResult(null)
        setReason('')
        router.refresh()
      }, 1200)
    } catch (e) {
      setResult('error')
      setErrorMsg(e instanceof Error ? e.message : t('deductFailed'))
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-50 transition-colors"
        title={t('deductCredits')}
      >
        <Minus className="w-3.5 h-3.5" />
        {t('deductCredits')}
      </button>
    )
  }

  return (
    <div className="flex flex-col gap-2 min-w-[200px]">
      <div className="text-xs text-stone-500 truncate" title={userEmail}>
        {t('deductFrom', { email: userEmail })}
      </div>
      <input
        type="number"
        min={1}
        max={100000}
        step={1}
        value={amount}
        onChange={e => setAmount(Number(e.target.value))}
        className="w-full px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all"
        disabled={busy}
        placeholder={t('deductAmountPlaceholder')}
      />
      <input
        type="text"
        value={reason}
        onChange={e => setReason(e.target.value)}
        placeholder={t('deductReasonPlaceholder')}
        className="w-full px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all"
        disabled={busy}
      />
      <div className="flex items-center gap-2">
        <button
          onClick={handleDeduct}
          disabled={busy || !Number.isInteger(amount) || amount < 1 || !reason.trim()}
          className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 transition-colors disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          {t('confirm')}
        </button>
        <button
          onClick={() => { setOpen(false); setResult(null); setErrorMsg(''); setReason('') }}
          disabled={busy}
          className="inline-flex items-center rounded-lg border border-stone-200 p-1.5 text-stone-400 hover:text-stone-700 hover:bg-stone-50 transition-colors disabled:opacity-50"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      {result === 'success' && <div className="text-xs text-emerald-600">{t('deductSuccess', { count: amount.toLocaleString(locale) })}</div>}
      {result === 'error' && <div className="text-xs text-rose-600">{errorMsg}</div>}
    </div>
  )
}
