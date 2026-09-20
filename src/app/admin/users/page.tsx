import { createClient } from '@/utils/supabase/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { isAdminUser } from '@/lib/admin-auth'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, Users } from 'lucide-react'

export const dynamic = 'force-dynamic'

type Balance = {
  user_id: string
  credits: number
  total_consumed: number
}

function formatDate(value?: string | null) {
  if (!value) return '—'
  return new Intl.DateTimeFormat('zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Shanghai',
  }).format(new Date(value))
}

export default async function AdminUsersPage() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    redirect('/')
  }

  const adminSupabase = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  )

  const [usersResult, balancesResult] = await Promise.all([
    adminSupabase.auth.admin.listUsers({ page: 1, perPage: 1000 }),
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

  const users = usersResult.data?.users ?? []
  const totalUsers = usersResult.error
    ? users.length
    : usersResult.data.total || users.length
  const balances = (balancesResult.data ?? []) as Balance[]
  const balanceByUser = new Map(balances.map((balance) => [balance.user_id, balance]))

  return (
    <div className="min-h-screen bg-stone-50 py-12 px-4 sm:px-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex items-center gap-4">
          <Link
            href="/admin"
            className="p-2 rounded-lg border border-stone-200 bg-white text-stone-600 hover:bg-stone-50 transition-colors"
            title="返回后台"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-stone-900 tracking-tight">注册用户</h1>
            <p className="mt-1 text-sm text-stone-500">共 {totalUsers} 位用户</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-stone-200 shadow-sm overflow-hidden">
          <div className="px-6 py-5 border-b border-stone-200 flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-600" />
            <h2 className="text-lg font-medium text-stone-900">用户详细信息</h2>
          </div>

          {usersResult.error ? (
            <div className="m-6 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              用户信息读取失败：{usersResult.error.message}
            </div>
          ) : users.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-stone-500">暂无注册用户。</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1050px] text-left border-collapse">
                <thead className="bg-stone-50 text-xs font-medium text-stone-500 border-b border-stone-200">
                  <tr>
                    <th className="px-5 py-3">用户</th>
                    <th className="px-5 py-3">用户 ID</th>
                    <th className="px-5 py-3">注册时间</th>
                    <th className="px-5 py-3">最后登录</th>
                    <th className="px-5 py-3">账号状态</th>
                    <th className="px-5 py-3">邀请码 / 登录方式</th>
                    <th className="px-5 py-3 text-right">额度</th>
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
                          <div className="font-medium text-stone-900">{registeredUser.email || '未设置邮箱'}</div>
                          {displayName && <div className="mt-1 text-xs text-stone-500">{String(displayName)}</div>}
                        </td>
                        <td className="px-5 py-4">
                          <span className="font-mono text-xs text-stone-500" title={registeredUser.id}>
                            {registeredUser.id}
                          </span>
                        </td>
                        <td className="px-5 py-4 text-xs text-stone-600 whitespace-nowrap">
                          {formatDate(registeredUser.created_at)}
                        </td>
                        <td className="px-5 py-4 text-xs text-stone-600 whitespace-nowrap">
                          {formatDate(registeredUser.last_sign_in_at)}
                        </td>
                        <td className="px-5 py-4">
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                            registeredUser.email_confirmed_at
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-amber-100 text-amber-700'
                          }`}>
                            {registeredUser.email_confirmed_at ? '邮箱已验证' : '邮箱未验证'}
                          </span>
                          {registeredUser.banned_until && (
                            <div className="mt-1 text-xs text-rose-600">封禁至 {formatDate(registeredUser.banned_until)}</div>
                          )}
                        </td>
                        <td className="px-5 py-4 text-xs text-stone-600">
                          <div>{inviteCode ? String(inviteCode) : '无邀请码记录'}</div>
                          <div className="mt-1 text-stone-400">{String(provider)}</div>
                        </td>
                        <td className="px-5 py-4 text-right whitespace-nowrap">
                          <div className="font-semibold text-stone-900">剩余 {balance?.credits ?? 0}</div>
                          <div className="mt-1 text-xs text-stone-500">累计消耗 {balance?.total_consumed ?? 0}</div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
