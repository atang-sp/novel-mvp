'use client'

import { useState } from 'react'
import { Minus, Loader2 } from 'lucide-react'
import { deductCredits } from '../actions'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export function DeductCreditsDialog({
  userId,
  userEmail,
  open,
  onOpenChange,
}: {
  userId: string
  userEmail: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const locale = useLocale()
  const t = useTranslations('AdminUsers')
  const router = useRouter()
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
        onOpenChange(false)
        setResult(null)
        setReason('')
        router.refresh()
      }, 800)
    } catch (e) {
      setResult('error')
      setErrorMsg(e instanceof Error ? e.message : t('deductFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('deductCredits')}</DialogTitle>
          <DialogDescription>{t('deductFrom', { email: userEmail })}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            type="number"
            min={1}
            max={100000}
            step={1}
            value={amount}
            onChange={e => setAmount(Number(e.target.value))}
            disabled={busy}
            placeholder={t('deductAmountPlaceholder')}
          />
          <Input
            type="text"
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder={t('deductReasonPlaceholder')}
            disabled={busy}
          />
          {result === 'success' && <p className="text-sm text-emerald-600">{t('deductSuccess', { count: amount.toLocaleString(locale) })}</p>}
          {result === 'error' && <p className="text-sm text-destructive">{errorMsg}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('filterAll') === '全部' ? '取消' : 'Cancel'}
          </Button>
          <Button
            variant="destructive"
            onClick={handleDeduct}
            disabled={busy || !Number.isInteger(amount) || amount < 1 || !reason.trim()}
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Minus className="w-4 h-4" />}
            {t('confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function DeductCreditsButton({ userId, userEmail }: { userId: string; userEmail: string }) {
  const t = useTranslations('AdminUsers')
  const [open, setOpen] = useState(false)

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-background px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-50 transition-colors"
        >
          <Minus className="w-3.5 h-3.5" />
          {t('deductCredits')}
        </DialogTrigger>
      </Dialog>
      <DeductCreditsDialog userId={userId} userEmail={userEmail} open={open} onOpenChange={setOpen} />
    </>
  )
}
