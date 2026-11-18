import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'
import { redirect } from 'next/navigation'
import { Link } from '@/i18n/routing'
import { ArrowLeft } from 'lucide-react'
import { getLocale, getTranslations } from 'next-intl/server'
import { UserDetailClient } from './UserDetailClient'

export const dynamic = 'force-dynamic'

export default async function AdminUserDetailPage({ params, searchParams }: {
  params: Promise<{ userId: string }>
  searchParams: Promise<{ txPage?: string; genPage?: string }>
}) {
  await getLocale()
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

  const serializedUser = {
    id: targetUser.id,
    email: targetUser.email ?? null,
    displayName: String(targetUser.user_metadata?.full_name || targetUser.user_metadata?.name || ''),
    created_at: targetUser.created_at ?? null,
    last_sign_in_at: targetUser.last_sign_in_at ?? null,
    email_confirmed_at: targetUser.email_confirmed_at ?? null,
    banned_until: targetUser.banned_until ?? null,
    provider: String(targetUser.app_metadata?.provider || targetUser.identities?.[0]?.provider || 'email'),
    invite_code: targetUser.user_metadata?.invite_code ? String(targetUser.user_metadata.invite_code) : '',
    ban_reason: targetUser.user_metadata?.ban_reason ? String(targetUser.user_metadata.ban_reason) : '',
  }

  return (
    <UserDetailClient
      user={serializedUser}
      balance={balanceResult.data}
      stories={storiesResult.data ?? []}
      transactions={txResult.data ?? []}
      txTotal={txCountResult.count ?? 0}
      txPage={txPage}
      genRequests={genResult.data ?? []}
      genTotal={genCountResult.count ?? 0}
      genPage={genPage}
      perPage={perPage}
    />
  )
}
