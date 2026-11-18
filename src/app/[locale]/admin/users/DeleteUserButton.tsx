'use client'

import { useState } from 'react'
import { Trash2, Loader2, AlertTriangle } from 'lucide-react'
import { deleteAdminUser } from '../actions'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogMedia, AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export function DeleteUserDialog({
  userId,
  userEmail,
  open,
  onOpenChange,
  redirectOnDelete,
}: {
  userId: string
  userEmail: string
  open: boolean
  onOpenChange: (open: boolean) => void
  redirectOnDelete?: boolean
}) {
  const locale = useLocale()
  const t = useTranslations('AdminUsers')
  const router = useRouter()
  const [confirmText, setConfirmText] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<'success' | 'error' | null>(null)
  const [errorMsg, setErrorMsg] = useState('')

  const canDelete = confirmText === 'DELETE'

  const handleDelete = async () => {
    if (!canDelete) return
    setBusy(true)
    setResult(null)
    setErrorMsg('')
    try {
      await deleteAdminUser(userId, locale)
      setResult('success')
      setTimeout(() => {
        onOpenChange(false)
        setResult(null)
        setConfirmText('')
        if (redirectOnDelete) {
          router.push(`/${locale}/admin/users`)
        } else {
          router.refresh()
        }
      }, 800)
    } catch (e) {
      setResult('error')
      setErrorMsg(e instanceof Error ? e.message : t('deleteFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(v) => { if (!busy) { onOpenChange(v); setConfirmText(''); setResult(null) } }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive">
            <AlertTriangle />
          </AlertDialogMedia>
          <AlertDialogTitle>{t('deleteUserTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            <span className="font-medium text-foreground">{userEmail}</span>
            <br />
            {t('deleteWarning')}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2">
          <label className="text-xs font-medium text-muted-foreground">{t('typeDeleteToConfirm')}</label>
          <Input
            type="text"
            value={confirmText}
            onChange={e => setConfirmText(e.target.value)}
            placeholder={t('deleteConfirmPlaceholder')}
            disabled={busy}
            autoComplete="off"
          />
          {result === 'success' && <p className="text-sm text-emerald-600">{t('deleteSuccess')}</p>}
          {result === 'error' && <p className="text-sm text-destructive">{errorMsg}</p>}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy} />
          <Button
            variant="destructive"
            onClick={handleDelete}
            disabled={busy || !canDelete}
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            {t('confirmDelete')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function DeleteUserButton({
  userId,
  userEmail,
  redirectOnDelete,
}: {
  userId: string
  userEmail: string
  redirectOnDelete?: boolean
}) {
  const t = useTranslations('AdminUsers')
  const [open, setOpen] = useState(false)

  return (
    <>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogTrigger
          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-background px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
          {t('deleteUser')}
        </AlertDialogTrigger>
      </AlertDialog>
      <DeleteUserDialog userId={userId} userEmail={userEmail} open={open} onOpenChange={setOpen} redirectOnDelete={redirectOnDelete} />
    </>
  )
}
