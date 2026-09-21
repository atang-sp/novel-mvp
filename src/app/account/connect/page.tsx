import crypto from 'crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { confirmDiscourseConnection } from './actions'

export default async function ConnectAccountPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/login?next=${encodeURIComponent('/account/connect')}&message=${encodeURIComponent('请先用原有邮箱账号登录，再确认论坛绑定')}`)
  const token = (await cookies()).get('discourse_bind_token')?.value
  const hash = token ? crypto.createHash('sha256').update(token).digest('hex') : ''
  const { data: intent } = hash ? await getSupabaseAdmin().from('identity_binding_intents').select('username, expires_at').eq('token_hash', hash).is('consumed_at', null).gt('expires_at', new Date().toISOString()).maybeSingle() : { data: null }
  if (!intent) return <div className="mx-auto max-w-lg p-8">绑定请求不存在或已过期，请重新发起论坛登录。</div>
  return <div className="mx-auto max-w-lg space-y-5 p-8"><h1 className="text-2xl font-bold">连接论坛账号</h1><p>确认把论坛用户 <strong>{intent.username}</strong> 连接到当前已登录账号。此操作不会修改你的密码。</p><form action={confirmDiscourseConnection}><button className="rounded-lg bg-stone-900 px-4 py-2 text-white">确认连接</button></form></div>
}
