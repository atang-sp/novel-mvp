'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { UserActionsMenu } from './UserActionsMenu'
import { BatchOperationsBar } from './BatchOperationsBar'
import Link from 'next/link'
import { Badge } from '@/components/ui/badge'

export type SerializedUser = {
  id: string
  email: string | null
  displayName: string
  created_at: string | null
  last_sign_in_at: string | null
  email_confirmed_at: string | null
  banned_until: string | null
  invite_code: string
  provider: string
  credits: number | null
  total_consumed: number | null
}

function formatDate(value: string | null | undefined, locale: string) {
  if (!value) return '—'
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Shanghai',
  }).format(new Date(value))
}

function StatusBadge({ user, t }: { user: SerializedUser; t: (key: string) => string }) {
  const isBanned = !!user.banned_until && new Date(user.banned_until) > new Date()
  if (isBanned) return <Badge variant="destructive">{t('banned')}</Badge>
  if (user.email_confirmed_at) return <Badge variant="secondary">{t('active')}</Badge>
  return <Badge variant="outline">{t('emailUnverified')}</Badge>
}

export function UserTable({ users }: { users: SerializedUser[] }) {
  const locale = useLocale()
  const t = useTranslations('AdminUsers')
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const allSelected = users.length > 0 && selected.size === users.length
  const someSelected = selected.size > 0 && selected.size < users.length

  const toggleAll = () => {
    if (allSelected) {
      setSelected(new Set())
    } else {
      setSelected(new Set(users.map(u => u.id)))
    }
  }

  const toggleOne = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <>
      {selected.size > 0 && (
        <BatchOperationsBar
          selectedCount={selected.size}
          selectedUserIds={Array.from(selected)}
          onClear={() => setSelected(new Set())}
        />
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead className="bg-muted/50 text-xs font-medium text-muted-foreground border-b">
            <tr>
              <th className="px-3 py-3 w-10">
                <input
                  type="checkbox"
                  checked={allSelected}
                  ref={el => { if (el) el.indeterminate = someSelected }}
                  onChange={toggleAll}
                  className="rounded border-stone-300 text-blue-600 focus:ring-blue-500"
                />
              </th>
              <th className="px-4 py-3">{t('user')}</th>
              <th className="px-4 py-3">{t('accountStatus')}</th>
              <th className="px-4 py-3">{t('registeredAt')}</th>
              <th className="px-4 py-3 text-right">{t('credits')}</th>
              <th className="px-4 py-3 w-12"><span className="sr-only">{t('actions')}</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border text-sm">
            {users.map((u) => {
              const isBanned = !!u.banned_until && new Date(u.banned_until) > new Date()
              return (
                <tr key={u.id} className={`align-top hover:bg-muted/30 transition-colors ${selected.has(u.id) ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''}`}>
                  <td className="px-3 py-3">
                    <input
                      type="checkbox"
                      checked={selected.has(u.id)}
                      onChange={() => toggleOne(u.id)}
                      className="rounded border-stone-300 text-blue-600 focus:ring-blue-500"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <Link href={`/${locale}/admin/users/${u.id}`} className="font-medium text-foreground hover:text-primary hover:underline underline-offset-2">
                      {u.email || t('emailNotSet')}
                    </Link>
                    {u.displayName && <div className="mt-0.5 text-xs text-muted-foreground">{u.displayName}</div>}
                    <div className="mt-0.5 text-[10px] font-mono text-muted-foreground/60" title={u.id}>
                      {u.id.slice(0, 8)}…
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge user={u} t={t} />
                    {isBanned && u.banned_until && (
                      <div className="mt-1 text-[10px] text-destructive">{t('bannedUntil', { date: formatDate(u.banned_until, locale) })}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">{formatDate(u.created_at, locale)}</td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="font-semibold text-foreground tabular-nums">
                      {u.credits === null ? t('balanceUnavailable') : u.credits.toLocaleString(locale)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-muted-foreground">
                      {u.total_consumed === null ? '' : t('consumed', { count: u.total_consumed.toLocaleString(locale) })}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <UserActionsMenu userId={u.id} userEmail={u.email || u.id} isBanned={isBanned} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
