'use client'

import { useState } from 'react'
import { Plus, Loader2, Check, X } from 'lucide-react'
import { grantCredits } from '../actions'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'

export function GrantCreditsButton({ userId, userEmail }: { userId: string; userEmail: string }) {
  const locale = useLocale()
  const t = useTranslations('AdminUsers')
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState(20)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<'success' | 'error' | null>(null)
  const [errorMsg, setErrorMsg] = useState('')

  const handleGrant = async () => {
    if (!Number.isInteger(amount) || amount < 1 || amount > 100000) return
    setBusy(true)
    setResult(null)
    setErrorMsg('')
    try {
      await grantCredits(userId, amount, locale)
      setResult('success')
      setTimeout(() => {
        setOpen(false)
        setResult(null)
        router.refresh()
      }, 1200)
    } catch (e) {
      setResult('error')
      setErrorMsg(e instanceof Error ? e.message : t('grantFailed'))
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 transition-colors"
        title={t('grantCredits')}
      >
        <Plus className="w-3.5 h-3.5" />
        {t('grantCredits')}
      </button>
    )
  }

  return (
    <div className="flex flex-col gap-2 min-w-[180px]">
      <div className="text-xs text-stone-500 truncate" title={userEmail}>
        {t('grantTo', { email: userEmail })}
      </div>
      <div className="flex items-center gap-2">
        <input
          type="number"
          min={1}
          max={100000}
          step={1}
          value={amount}
          onChange={e => setAmount(Number(e.target.value))}
          className="w-24 px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all"
          disabled={busy}
        />
        <button
          onClick={handleGrant}
          disabled={busy || result === 'success' || !Number.isInteger(amount) || amount < 1 || amount > 100000}
          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 transition-colors disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
          {t('confirm')}
        </button>
        <button
          onClick={() => { setOpen(false); setResult(null); setErrorMsg('') }}
          disabled={busy}
          className="inline-flex items-center rounded-lg border border-stone-200 p-1.5 text-stone-400 hover:text-stone-700 hover:bg-stone-50 transition-colors disabled:opacity-50"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      {result === 'success' && (
        <div className="text-xs text-emerald-600">{t('grantSuccess', { count: amount.toLocaleString(locale) })}</div>
      )}
      {result === 'error' && (
        <div className="text-xs text-rose-600">{errorMsg}</div>
      )}
    </div>
  )
}
