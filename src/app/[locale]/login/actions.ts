'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { safeInternalPath } from '@/lib/request-security'
import { getTranslations } from 'next-intl/server'

const supportedLocales = new Set(['zh', 'zh-TW', 'en'])

function formLocale(formData: FormData) {
  const value = String(formData.get('locale') || 'zh')
  return supportedLocales.has(value) ? value : 'zh'
}

export async function login(formData: FormData) {
  const locale = formLocale(formData)
  const t = await getTranslations({ locale, namespace: 'LoginActions' })
  const supabase = await createClient()
  const email = String(formData.get('email') || '').trim()
  const password = String(formData.get('password') || '')
  const next = safeInternalPath(String(formData.get('next') || '/stories'))

  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (error) {
    console.error('[auth.login]', error.message, { code: error.code, status: error.status })
    let friendlyMessage = t('loginFailed')
    const msg = error.message?.toLowerCase() || ''
    if (msg.includes('invalid login credentials')) {
      friendlyMessage = t('invalidCredentials')
    } else if (msg.includes('email not confirmed')) {
      friendlyMessage = t('emailNotConfirmed')
    } else if (msg.includes('too many requests') || error.status === 429) {
      friendlyMessage = t('tooManyRequests')
    }
    const nextParam = next && next !== '/stories' ? `&next=${encodeURIComponent(next)}` : ''
    redirect(`/${locale}/login?error=${encodeURIComponent(friendlyMessage)}${nextParam}`)
  }

  revalidatePath('/', 'layout')
  redirect(next)
}

export async function signup(formData: FormData) {
  const locale = formLocale(formData)
  const t = await getTranslations({ locale, namespace: 'LoginActions' })
  const supabase = await createClient()
  const email = String(formData.get('email') || '').trim()
  const password = String(formData.get('password') || '')
  const inviteCode = String(formData.get('invite_code') || '').trim().toUpperCase()

  if (!inviteCode) {
    redirect(`/${locale}/login?error=${encodeURIComponent(t('inviteRequired'))}`)
  }

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        invite_code: inviteCode,
      },
    },
  })

  if (error) {
    console.error('[auth.signup]', error.message, { code: error.code, status: error.status })
    let friendlyMessage = t('signupFailed')
    const msg = error.message?.toLowerCase() || ''
    if (msg.includes('user already registered') || msg.includes('already exists')) {
      friendlyMessage = t('alreadyRegistered')
    } else if (msg.includes('password should be at least')) {
      friendlyMessage = t('passwordTooShort')
    } else if (msg.includes('invalid invite code') || msg.includes('invite')) {
      friendlyMessage = t('invalidInvite')
    }
    redirect(`/${locale}/login?error=${encodeURIComponent(friendlyMessage)}`)
  }

  // 若需要邮箱验证导致即时 session 为空
  if (!data.session) {
    redirect(`/${locale}/login?message=${encodeURIComponent(t('signupSuccess'))}`)
  }

  revalidatePath('/', 'layout')
  redirect(`/${locale}/stories`)
}
