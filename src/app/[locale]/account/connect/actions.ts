'use server'

import crypto from 'crypto'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getTranslations } from 'next-intl/server'

export async function confirmDiscourseConnection(formData: FormData) {
  const submittedLocale = String(formData.get('locale') || 'zh')
  const locale = ['zh', 'zh-TW', 'en', 'ja'].includes(submittedLocale) ? submittedLocale : 'zh'
  const t = await getTranslations({ locale, namespace: 'AccountConnectActions' })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email) redirect(`/${locale}/login?error=${encodeURIComponent(t('loginRequired'))}`)
  const cookieStore = await cookies()
  const token = cookieStore.get('discourse_bind_token')?.value
  if (!token) {
    redirect(`/${locale}/login?error=${encodeURIComponent(t('expired'))}`)
  }
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
  const admin = getSupabaseAdmin()
  const { data: intent } = await admin.from('identity_binding_intents').select('*').eq('token_hash', tokenHash).is('consumed_at', null).gt('expires_at', new Date().toISOString()).maybeSingle()
  if (!intent || intent.email.toLowerCase() !== user.email.toLowerCase()) {
    redirect(`/${locale}/login?error=${encodeURIComponent(t('mismatch'))}`)
  }
  const { error } = await admin.from('external_identities').insert({ provider: intent.provider, external_id: intent.external_id, user_id: user.id, username: intent.username })
  if (error) {
    redirect(`/${locale}/login?error=${encodeURIComponent(t('failed'))}`)
  }
  await admin.from('identity_binding_intents').update({ consumed_at: new Date().toISOString() }).eq('id', intent.id)
  cookieStore.delete('discourse_bind_token')
  redirect(`/${locale}/stories?message=${encodeURIComponent(t('success'))}`)
}
