import crypto from 'crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { Link } from '@/i18n/routing'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { confirmDiscourseConnection } from './actions'

export default async function ConnectAccountPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/login?next=${encodeURIComponent('/account/connect')}&message=${encodeURIComponent('请先用原有邮箱账号登录，再确认论坛绑定')}`)
  const token = (await cookies()).get('discourse_bind_token')?.value
  const hash = token ? crypto.createHash('sha256').update(token).digest('hex') : ''
  const { data: intent } = hash ? await getSupabaseAdmin().from('identity_binding_intents').select('email, username, expires_at').eq('token_hash', hash).is('consumed_at', null).gt('expires_at', new Date().toISOString()).maybeSingle() : { data: null }

  if (!intent) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm space-y-4 text-center">
          <h1 className="text-xl font-bold text-stone-900">绑定请求已失效</h1>
          <p className="text-sm text-stone-500">绑定请求不存在或已过期，请重新发起论坛登录。</p>
          <div className="pt-2">
            <Link href="/login" className="inline-flex rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 transition-colors">
              返回登录
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const isEmailMismatch = user.email && intent.email && user.email.toLowerCase() !== intent.email.toLowerCase()

  if (isEmailMismatch) {
    return (
      <div className="mx-auto max-w-lg p-8">
        <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-6 shadow-sm space-y-4">
          <h1 className="text-xl font-bold text-amber-950">账号邮箱不一致</h1>
          <p className="text-sm text-amber-900 leading-relaxed">
            当前登录账号为 <strong>{user.email}</strong>，但待绑定的论坛账号 <strong>{intent.username}</strong> 注册邮箱为 <strong>{intent.email}</strong>。
          </p>
          <p className="text-xs text-stone-500 leading-relaxed">
            为保障账户安全，系统仅支持绑定相同邮箱的账号。请退出当前账号后使用论坛对应的邮箱登录。
          </p>
          <div className="flex items-center gap-3 pt-2">
            <form action="/auth/signout" method="post">
              <button className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 transition-colors">
                退出当前账号
              </button>
            </form>
            <Link href="/stories" className="text-sm text-stone-500 hover:text-stone-800">
              暂不绑定
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-lg p-8">
      <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm space-y-5">
        <h1 className="text-2xl font-bold text-stone-900">连接论坛账号</h1>
        <p className="text-sm text-stone-600 leading-relaxed">
          确认把论坛用户 <strong>{intent.username}</strong>（{intent.email}）连接到当前已登录账号 <strong>{user.email}</strong>。此操作不会修改你的密码。
        </p>
        <div className="flex items-center gap-3 pt-2">
          <form action={confirmDiscourseConnection}>
            <button className="rounded-lg bg-stone-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-stone-800 transition-colors">
              确认连接
            </button>
          </form>
          <Link href="/stories" className="text-sm text-stone-500 hover:text-stone-800">
            暂不绑定
          </Link>
        </div>
      </div>
    </div>
  )
}
