import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'
import { redirect } from 'next/navigation'
import { Link } from '@/i18n/routing'
import { ArrowLeft, BookOpen, CreditCard, Zap, User } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { GrantCreditsButton } from '../GrantCreditsButton'
import { DeductCreditsButton } from '../DeductCreditsButton'
import { BanUserButton } from '../BanUserButton'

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

export default async function AdminUserDetailPage({ params, searchParams }: {
  params: Promise<{ userId: string }>
  searchParams: Promise<{ txPage?: string; genPage?: string }>
}) {
  const locale = await getLocale()
  const t = await getTranslations('AdminUserDetail')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    redirect('/')
  }

  const { userId } = await params
  const sp = await searchParams
  const txPage = Math.max(1, parseInt(sp.txPage || '1', 10) || 1)
  const genPage = Math.max(1, parseInt(sp.genPage || '1', 10) || 1)
  const perPage = 20

  const adminSupabase = getSupabaseAdmin()

  const { data: targetUserData, error: userError } = await adminSupabase.auth.admin.getUserById(userId)

  if (userError || !targetUserData?.user) {
    return (
      <div className="min-h-screen bg-stone-50 py-12 px-4 sm:px-6">
        <div className="max-w-5xl mx-auto">
          <Link href="/admin/users" className="inline-flex items-center gap-2 text-sm text-stone-600 hover:text-stone-900 mb-6">
            <ArrowLeft className="w-4 h-4" /> {t('backToUsers')}
          </Link>
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {t('userNotFound')}
          </div>
        </div>
      </div>
    )
  }

  const targetUser = targetUserData.user

  const [balanceResult, storiesResult, txCountResult, txResult, genCountResult, genResult] = await Promise.all([
    adminSupabase.from('user_balances').select('credits, total_consumed').eq('user_id', userId).single(),
    adminSupabase.from('stories').select('id, title, is_public, created_at, updated_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(50),
    adminSupabase.from('credit_transactions').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    adminSupabase.from('credit_transactions').select('id, amount, source, reference_key, created_at').eq('user_id', userId).order('created_at', { ascending: false }).range((txPage - 1) * perPage, txPage * perPage - 1),
    adminSupabase.from('generation_requests').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    adminSupabase.from('generation_requests').select('id, story_id, kind, cost, status, error_code, reserved_at, settled_at').eq('user_id', userId).order('reserved_at', { ascending: false }).range((genPage - 1) * perPage, genPage * perPage - 1),
  ])

  const balance = balanceResult.data
  const stories = storiesResult.data ?? []
  const transactions = txResult.data ?? []
  const txTotal = txCountResult.count ?? 0
  const txTotalPages = Math.max(1, Math.ceil(txTotal / perPage))
  const genRequests = genResult.data ?? []
  const genTotal = genCountResult.count ?? 0
  const genTotalPages = Math.max(1, Math.ceil(genTotal / perPage))

  const displayName = targetUser.user_metadata?.full_name || targetUser.user_metadata?.name || ''
  const provider = targetUser.app_metadata?.provider || targetUser.identities?.[0]?.provider || 'email'
  const isBanned = !!targetUser.banned_until && new Date(targetUser.banned_until) > new Date()

  return (
    <div className="min-h-screen bg-stone-50 py-12 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <Link href="/admin/users" className="inline-flex items-center gap-2 text-sm text-stone-600 hover:text-stone-900">
          <ArrowLeft className="w-4 h-4" /> {t('backToUsers')}
        </Link>

        {/* User Info Card */}
        <div className="bg-white rounded-2xl border border-stone-200 shadow-sm p-6">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-4">
              <div className="p-3 bg-blue-50 text-blue-600 rounded-xl">
                <User className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-stone-900">{targetUser.email || t('noEmail')}</h1>
                {displayName && <p className="text-sm text-stone-500">{String(displayName)}</p>}
                <p className="text-xs text-stone-400 font-mono mt-1">{targetUser.id}</p>
              </div>
            </div>
            <div className="flex flex-col items-end gap-2">
              {isBanned && (
                <span className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium bg-rose-100 text-rose-700">
                  {t('bannedUntil', { date: formatDate(targetUser.banned_until, locale) })}
                </span>
              )}
              <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                targetUser.email_confirmed_at ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
              }`}>
                {targetUser.email_confirmed_at ? t('emailVerified') : t('emailUnverified')}
              </span>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
            <div>
              <p className="text-stone-500 text-xs">{t('registeredAt')}</p>
              <p className="font-medium text-stone-900">{formatDate(targetUser.created_at, locale)}</p>
            </div>
            <div>
              <p className="text-stone-500 text-xs">{t('lastSignIn')}</p>
              <p className="font-medium text-stone-900">{formatDate(targetUser.last_sign_in_at, locale)}</p>
            </div>
            <div>
              <p className="text-stone-500 text-xs">{t('provider')}</p>
              <p className="font-medium text-stone-900">{String(provider)}</p>
            </div>
            <div>
              <p className="text-stone-500 text-xs">{t('inviteCode')}</p>
              <p className="font-medium text-stone-900">{targetUser.user_metadata?.invite_code ? String(targetUser.user_metadata.invite_code) : '—'}</p>
            </div>
          </div>

          {/* Balance */}
          <div className="mt-6 flex items-center gap-6 p-4 bg-stone-50 rounded-xl">
            <div>
              <p className="text-xs text-stone-500">{t('creditsRemaining')}</p>
              <p className="text-2xl font-bold text-stone-900">{(balance?.credits ?? 0).toLocaleString(locale)}</p>
            </div>
            <div>
              <p className="text-xs text-stone-500">{t('totalConsumed')}</p>
              <p className="text-2xl font-bold text-stone-900">{(balance?.total_consumed ?? 0).toLocaleString(locale)}</p>
            </div>
          </div>

          {/* Actions */}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <GrantCreditsButton userId={userId} userEmail={targetUser.email || userId} />
            <DeductCreditsButton userId={userId} userEmail={targetUser.email || userId} />
            <BanUserButton userId={userId} userEmail={targetUser.email || userId} isBanned={isBanned} />
          </div>
        </div>

        {/* Stories */}
        <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
          <div className="px-6 py-5 border-b border-stone-200 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-indigo-600" />
            <h2 className="text-lg font-medium text-stone-900">{t('stories')} ({stories.length})</h2>
          </div>
          {stories.length === 0 ? (
            <div className="px-6 py-8 text-center text-sm text-stone-500">{t('noStories')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-stone-50 text-xs font-medium text-stone-500 border-b border-stone-200">
                  <tr>
                    <th className="px-5 py-3">{t('storyTitle')}</th>
                    <th className="px-5 py-3">{t('storyId')}</th>
                    <th className="px-5 py-3">{t('public')}</th>
                    <th className="px-5 py-3">{t('createdAt')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {stories.map(s => (
                    <tr key={s.id} className="hover:bg-stone-50">
                      <td className="px-5 py-3 font-medium text-stone-900 max-w-[200px] truncate">{s.title}</td>
                      <td className="px-5 py-3 font-mono text-xs text-stone-500">{s.id.slice(0, 8)}...</td>
                      <td className="px-5 py-3">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${s.is_public ? 'bg-emerald-100 text-emerald-700' : 'bg-stone-100 text-stone-500'}`}>
                          {s.is_public ? t('yes') : t('no')}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-xs text-stone-600">{formatDate(s.created_at, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Credit Transactions */}
        <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
          <div className="px-6 py-5 border-b border-stone-200 flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-amber-600" />
            <h2 className="text-lg font-medium text-stone-900">{t('creditTransactions')} ({txTotal})</h2>
          </div>
          {transactions.length === 0 ? (
            <div className="px-6 py-8 text-center text-sm text-stone-500">{t('noTransactions')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-stone-50 text-xs font-medium text-stone-500 border-b border-stone-200">
                  <tr>
                    <th className="px-5 py-3">{t('txTime')}</th>
                    <th className="px-5 py-3">{t('txAmount')}</th>
                    <th className="px-5 py-3">{t('txSource')}</th>
                    <th className="px-5 py-3">{t('txReference')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {transactions.map(tx => (
                    <tr key={tx.id} className="hover:bg-stone-50">
                      <td className="px-5 py-3 text-xs text-stone-600 whitespace-nowrap">{formatDate(tx.created_at, locale)}</td>
                      <td className="px-5 py-3">
                        <span className={`font-semibold ${tx.amount > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {tx.amount > 0 ? '+' : ''}{tx.amount}
                        </span>
                      </td>
                      <td className="px-5 py-3">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${SOURCE_COLORS[tx.source] || 'bg-stone-100 text-stone-600'}`}>
                          {tx.source}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-xs text-stone-500 font-mono max-w-[200px] truncate">{tx.reference_key || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {txTotalPages > 1 && (
            <div className="px-6 py-3 border-t border-stone-100 flex items-center justify-center gap-2">
              {txPage > 1 && (
                <Link href={`/admin/users/${userId}?txPage=${txPage - 1}&genPage=${genPage}`} className="px-3 py-1.5 border border-stone-200 rounded-lg text-xs font-medium text-stone-700 bg-white hover:bg-stone-50">{t('prev')}</Link>
              )}
              <span className="text-xs text-stone-500">{t('pageInfo', { current: txPage, total: txTotalPages })}</span>
              {txPage < txTotalPages && (
                <Link href={`/admin/users/${userId}?txPage=${txPage + 1}&genPage=${genPage}`} className="px-3 py-1.5 border border-stone-200 rounded-lg text-xs font-medium text-stone-700 bg-white hover:bg-stone-50">{t('next')}</Link>
              )}
            </div>
          )}
        </div>

        {/* Generation History */}
        <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
          <div className="px-6 py-5 border-b border-stone-200 flex items-center gap-2">
            <Zap className="w-5 h-5 text-violet-600" />
            <h2 className="text-lg font-medium text-stone-900">{t('generationHistory')} ({genTotal})</h2>
          </div>
          {genRequests.length === 0 ? (
            <div className="px-6 py-8 text-center text-sm text-stone-500">{t('noGenerations')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-stone-50 text-xs font-medium text-stone-500 border-b border-stone-200">
                  <tr>
                    <th className="px-5 py-3">{t('genTime')}</th>
                    <th className="px-5 py-3">{t('genKind')}</th>
                    <th className="px-5 py-3">{t('genCost')}</th>
                    <th className="px-5 py-3">{t('genStatus')}</th>
                    <th className="px-5 py-3">{t('genStoryId')}</th>
                    <th className="px-5 py-3">{t('genSettled')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {genRequests.map(g => (
                    <tr key={g.id} className="hover:bg-stone-50">
                      <td className="px-5 py-3 text-xs text-stone-600 whitespace-nowrap">{formatDate(g.reserved_at, locale)}</td>
                      <td className="px-5 py-3 text-xs font-medium text-stone-900">{g.kind}</td>
                      <td className="px-5 py-3 text-xs text-stone-700">{g.cost}</td>
                      <td className="px-5 py-3">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                          g.status === 'succeeded' ? 'bg-emerald-100 text-emerald-700'
                          : g.status === 'failed' ? 'bg-rose-100 text-rose-700'
                          : g.status === 'refunded' ? 'bg-amber-100 text-amber-700'
                          : 'bg-stone-100 text-stone-600'
                        }`}>
                          {g.status}
                        </span>
                        {g.error_code && <span className="ml-1 text-xs text-rose-500">({g.error_code})</span>}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs text-stone-500">{g.story_id.slice(0, 8)}...</td>
                      <td className="px-5 py-3 text-xs text-stone-600">{formatDate(g.settled_at, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {genTotalPages > 1 && (
            <div className="px-6 py-3 border-t border-stone-100 flex items-center justify-center gap-2">
              {genPage > 1 && (
                <Link href={`/admin/users/${userId}?txPage=${txPage}&genPage=${genPage - 1}`} className="px-3 py-1.5 border border-stone-200 rounded-lg text-xs font-medium text-stone-700 bg-white hover:bg-stone-50">{t('prev')}</Link>
              )}
              <span className="text-xs text-stone-500">{t('pageInfo', { current: genPage, total: genTotalPages })}</span>
              {genPage < genTotalPages && (
                <Link href={`/admin/users/${userId}?txPage=${txPage}&genPage=${genPage + 1}`} className="px-3 py-1.5 border border-stone-200 rounded-lg text-xs font-medium text-stone-700 bg-white hover:bg-stone-50">{t('next')}</Link>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
