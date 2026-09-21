'use server'

import crypto from 'crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export async function confirmDiscourseConnection() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email) redirect(`/login?error=${encodeURIComponent('请先登录原有邮箱账号')}`)
  const cookieStore = await cookies()
  const token = cookieStore.get('discourse_bind_token')?.value
  if (!token) {
    redirect(`/login?error=${encodeURIComponent('绑定请求已失效，请重新发起论坛登录。')}`)
  }
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
  const admin = getSupabaseAdmin()
  const { data: intent } = await admin.from('identity_binding_intents').select('*').eq('token_hash', tokenHash).is('consumed_at', null).gt('expires_at', new Date().toISOString()).maybeSingle()
  if (!intent || intent.email.toLowerCase() !== user.email.toLowerCase()) {
    redirect(`/login?error=${encodeURIComponent('绑定请求与当前登录账号不匹配，请使用对应邮箱登录。')}`)
  }
  const { error } = await admin.from('external_identities').insert({ provider: intent.provider, external_id: intent.external_id, user_id: user.id, username: intent.username })
  if (error) {
    redirect(`/login?error=${encodeURIComponent('论坛身份绑定失败，该论坛账号可能已绑定其他账号。')}`)
  }
  await admin.from('identity_binding_intents').update({ consumed_at: new Date().toISOString() }).eq('id', intent.id)
  cookieStore.delete('discourse_bind_token')
  redirect(`/stories?message=${encodeURIComponent('论坛账号绑定成功')}`)
}
