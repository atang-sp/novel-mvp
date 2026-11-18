import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { Link } from '@/i18n/routing'
import { ArrowLeft, CreditCard, Sparkles, User } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { isAdminUser } from '@/lib/admin-auth'

export const dynamic = 'force-dynamic'

function formatDate(value: string | null | undefined, locale: string) {
  if (!value) return '—'
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Shanghai',
  }).format(new Date(value))
}

const SOURCE_COLORS: Record<string, string> = {
  invite: 'bg-blue-100 text-blue-700',
  generation_reserve: 'bg-rose-100 text-rose-700',
  generation_refund: 'bg-emerald-100 text-emerald-700',
  admin_grant: 'bg-purple-100 text-purple-700',
  sso_grant: 'bg-indigo-100 text-indigo-700',
  admin_deduct: 'bg-amber-100 text-amber-700',
}

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>
}) {
  const locale = await getLocale()
  const t = await getTranslations('Account')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const sp = await searchParams
  const page = Math.max(1, parseInt(sp.page || '1', 10) || 1)
  const perPage = 20

  const [balanceResult, txCountResult, txResult, identityResult] = await Promise.all([
    supabase
      .from('user_balances')
      .select('credits, total_consumed')
      .eq('user_id', user.id)
      .single(),
    supabase
      .from('credit_transactions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id),
    supabase
      .from('credit_transactions')
      .select('id, amount, source, reference_key, created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .range((page - 1) * perPage, page * perPage - 1),
    supabase
      .from('external_identities')
      .select('provider, username')
      .eq('user_id', user.id),
  ])

  const balance = balanceResult.data
  const transactions = txResult.data ?? []
  const txTotal = txCountResult.count ?? 0
  const txTotalPages = Math.max(1, Math.ceil(txTotal / perPage))
  const externalIdentities = identityResult.data ?? []

  const provider = user.app_metadata?.provider || user.identities?.[0]?.provider || 'email'
  const forumIdentity = externalIdentities.find(i => i.provider === 'discourse')

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
      <Link
        href="/stories"
        className="inline-flex items-center gap-2 text-sm text-stone-500 hover:text-stone-900 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        {t('backToStories')}
      </Link>

      {/* User Info */}
      <div className="rounded-2xl border border-stone-200/80 bg-white p-6 shadow-xs space-y-5">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-stone-100 text-stone-700">
            <User className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-stone-900 truncate">
              {user.email || t('noEmail')}
            </h1>
            <p className="text-xs text-stone-400 mt-0.5">
              {t('provider')}: {String(provider)}
              {forumIdentity && (
                <span className="ml-2 inline-flex items-center rounded-full bg-indigo-50 px-2 py-0.5 text-indigo-700 text-[11px] font-medium">
                  {t('forumLinked', { username: String(forumIdentity.username) })}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-2">
          <div className="rounded-xl border border-amber-200/80 bg-gradient-to-br from-amber-50/90 to-amber-100/40 p-4 space-y-1">
            <div className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              <p className="text-xs font-semibold text-amber-900">{t('creditsRemaining')}</p>
            </div>
            <p className="text-2xl font-extrabold text-amber-950 tracking-tight">
              {(balance?.credits ?? 0).toLocaleString(locale)}
            </p>
          </div>
          <div className="rounded-xl border border-stone-200/80 bg-white p-4 space-y-1">
            <p className="text-xs font-medium text-stone-500">{t('totalConsumed')}</p>
            <p className="text-2xl font-extrabold text-stone-900 tracking-tight">
              {(balance?.total_consumed ?? 0).toLocaleString(locale)}
            </p>
          </div>
          <div className="rounded-xl border border-stone-200/80 bg-white p-4 space-y-1">
            <p className="text-xs font-medium text-stone-500">{t('registeredAt')}</p>
            <p className="text-sm font-medium text-stone-900">
              {formatDate(user.created_at, locale)}
            </p>
          </div>
        </div>
      </div>

      {isAdminUser(user) && (
        <Link href="/admin/users" className="block rounded-2xl border border-blue-200 bg-blue-50 p-5 hover:bg-blue-100 transition-colors">
          <span className="font-semibold text-blue-900">{t('manageUsers')}</span>
          <span className="mt-1 block text-sm text-blue-700">{t('manageUsersDescription')}</span>
        </Link>
      )}

      {/* Credit Transactions */}
      <div className="rounded-2xl border border-stone-200/80 bg-white shadow-xs overflow-hidden">
        <div className="px-6 py-5 border-b border-stone-200 flex items-center gap-2">
          <CreditCard className="w-5 h-5 text-amber-600" />
          <h2 className="text-lg font-medium text-stone-900">
            {t('creditTransactions')} ({txTotal})
          </h2>
        </div>

        {transactions.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-stone-500">
            {t('noTransactions')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-stone-50 text-xs font-medium text-stone-500 border-b border-stone-200">
                <tr>
                  <th className="px-5 py-3">{t('txTime')}</th>
                  <th className="px-5 py-3">{t('txAmount')}</th>
                  <th className="px-5 py-3">{t('txSource')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {transactions.map(tx => (
                  <tr key={tx.id} className="hover:bg-stone-50">
                    <td className="px-5 py-3 text-xs text-stone-600 whitespace-nowrap">
                      {formatDate(tx.created_at, locale)}
                    </td>
                    <td className="px-5 py-3">
                      <span className={`font-semibold ${tx.amount > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {tx.amount > 0 ? '+' : ''}{tx.amount}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${SOURCE_COLORS[tx.source] || 'bg-stone-100 text-stone-600'}`}>
                        {t(`source_${tx.source}` as Parameters<typeof t>[0])}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {txTotalPages > 1 && (
          <div className="px-6 py-3 border-t border-stone-100 flex items-center justify-center gap-2">
            {page > 1 && (
              <Link
                href={`/account?page=${page - 1}`}
                className="px-3 py-1.5 border border-stone-200 rounded-lg text-xs font-medium text-stone-700 bg-white hover:bg-stone-50"
              >
                {t('prev')}
              </Link>
            )}
            <span className="text-xs text-stone-500">
              {t('pageInfo', { current: page, total: txTotalPages })}
            </span>
            {page < txTotalPages && (
              <Link
                href={`/account?page=${page + 1}`}
                className="px-3 py-1.5 border border-stone-200 rounded-lg text-xs font-medium text-stone-700 bg-white hover:bg-stone-50"
              >
                {t('next')}
              </Link>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
