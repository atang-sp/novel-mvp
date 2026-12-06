'use client'

import { useState } from 'react'
import { Users, Loader2, Check, X, ShieldBan, Trash2, AlertTriangle } from 'lucide-react'
import { batchGrantCredits, batchBanUsers, batchDeleteUsers } from '../actions'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogMedia,
} from '@/components/ui/alert-dialog'

const BAN_DURATIONS = [
  { value: '24h', labelKey: 'ban24h' },
  { value: '7d', labelKey: 'ban7d' },
  { value: '30d', labelKey: 'ban30d' },
  { value: '365d', labelKey: 'ban1y' },
  { value: '876000h', labelKey: 'banPermanent' },
] as const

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

  const [grantAmount, setGrantAmount] = useState(20)
  const [grantBusy, setGrantBusy] = useState(false)
  const [grantResult, setGrantResult] = useState<'success' | 'error' | null>(null)
  const [grantError, setGrantError] = useState('')

  const [banDuration, setBanDuration] = useState('24h')
  const [banReason, setBanReason] = useState('')
  const [banOpen, setBanOpen] = useState(false)
  const [banBusy, setBanBusy] = useState(false)
  const [banResult, setBanResult] = useState<'success' | 'error' | null>(null)
  const [banError, setBanError] = useState('')

  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteResult, setDeleteResult] = useState<'success' | 'error' | null>(null)
  const [deleteError, setDeleteError] = useState('')

  const anyBusy = grantBusy || banBusy || deleteBusy

  const handleBatchGrant = async () => {
    if (!Number.isInteger(grantAmount) || grantAmount < 1) return
    setGrantBusy(true)
    setGrantResult(null)
    setGrantError('')
    try {
      await batchGrantCredits(selectedUserIds, grantAmount, locale)
      setGrantResult('success')
      setTimeout(() => { setGrantResult(null); onClear(); router.refresh() }, 1200)
    } catch (e) {
      setGrantResult('error')
      setGrantError(e instanceof Error ? e.message : t('batchGrantFailed'))
    } finally {
      setGrantBusy(false)
    }
  }

  const handleBatchBan = async () => {
    setBanBusy(true)
    setBanResult(null)
    setBanError('')
    try {
      await batchBanUsers(selectedUserIds, banDuration, banReason, locale)
      setBanResult('success')
      setTimeout(() => { setBanResult(null); setBanOpen(false); setBanReason(''); onClear(); router.refresh() }, 1200)
    } catch (e) {
      setBanResult('error')
      setBanError(e instanceof Error ? e.message : t('batchBanFailed'))
    } finally {
      setBanBusy(false)
    }
  }

  const handleBatchDelete = async () => {
    if (deleteConfirm !== 'DELETE') return
    setDeleteBusy(true)
    setDeleteResult(null)
    setDeleteError('')
    try {
      await batchDeleteUsers(selectedUserIds, locale)
      setDeleteResult('success')
      setTimeout(() => { setDeleteResult(null); setDeleteOpen(false); setDeleteConfirm(''); onClear(); router.refresh() }, 1200)
    } catch (e) {
      setDeleteResult('error')
      setDeleteError(e instanceof Error ? e.message : t('batchDeleteFailed'))
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <>
      <div className="sticky top-0 z-10 flex items-center gap-3 px-4 py-3 bg-blue-50 dark:bg-blue-950/30 border-b border-blue-200 dark:border-blue-800 text-sm flex-wrap">
        <div className="flex items-center gap-2 text-blue-700 dark:text-blue-300 font-medium">
          <Users className="w-4 h-4" />
          {t('selectedCount', { count: selectedCount })}
        </div>

        <div className="flex items-center gap-2 ml-auto flex-wrap">
          {/* Batch Grant */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-blue-600 dark:text-blue-400">{t('batchGrant')}</span>
            <Input
              type="number"
              min={1}
              max={100000}
              step={1}
              value={grantAmount}
              onChange={e => setGrantAmount(Number(e.target.value))}
              className="w-20 h-7 text-xs"
              disabled={anyBusy}
            />
            <Button
              size="xs"
              onClick={handleBatchGrant}
              disabled={anyBusy || !Number.isInteger(grantAmount) || grantAmount < 1}
            >
              {grantBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
              {t('confirmBatchGrant')}
            </Button>
          </div>

          {/* Batch Ban */}
          <Button size="xs" variant="outline" onClick={() => setBanOpen(true)} disabled={anyBusy}>
            <ShieldBan className="w-3 h-3" />
            {t('batchBan')}
          </Button>

          {/* Batch Delete */}
          <Button size="xs" variant="destructive" onClick={() => setDeleteOpen(true)} disabled={anyBusy}>
            <Trash2 className="w-3 h-3" />
            {t('batchDelete')}
          </Button>

          {/* Clear */}
          <Button size="xs" variant="ghost" onClick={onClear} disabled={anyBusy}>
            <X className="w-3 h-3" />
            {t('clearSelection')}
          </Button>
        </div>

        {grantResult === 'success' && <span className="text-xs text-emerald-600 w-full">{t('batchGrantSuccess', { count: grantAmount.toLocaleString(locale), users: selectedCount })}</span>}
        {grantResult === 'error' && <span className="text-xs text-destructive w-full">{grantError}</span>}
      </div>

      {/* Batch Ban Dialog */}
      <AlertDialog open={banOpen} onOpenChange={(v) => { if (!banBusy) setBanOpen(v) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('batchBan')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('selectedCount', { count: selectedCount })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-3">
            <label className="text-xs font-medium text-muted-foreground">{t('batchBanDuration')}</label>
            <Select value={banDuration} onValueChange={(v) => { if (v) setBanDuration(v) }} disabled={banBusy}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BAN_DURATIONS.map(d => (
                  <SelectItem key={d.value} value={d.value}>{t(d.labelKey)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <label className="text-xs font-medium text-muted-foreground">{t('banReasonLabel')}</label>
            <Input
              value={banReason}
              onChange={e => setBanReason(e.target.value)}
              placeholder={t('banReasonPlaceholder')}
              disabled={banBusy}
              className="text-sm"
            />
            {banResult === 'success' && <p className="text-sm text-emerald-600">{t('batchBanSuccess', { count: selectedCount })}</p>}
            {banResult === 'error' && <p className="text-sm text-destructive">{banError}</p>}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={banBusy} />
            <Button variant="destructive" onClick={handleBatchBan} disabled={banBusy}>
              {banBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldBan className="w-4 h-4" />}
              {t('confirmBatchBan')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Batch Delete Dialog */}
      <AlertDialog open={deleteOpen} onOpenChange={(v) => { if (!deleteBusy) { setDeleteOpen(v); setDeleteConfirm(''); setDeleteResult(null) } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-destructive/10 text-destructive">
              <AlertTriangle />
            </AlertDialogMedia>
            <AlertDialogTitle>{t('batchDelete')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('batchDeleteWarning', { count: selectedCount })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground">{t('typeDeleteToConfirm')}</label>
            <Input
              type="text"
              value={deleteConfirm}
              onChange={e => setDeleteConfirm(e.target.value)}
              placeholder={t('deleteConfirmPlaceholder')}
              disabled={deleteBusy}
              autoComplete="off"
            />
            {deleteResult === 'success' && <p className="text-sm text-emerald-600">{t('batchDeleteSuccess', { count: selectedCount })}</p>}
            {deleteResult === 'error' && <p className="text-sm text-destructive">{deleteError}</p>}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteBusy} />
            <Button variant="destructive" onClick={handleBatchDelete} disabled={deleteBusy || deleteConfirm !== 'DELETE'}>
              {deleteBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              {t('confirmBatchDelete')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
