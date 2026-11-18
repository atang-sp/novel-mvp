'use client'

import { useState } from 'react'
import { MoreHorizontal, Eye, Plus, Minus, ShieldBan, ShieldCheck, Trash2 } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { GrantCreditsDialog } from './GrantCreditsButton'
import { DeductCreditsDialog } from './DeductCreditsButton'
import { BanUserDialog } from './BanUserButton'
import { DeleteUserDialog } from './DeleteUserButton'

export function UserActionsMenu({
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
  const [grantOpen, setGrantOpen] = useState(false)
  const [deductOpen, setDeductOpen] = useState(false)
  const [banOpen, setBanOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" />}>
          <MoreHorizontal className="w-4 h-4" />
          <span className="sr-only">{t('actions')}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={4}>
          <DropdownMenuItem onClick={() => router.push(`/${locale}/admin/users/${userId}`)}>
            <Eye className="w-4 h-4 text-muted-foreground" />
            {t('viewDetails')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setGrantOpen(true)}>
            <Plus className="w-4 h-4 text-muted-foreground" />
            {t('grantCredits')}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setDeductOpen(true)}>
            <Minus className="w-4 h-4 text-muted-foreground" />
            {t('deductCredits')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setBanOpen(true)}>
            {isBanned
              ? <ShieldCheck className="w-4 h-4 text-muted-foreground" />
              : <ShieldBan className="w-4 h-4 text-muted-foreground" />}
            {isBanned ? t('unban') : t('ban')}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => setDeleteOpen(true)}>
            <Trash2 className="w-4 h-4" />
            {t('deleteUser')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <GrantCreditsDialog userId={userId} userEmail={userEmail} open={grantOpen} onOpenChange={setGrantOpen} />
      <DeductCreditsDialog userId={userId} userEmail={userEmail} open={deductOpen} onOpenChange={setDeductOpen} />
      <BanUserDialog userId={userId} userEmail={userEmail} isBanned={isBanned} open={banOpen} onOpenChange={setBanOpen} />
      <DeleteUserDialog userId={userId} userEmail={userEmail} open={deleteOpen} onOpenChange={setDeleteOpen} />
    </>
  )
}
