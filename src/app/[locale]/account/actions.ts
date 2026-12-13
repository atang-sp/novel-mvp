'use server'

import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'
import { logAppError } from '@/lib/app-error-log'

const supportedLocales = new Set(['zh', 'zh-TW', 'en', 'ja'])

function formLocale(formData: FormData) {
  const value = String(formData.get('locale') || 'zh')
  return supportedLocales.has(value) ? value : 'zh'
}

export async function signOutEverywhere(formData: FormData) {
  const locale = formLocale(formData)
  const t = await getTranslations({ locale, namespace: 'AccountActions' })
  const supabase = await createClient()
  const { error } = await supabase.auth.signOut({ scope: 'global' })
  if (error) {
    await logAppError({
      source: 'account_signout_all',
      route: 'actions/signOutEverywhere',
      level: 'warn',
      errorCode: error.code || 'SIGNOUT_ALL_FAILED',
      httpStatus: error.status ?? 400,
      error,
    })
    redirect(`/${locale}/account?error=${encodeURIComponent(t('signOutFailed'))}`)
  }
  redirect(`/${locale}/login?message=${encodeURIComponent(t('signedOut'))}`)
}

export async function deleteAccount(formData: FormData) {
  const locale = formLocale(formData)
  const t = await getTranslations({ locale, namespace: 'AccountActions' })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/${locale}/login`)

  if (isAdminUser(user)) {
    redirect(`/${locale}/account?error=${encodeURIComponent(t('adminCannotDelete'))}`)
  }
  const confirmation = String(formData.get('confirm') || '').trim()
  if (!confirmation || confirmation.toUpperCase() !== 'DELETE') {
    redirect(`/${locale}/account?error=${encodeURIComponent(t('deleteConfirmMismatch'))}`)
  }

  const admin = getSupabaseAdmin()
  const { error: purgeError } = await admin.rpc('purge_user_ledger', { p_user_id: user.id })
  if (purgeError) {
    await logAppError({
      source: 'account_delete',
      route: 'actions/deleteAccount',
      errorCode: 'LEDGER_PURGE_FAILED',
      httpStatus: 500,
      userId: user.id,
      error: purgeError,
    })
    redirect(`/${locale}/account?error=${encodeURIComponent(t('deleteFailed'))}`)
  }
  const { error } = await admin.auth.admin.deleteUser(user.id)
  if (error) {
    await logAppError({
      source: 'account_delete',
      route: 'actions/deleteAccount',
      errorCode: error.code || 'ACCOUNT_DELETE_FAILED',
      httpStatus: 500,
      userId: user.id,
      error,
    })
    redirect(`/${locale}/account?error=${encodeURIComponent(t('deleteFailed'))}`)
  }
  await supabase.auth.signOut().catch(() => undefined)
  redirect(`/${locale}?message=${encodeURIComponent(t('accountDeleted'))}`)
}
