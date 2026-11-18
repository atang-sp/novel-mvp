'use client'

import { useState } from 'react'
import { ShieldBan, ShieldCheck, Loader2 } from 'lucide-react'
import { banUser, unbanUser } from '../actions'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'

const BAN_DURATIONS = [
  { value: '24h', labelKey: 'ban24h' },
  { value: '7d', labelKey: 'ban7d' },
  { value: '30d', labelKey: 'ban30d' },
  { value: '365d', labelKey: 'ban1y' },
  { value: '876000h', labelKey: 'banPermanent' },
] as const

export function BanUserDialog({
  userId,
  userEmail,
  isBanned,
  open,
  onOpenChange,
}: {
  userId: string
  userEmail: string
  isBanned: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const locale = useLocale()
  const t = useTranslations('AdminUsers')
  const router = useRouter()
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
        onOpenChange(false)
        setResult(null)
        setReason('')
        router.refresh()
      }, 800)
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
        onOpenChange(false)
        setResult(null)
        router.refresh()
      }, 800)
    } catch (e) {
      setResult('error')
      setErrorMsg(e instanceof Error ? e.message : t('unbanFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{isBanned ? t('unban') : t('ban')}</AlertDialogTitle>
          <AlertDialogDescription>
            {isBanned
              ? t('banTarget', { email: userEmail }).replace(t('ban'), t('unban'))
              : t('banTarget', { email: userEmail })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!isBanned && (
          <div className="space-y-3">
            <Select value={duration} onValueChange={(v) => { if (v) setDuration(v) }} disabled={busy}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BAN_DURATIONS.map(d => (
                  <SelectItem key={d.value} value={d.value}>{t(d.labelKey)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              type="text"
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder={t('banReasonPlaceholder')}
              disabled={busy}
            />
          </div>
        )}
        {result === 'success' && <p className="text-sm text-emerald-600">{isBanned ? t('unbanSuccess') : t('banSuccess')}</p>}
        {result === 'error' && <p className="text-sm text-destructive">{errorMsg}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy} />
          {isBanned ? (
            <Button onClick={handleUnban} disabled={busy}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
              {t('unban')}
            </Button>
          ) : (
            <Button variant="destructive" onClick={handleBan} disabled={busy}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldBan className="w-4 h-4" />}
              {t('confirmBan')}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function BanUserButton({
  userId,
  userEmail,
  isBanned,
}: {
  userId: string
  userEmail: string
  isBanned: boolean
}) {
  const t = useTranslations('AdminUsers')
  const [open, setOpen] = useState(false)

  return (
    <>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogTrigger
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
            isBanned
              ? 'border-emerald-200 bg-background text-emerald-700 hover:bg-emerald-50'
              : 'border-rose-200 bg-background text-rose-700 hover:bg-rose-50'
          }`}
        >
          {isBanned ? <ShieldCheck className="w-3.5 h-3.5" /> : <ShieldBan className="w-3.5 h-3.5" />}
          {isBanned ? t('unban') : t('ban')}
        </AlertDialogTrigger>
      </AlertDialog>
      <BanUserDialog userId={userId} userEmail={userEmail} isBanned={isBanned} open={open} onOpenChange={setOpen} />
    </>
  )
}
