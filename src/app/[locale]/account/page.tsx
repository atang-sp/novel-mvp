import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { Link } from '@/i18n/routing'
import { ArrowLeft, Coins, CreditCard, Download, KeyRound, LogOut, ShieldCheck, Sparkles, Trash2, User } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { isAdminUser } from '@/lib/admin-auth'
import { resendVerification } from '../login/actions'
import { deleteAccount, signOutEverywhere } from './actions'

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
  searchParams: Promise<{ page?: string; error?: string; message?: string }>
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

      {!balance && (
        <Link
          href="/activate?next=%2Fstories%2Fnew"
          className="flex items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-5 transition-colors hover:bg-amber-100"
        >
          <KeyRound className="h-5 w-5 text-amber-700" />
          <span>
            <span className="block font-semibold text-amber-950">{t('activateTitle')}</span>
            <span className="mt-0.5 block text-sm text-amber-800">{t('activateDescription')}</span>
          </span>
        </Link>
      )}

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

      {(sp.error || sp.message) && (
        <div
          role={sp.error ? 'alert' : 'status'}
          className={`rounded-2xl border p-4 text-sm ${
            sp.error ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {sp.error || sp.message}
        </div>
      )}

      <div className="rounded-2xl border border-stone-200/80 bg-white p-6 shadow-xs space-y-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-stone-700" />
          <h2 className="text-lg font-medium text-stone-900">{t('securityTitle')}</h2>
        </div>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-xl border border-stone-200 p-4">
            <dt className="text-xs font-medium text-stone-500">{t('emailStatus')}</dt>
            <dd className="mt-1 font-medium text-stone-900">
              {user.email_confirmed_at ? t('verified') : t('unverified')}
            </dd>
            {!user.email_confirmed_at && (
              <form action={resendVerification} className="mt-2">
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="email" value={user.email ?? ''} />
                <input type="hidden" name="next" value="/account" />
                <button type="submit" className="text-xs font-medium text-amber-800 underline underline-offset-2">
                  {t('resendVerification')}
                </button>
              </form>
            )}
          </div>
          <div className="rounded-xl border border-stone-200 p-4">
            <dt className="text-xs font-medium text-stone-500">{t('inviteStatus')}</dt>
            <dd className="mt-1 font-medium text-stone-900">
              {balance ? t('activated') : t('notActivated')}
            </dd>
            {!balance && (
              <Link href="/activate?next=%2Fstories%2Fnew" className="mt-2 inline-block text-xs font-medium text-amber-800 underline underline-offset-2">
                {t('activateNow')}
              </Link>
            )}
          </div>
        </dl>
        <div className="flex flex-wrap items-center gap-3 border-t border-stone-100 pt-4">
          <Link href="/account/forum-credits" className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100">
            <Coins className="h-3.5 w-3.5" /> {t('forumCredits')}
          </Link>
          <Link href="/account/password" className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50">
            <KeyRound className="h-3.5 w-3.5" /> {t('changePassword')}
          </Link>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/api/account/export" download className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50">
            <Download className="h-3.5 w-3.5" /> {t('exportData')}
          </a>
          <Link href="/privacy" className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50">
            <ShieldCheck className="h-3.5 w-3.5" /> {t('privacyPolicy')}
          </Link>
          <form action={signOutEverywhere}>
            <input type="hidden" name="locale" value={locale} />
            <button type="submit" className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50">
              <LogOut className="h-3.5 w-3.5" /> {t('signOutEverywhere')}
            </button>
          </form>
        </div>
        <details className="rounded-xl border border-red-200 bg-red-50/60 p-4">
          <summary className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-red-800">
            <Trash2 className="h-3.5 w-3.5" /> {t('deleteAccount')}
          </summary>
          <p className="mt-2 text-xs leading-relaxed text-red-700">{t('deleteWarning')}</p>
          <form action={deleteAccount} className="mt-3 flex flex-wrap items-center gap-2">
            <input type="hidden" name="locale" value={locale} />
            <input
              name="confirm"
              required
              placeholder={t('deleteConfirmPlaceholder')}
              aria-label={t('deleteConfirmLabel')}
              className="h-9 rounded-lg border border-red-200 bg-white px-3 font-mono text-sm uppercase"
            />
            <button type="submit" className="h-9 rounded-lg bg-red-700 px-3 text-xs font-semibold text-white hover:bg-red-800">
              {t('deleteButton')}
            </button>
          </form>
        </details>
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
