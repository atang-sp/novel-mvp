'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { createClient } from '@/utils/supabase/server'
import { safeInternalPath } from '@/lib/request-security'
import { logAppError } from '@/lib/app-error-log'

const supportedLocales = new Set(['zh', 'zh-TW', 'en', 'ja'])

export async function activateAccount(formData: FormData) {
  const requestedLocale = String(formData.get('locale') || 'zh')
  const locale = supportedLocales.has(requestedLocale) ? requestedLocale : 'zh'
  const t = await getTranslations({ locale, namespace: 'Activation' })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const next = safeInternalPath(String(formData.get('next') || '/stories/new'), '/stories/new')
  if (!user) {
    redirect(`/${locale}/login?next=${encodeURIComponent(`/${locale}/activate?next=${encodeURIComponent(next)}`)}`)
  }

  const code = String(formData.get('invite_code') || '').trim().toUpperCase()
  if (!code) {
    redirect(`/${locale}/activate?error=${encodeURIComponent(t('codeRequired'))}&next=${encodeURIComponent(next)}`)
  }

  const { data, error } = await supabase.rpc('redeem_invitation_code', { p_code: code })
  if (error) {
    await logAppError({
      source: 'account_activation',
      route: 'actions/activateAccount',
      level: 'warn',
      errorCode: error.code || 'ACTIVATION_FAILED',
      httpStatus: 400,
      userId: user.id,
      error,
    })
    redirect(`/${locale}/activate?error=${encodeURIComponent(t('invalidCode'))}&next=${encodeURIComponent(next)}`)
  }

  const status = Array.isArray(data) ? data[0]?.status : null
  if (status && status !== 'activated' && status !== 'already_activated') {
    redirect(`/${locale}/activate?error=${encodeURIComponent(t('invalidCode'))}&next=${encodeURIComponent(next)}`)
  }

  revalidatePath('/', 'layout')
  redirect(next)
}
