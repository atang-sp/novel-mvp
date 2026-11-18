import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'
import { redirect } from 'next/navigation'
import { Link } from '@/i18n/routing'
import { ArrowLeft, Users } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { UserSearch } from './UserSearch'
import { UserTable, type SerializedUser } from './UserTable'
import { ExportCsvButton } from '../ExportCsvButton'
import { Suspense } from 'react'
import type { User } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

type Balance = {
  user_id: string
  credits: number
  total_consumed: number
}

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; status?: string }> }) {
  const locale = await getLocale()
  const t = await getTranslations('AdminUsers')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    redirect('/')
  }

  const params = await searchParams
  const searchQuery = (params.q || '').trim().toLowerCase()
  const statusFilter = params.status || ''
  const currentPage = Math.max(1, parseInt(params.page || '1', 10) || 1)
  const perPage = 50

  const adminSupabase = getSupabaseAdmin()

  const needsFullScan = !!searchQuery || !!statusFilter
  const firstResult = await adminSupabase.auth.admin.listUsers({ page: needsFullScan ? 1 : currentPage, perPage })
  let usersError = firstResult.error
  let allUsers: User[] = firstResult.data?.users ?? []
  const totalUsers = firstResult.data && 'total' in firstResult.data ? (firstResult.data.total || allUsers.length) : allUsers.length
  if (needsFullScan && !usersError) {
    for (let page = 2; page <= Math.ceil(totalUsers / perPage); page++) {
      const result = await adminSupabase.auth.admin.listUsers({ page, perPage })
      if (result.error) { usersError = result.error; break }
      allUsers = allUsers.concat(result.data.users)
    }
  }
  if (usersError) console.error('Failed to get users', usersError)

  let filteredUsers = allUsers

  if (searchQuery) {
    filteredUsers = filteredUsers.filter(u =>
      (u.email || '').toLowerCase().includes(searchQuery)
      || u.id.toLowerCase().includes(searchQuery)
      || (u.user_metadata?.full_name || '').toString().toLowerCase().includes(searchQuery)
      || (u.user_metadata?.name || '').toString().toLowerCase().includes(searchQuery)
    )
  }

  if (statusFilter === 'verified') {
    filteredUsers = filteredUsers.filter(u => !!u.email_confirmed_at)
  } else if (statusFilter === 'banned') {
    filteredUsers = filteredUsers.filter(u => !!u.banned_until && new Date(u.banned_until) > new Date())
  } else if (statusFilter === 'unverified') {
    filteredUsers = filteredUsers.filter(u => !u.email_confirmed_at)
  }

  const totalPages = Math.max(1, Math.ceil((needsFullScan ? filteredUsers.length : totalUsers) / perPage))
  const pageUsers = needsFullScan ? filteredUsers.slice((currentPage - 1) * perPage, currentPage * perPage) : filteredUsers
  const balancesResult = pageUsers.length
    ? await adminSupabase.from('user_balances').select('user_id, credits, total_consumed').in('user_id', pageUsers.map(u => u.id))
    : { data: [], error: null }
  if (balancesResult.error) console.error('Failed to get user balances', balancesResult.error)
  const balances = (balancesResult.data ?? []) as Balance[]
  const balanceByUser = new Map(balances.map((balance) => [balance.user_id, balance]))

  const serializedUsers: SerializedUser[] = pageUsers.map(u => {
    const balance = balanceByUser.get(u.id)
    return {
      id: u.id,
      email: u.email ?? null,
      displayName: String(u.user_metadata?.full_name || u.user_metadata?.name || ''),
      created_at: u.created_at ?? null,
      last_sign_in_at: u.last_sign_in_at ?? null,
      email_confirmed_at: u.email_confirmed_at ?? null,
      banned_until: u.banned_until ?? null,
      invite_code: u.user_metadata?.invite_code ? String(u.user_metadata.invite_code) : '',
      provider: String(u.app_metadata?.provider || u.identities?.[0]?.provider || 'email'),
      credits: balance?.credits ?? null,
      total_consumed: balance?.total_consumed ?? null,
    }
  })

  const qParam = searchQuery ? `&q=${encodeURIComponent(searchQuery)}` : ''
  const statusParam = statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : ''

  return (
    <div className="min-h-screen bg-stone-50 dark:bg-stone-950 py-8 px-4 sm:px-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex items-center gap-4">
          <Link
            href="/admin"
            className="p-2 rounded-lg border bg-background text-muted-foreground hover:bg-muted transition-colors"
            title={t('back')}
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div className="flex-1">
            <h1 className="text-2xl font-bold text-foreground tracking-tight">{t('title')}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t('total', { count: totalUsers.toLocaleString(locale) })}</p>
          </div>
          <ExportCsvButton href="/api/admin/export/users" />
        </div>

        <Suspense>
          <UserSearch />
        </Suspense>

        <div className="bg-white dark:bg-stone-900 rounded-2xl border shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-600" />
            <h2 className="text-base font-medium text-foreground">{t('details')}</h2>
            {(searchQuery || statusFilter) && (
              <span className="ml-auto text-xs text-muted-foreground">
                {filteredUsers.length} / {totalUsers}
              </span>
            )}
          </div>

          {usersError ? (
            <div className="m-6 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {t('loadError', { code: usersError.code || 'unknown' })}
            </div>
          ) : serializedUsers.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-muted-foreground">{searchQuery || statusFilter ? t('noResults') : t('empty')}</div>
          ) : (
            <UserTable key={`${searchQuery}:${statusFilter}:${currentPage}`} users={serializedUsers} />
          )}
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2">
            {currentPage > 1 && (
              <Link
                href={`/admin/users?page=${currentPage - 1}${qParam}${statusParam}`}
                className="px-4 py-2 border rounded-lg text-sm font-medium bg-background hover:bg-muted transition-colors"
              >
                {t('prevPage')}
              </Link>
            )}
            <span className="text-sm text-muted-foreground">
              {t('pageInfo', { current: currentPage.toLocaleString(locale), total: totalPages.toLocaleString(locale) })}
            </span>
            {currentPage < totalPages && (
              <Link
                href={`/admin/users?page=${currentPage + 1}${qParam}${statusParam}`}
                className="px-4 py-2 border rounded-lg text-sm font-medium bg-background hover:bg-muted transition-colors"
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
