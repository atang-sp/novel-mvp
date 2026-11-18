'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { GrantCreditsButton } from './GrantCreditsButton'
import { DeductCreditsButton } from './DeductCreditsButton'
import { BanUserButton } from './BanUserButton'
import { BatchOperationsBar } from './BatchOperationsBar'
import Link from 'next/link'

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
        <table className="w-full min-w-[1200px] text-left border-collapse">
          <thead className="bg-stone-50 text-xs font-medium text-stone-500 border-b border-stone-200">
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
              <th className="px-5 py-3">{t('user')}</th>
              <th className="px-5 py-3">{t('userId')}</th>
              <th className="px-5 py-3">{t('registeredAt')}</th>
              <th className="px-5 py-3">{t('lastSignIn')}</th>
              <th className="px-5 py-3">{t('accountStatus')}</th>
              <th className="px-5 py-3">{t('inviteOrProvider')}</th>
              <th className="px-5 py-3 text-right">{t('credits')}</th>
              <th className="px-5 py-3">{t('actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100 text-sm">
            {users.map((u) => {
              const isBanned = !!u.banned_until && new Date(u.banned_until) > new Date()
              return (
                <tr key={u.id} className={`align-top hover:bg-stone-50 transition-colors ${selected.has(u.id) ? 'bg-blue-50/50' : ''}`}>
                  <td className="px-3 py-4">
                    <input
                      type="checkbox"
                      checked={selected.has(u.id)}
                      onChange={() => toggleOne(u.id)}
                      className="rounded border-stone-300 text-blue-600 focus:ring-blue-500"
                    />
                  </td>
                  <td className="px-5 py-4">
                    <Link href={`/${locale}/admin/users/${u.id}`} className="font-medium text-blue-700 hover:text-blue-900 hover:underline">
                      {u.email || t('emailNotSet')}
                    </Link>
                    {u.displayName && <div className="mt-1 text-xs text-stone-500">{u.displayName}</div>}
                  </td>
                  <td className="px-5 py-4">
                    <span className="font-mono text-xs text-stone-500" title={u.id}>{u.id}</span>
                  </td>
                  <td className="px-5 py-4 text-xs text-stone-600 whitespace-nowrap">{formatDate(u.created_at, locale)}</td>
                  <td className="px-5 py-4 text-xs text-stone-600 whitespace-nowrap">{formatDate(u.last_sign_in_at, locale)}</td>
                  <td className="px-5 py-4">
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                      u.email_confirmed_at ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                    }`}>
                      {u.email_confirmed_at ? t('emailVerified') : t('emailUnverified')}
                    </span>
                    {u.banned_until && (
                      <div className="mt-1 text-xs text-rose-600">{t('bannedUntil', { date: formatDate(u.banned_until, locale) })}</div>
                    )}
                  </td>
                  <td className="px-5 py-4 text-xs text-stone-600">
                    <div>{u.invite_code || t('noInviteCode')}</div>
                    <div className="mt-1 text-stone-400">{u.provider}</div>
                  </td>
                  <td className="px-5 py-4 text-right whitespace-nowrap">
                    <div className="font-semibold text-stone-900">{u.credits === null ? t('balanceUnavailable') : t('remaining', { count: u.credits.toLocaleString(locale) })}</div>
                    <div className="mt-1 text-xs text-stone-500">{u.total_consumed === null ? '—' : t('consumed', { count: u.total_consumed.toLocaleString(locale) })}</div>
                  </td>
                  <td className="px-5 py-4">
                    <div className="flex flex-col gap-1.5">
                      <GrantCreditsButton userId={u.id} userEmail={u.email || u.id} />
                      <DeductCreditsButton userId={u.id} userEmail={u.email || u.id} />
                      <BanUserButton userId={u.id} userEmail={u.email || u.id} isBanned={isBanned} />
                    </div>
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
