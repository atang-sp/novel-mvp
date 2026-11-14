import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'
import { redirect } from 'next/navigation'
import { Link } from '@/i18n/routing'
import { ArrowLeft, Users } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { GrantCreditsButton } from './GrantCreditsButton'
import { UserSearch } from './UserSearch'
import { Suspense } from 'react'

export const dynamic = 'force-dynamic'

type Balance = {
  user_id: string
  credits: number
  total_consumed: number
}

function formatDate(value: string | null | undefined, locale: string) {
  if (!value) return '—'
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Shanghai',
  }).format(new Date(value))
}

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const locale = await getLocale()
  const t = await getTranslations('AdminUsers')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    redirect('/')
  }

  const params = await searchParams
  const searchQuery = (params.q || '').trim().toLowerCase()
  const currentPage = Math.max(1, parseInt(params.page || '1', 10) || 1)
  const perPage = 50

  const adminSupabase = getSupabaseAdmin()

  const [usersResult, balancesResult] = await Promise.all([
    adminSupabase.auth.admin.listUsers({ page: currentPage, perPage }),
    adminSupabase
      .from('user_balances')
      .select('user_id, credits, total_consumed'),
  ])

  if (usersResult.error) {
    console.error('Failed to get users', usersResult.error)
  }
  if (balancesResult.error) {
    console.error('Failed to get user balances', balancesResult.error)
  }

  const allUsers = usersResult.data?.users ?? []
  const totalUsers = usersResult.error
    ? allUsers.length
    : usersResult.data.total || allUsers.length
  const totalPages = Math.max(1, Math.ceil(totalUsers / perPage))
  const balances = (balancesResult.data ?? []) as Balance[]
  const balanceByUser = new Map(balances.map((balance) => [balance.user_id, balance]))

  const users = searchQuery
    ? allUsers.filter(u =>
        (u.email || '').toLowerCase().includes(searchQuery)
        || u.id.toLowerCase().includes(searchQuery)
        || (u.user_metadata?.full_name || '').toString().toLowerCase().includes(searchQuery)
        || (u.user_metadata?.name || '').toString().toLowerCase().includes(searchQuery)
      )
    : allUsers

  return (
    <div className="min-h-screen bg-stone-50 py-12 px-4 sm:px-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex items-center gap-4">
          <Link
            href="/admin"
            className="p-2 rounded-lg border border-stone-200 bg-white text-stone-600 hover:bg-stone-50 transition-colors"
            title={t('back')}
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-stone-900 tracking-tight">{t('title')}</h1>
            <p className="mt-1 text-sm text-stone-500">{t('total', { count: totalUsers.toLocaleString(locale) })}</p>
          </div>
        </div>

        <Suspense>
          <UserSearch />
        </Suspense>

        <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
          <div className="px-6 py-5 border-b border-stone-200 flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-600" />
            <h2 className="text-lg font-medium text-stone-900">{t('details')}</h2>
          </div>

          {usersResult.error ? (
            <div className="m-6 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {t('loadError', { code: usersResult.error.code || 'unknown' })}
            </div>
          ) : users.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-stone-500">{searchQuery ? t('noResults') : t('empty')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1200px] text-left border-collapse">
                <thead className="bg-stone-50 text-xs font-medium text-stone-500 border-b border-stone-200">
                  <tr>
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
                  {users.map((registeredUser) => {
                    const balance = balanceByUser.get(registeredUser.id)
                    const displayName = registeredUser.user_metadata?.full_name
                      || registeredUser.user_metadata?.name
                    const inviteCode = registeredUser.user_metadata?.invite_code
                    const provider = registeredUser.app_metadata?.provider
                      || registeredUser.identities?.[0]?.provider
                      || 'email'

                    return (
                      <tr key={registeredUser.id} className="align-top hover:bg-stone-50 transition-colors">
                        <td className="px-5 py-4">
                          <div className="font-medium text-stone-900">{registeredUser.email || t('emailNotSet')}</div>
                          {displayName && <div className="mt-1 text-xs text-stone-500">{String(displayName)}</div>}
                        </td>
                        <td className="px-5 py-4">
                          <span className="font-mono text-xs text-stone-500" title={registeredUser.id}>
                            {registeredUser.id}
                          </span>
                        </td>
                        <td className="px-5 py-4 text-xs text-stone-600 whitespace-nowrap">
                          {formatDate(registeredUser.created_at, locale)}
                        </td>
                        <td className="px-5 py-4 text-xs text-stone-600 whitespace-nowrap">
                          {formatDate(registeredUser.last_sign_in_at, locale)}
                        </td>
                        <td className="px-5 py-4">
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                            registeredUser.email_confirmed_at
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-amber-100 text-amber-700'
                          }`}>
                            {registeredUser.email_confirmed_at ? t('emailVerified') : t('emailUnverified')}
                          </span>
                          {registeredUser.banned_until && (
                            <div className="mt-1 text-xs text-rose-600">{t('bannedUntil', { date: formatDate(registeredUser.banned_until, locale) })}</div>
                          )}
                        </td>
                        <td className="px-5 py-4 text-xs text-stone-600">
                          <div>{inviteCode ? String(inviteCode) : t('noInviteCode')}</div>
                          <div className="mt-1 text-stone-400">{String(provider)}</div>
                        </td>
                        <td className="px-5 py-4 text-right whitespace-nowrap">
                          <div className="font-semibold text-stone-900">{t('remaining', { count: (balance?.credits ?? 0).toLocaleString(locale) })}</div>
                          <div className="mt-1 text-xs text-stone-500">{t('consumed', { count: (balance?.total_consumed ?? 0).toLocaleString(locale) })}</div>
                        </td>
                        <td className="px-5 py-4">
                          <GrantCreditsButton userId={registeredUser.id} userEmail={registeredUser.email || registeredUser.id} />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {!searchQuery && totalPages > 1 && (
          <div className="flex items-center justify-center gap-2">
            {currentPage > 1 && (
              <Link
                href={`/admin/users?page=${currentPage - 1}`}
                className="px-4 py-2 border border-stone-200 rounded-lg text-sm font-medium text-stone-700 bg-white hover:bg-stone-50 transition-colors"
              >
                {t('prevPage')}
              </Link>
            )}
            <span className="text-sm text-stone-500">
              {t('pageInfo', { current: currentPage.toLocaleString(locale), total: totalPages.toLocaleString(locale) })}
            </span>
            {currentPage < totalPages && (
              <Link
                href={`/admin/users?page=${currentPage + 1}`}
                className="px-4 py-2 border border-stone-200 rounded-lg text-sm font-medium text-stone-700 bg-white hover:bg-stone-50 transition-colors"
              >
                {t('nextPage')}
              </Link>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
