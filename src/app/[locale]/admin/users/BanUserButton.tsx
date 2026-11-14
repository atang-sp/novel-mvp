'use client'

import { useState } from 'react'
import { ShieldBan, ShieldCheck, Loader2, X } from 'lucide-react'
import { banUser, unbanUser } from '../actions'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'

const BAN_DURATIONS = [
  { value: '24h', labelKey: 'ban24h' },
  { value: '7d', labelKey: 'ban7d' },
  { value: '30d', labelKey: 'ban30d' },
  { value: '365d', labelKey: 'ban1y' },
  { value: '876000h', labelKey: 'banPermanent' },
] as const

export function BanUserButton({
  userId,
  userEmail,
  isBanned,
}: {
  userId: string
  userEmail: string
  isBanned: boolean
}) {
  const locale = useLocale()
  const t = useTranslations('AdminUsers')
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [duration, setDuration] = useState('24h')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<'success' | 'error' | null>(null)
  const [errorMsg, setErrorMsg] = useState('')

  const handleBan = async () => {
    setBusy(true)
    setResult(null)
    setErrorMsg('')
    try {
      await banUser(userId, duration, reason, locale)
      setResult('success')
      setTimeout(() => {
        setOpen(false)
        setResult(null)
        setReason('')
        router.refresh()
      }, 1200)
    } catch (e) {
      setResult('error')
      setErrorMsg(e instanceof Error ? e.message : t('banFailed'))
    } finally {
      setBusy(false)
    }
  }

  const handleUnban = async () => {
    setBusy(true)
    setResult(null)
    setErrorMsg('')
    try {
      await unbanUser(userId, locale)
      setResult('success')
      setTimeout(() => {
        setResult(null)
        router.refresh()
      }, 1200)
    } catch (e) {
      setResult('error')
      setErrorMsg(e instanceof Error ? e.message : t('unbanFailed'))
    } finally {
      setBusy(false)
    }
  }

  if (isBanned && !open) {
    return (
      <div className="flex items-center gap-1.5">
        <button
          onClick={handleUnban}
          disabled={busy}
          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 transition-colors disabled:opacity-50"
          title={t('unban')}
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
          {t('unban')}
        </button>
        {result === 'success' && <span className="text-xs text-emerald-600">{t('unbanSuccess')}</span>}
        {result === 'error' && <span className="text-xs text-rose-600">{errorMsg}</span>}
      </div>
    )
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 transition-colors"
        title={t('ban')}
      >
        <ShieldBan className="w-3.5 h-3.5" />
        {t('ban')}
      </button>
    )
  }

  return (
    <div className="flex flex-col gap-2 min-w-[220px]">
      <div className="text-xs text-stone-500 truncate" title={userEmail}>
        {t('banTarget', { email: userEmail })}
      </div>
      <select
        value={duration}
        onChange={e => setDuration(e.target.value)}
        className="w-full px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition-all"
        disabled={busy}
      >
        {BAN_DURATIONS.map(d => (
          <option key={d.value} value={d.value}>{t(d.labelKey)}</option>
        ))}
      </select>
      <input
        type="text"
        value={reason}
        onChange={e => setReason(e.target.value)}
        placeholder={t('banReasonPlaceholder')}
        className="w-full px-2 py-1.5 border border-stone-200 rounded-lg text-xs bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition-all"
        disabled={busy}
      />
      <div className="flex items-center gap-2">
        <button
          onClick={handleBan}
          disabled={busy}
          className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700 transition-colors disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldBan className="w-3.5 h-3.5" />}
          {t('confirmBan')}
        </button>
        <button
          onClick={() => { setOpen(false); setResult(null); setErrorMsg('') }}
          disabled={busy}
          className="inline-flex items-center rounded-lg border border-stone-200 p-1.5 text-stone-400 hover:text-stone-700 hover:bg-stone-50 transition-colors disabled:opacity-50"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      {result === 'success' && <div className="text-xs text-emerald-600">{t('banSuccess')}</div>}
      {result === 'error' && <div className="text-xs text-rose-600">{errorMsg}</div>}
    </div>
  )
}
