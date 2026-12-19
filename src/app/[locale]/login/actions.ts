'use server'

import { createHash } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { safeInternalPath } from '@/lib/request-security'
import { emailSignupEnabled } from '@/lib/feature-flags'
import { clientAddressHash, requestOrigin } from '@/lib/request-origin'
import { getTranslations } from 'next-intl/server'
import { logAppError } from '@/lib/app-error-log'

const supportedLocales = new Set(['zh', 'zh-TW', 'en', 'ja'])
const TERMS_VERSION = '2026-09-21'
const MIN_PASSWORD_LENGTH = 8

function formLocale(formData: FormData) {
  const value = String(formData.get('locale') || 'zh')
  return supportedLocales.has(value) ? value : 'zh'
}

function localizedPath(locale: string, path: string) {
  const withoutLocale = path.replace(/^\/(?:zh|zh-TW|en|ja)(?=\/|$)/, '')
  return `/${locale}${withoutLocale.startsWith('/') ? withoutLocale : `/${withoutLocale}`}`
}

function emailHash(email: string) {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex')
}

async function withinRateLimit(scope: string, subjectHash: string, windowSeconds: number, limit: number) {
  try {
    const { data, error } = await getSupabaseAdmin().rpc('check_rate_limit', {
      p_scope: scope,
      p_subject_hash: subjectHash,
      p_window_seconds: windowSeconds,
      p_limit: limit,
    })
    if (error) {
      console.warn('[auth.rate_limit.unavailable]', { scope, message: error.message })
      return true
    }
    return data !== false
  } catch (error) {
    console.warn('[auth.rate_limit.unavailable]', {
      scope,
      message: error instanceof Error ? error.message : 'unknown',
    })
    return true
  }
}

export async function login(formData: FormData) {
  const locale = formLocale(formData)
  const t = await getTranslations({ locale, namespace: 'LoginActions' })
  const supabase = await createClient()
  const email = String(formData.get('email') || '').trim()
  const password = String(formData.get('password') || '')
  const next = safeInternalPath(String(formData.get('next') || '/stories'))

  const [ip, emailKey] = [await clientAddressHash(), emailHash(email)]
  const [ipAllowed, emailAllowed] = await Promise.all([
    withinRateLimit('login:ip:minute', ip, 60, 20),
    withinRateLimit('login:email:minute', emailKey, 60, 10),
  ])
  if (!ipAllowed || !emailAllowed) {
    redirect(`/${locale}/login?error=${encodeURIComponent(t('tooManyRequests'))}`)
  }

  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (error) {
    const msg = error.message?.toLowerCase() || ''
    const isExpectedAuthFailure =
      error.code === 'invalid_credentials' ||
      msg.includes('invalid login credentials') ||
      msg.includes('email not confirmed')
    await logAppError({
      source: 'auth_login',
      route: 'actions/login',
      level: 'warn',
      errorCode: error.code || 'AUTH_LOGIN_FAILED',
      httpStatus: error.status ?? 400,
      error,
      includeStack: !isExpectedAuthFailure,
      details: {
        ipHash: ip.slice(0, 12),
        emailHash: emailKey.slice(0, 12),
      },
    })
    let friendlyMessage = t('loginFailed')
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
  redirect(localizedPath(locale, next))
}

export async function signup(formData: FormData) {
  const locale = formLocale(formData)
  const t = await getTranslations({ locale, namespace: 'LoginActions' })
  if (!emailSignupEnabled()) {
    redirect(`/${locale}/login?error=${encodeURIComponent(t('signupDisabled'))}`)
  }
  const supabase = await createClient()
  const email = String(formData.get('email') || '').trim()
  const password = String(formData.get('password') || '')
  const inviteCode = String(formData.get('invite_code') || '').trim().toUpperCase()
  const next = safeInternalPath(String(formData.get('next') || '/stories'))

  if (String(formData.get('adult_confirmed') || '') !== TERMS_VERSION) {
    redirect(`/${locale}/login?error=${encodeURIComponent(t('adultRequired'))}&tab=signup`)
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    redirect(`/${locale}/login?error=${encodeURIComponent(t('passwordTooShort'))}&tab=signup`)
  }
  if (!email.includes('@')) {
    redirect(`/${locale}/login?error=${encodeURIComponent(t('invalidEmail'))}&tab=signup`)
  }

  const [ip, emailKey] = [await clientAddressHash(), emailHash(email)]
  const [ipAllowed, emailAllowed] = await Promise.all([
    withinRateLimit('signup:ip:hour', ip, 3600, 10),
    withinRateLimit('signup:email:hour', emailKey, 3600, 3),
  ])
  if (!ipAllowed || !emailAllowed) {
    redirect(`/${locale}/login?error=${encodeURIComponent(t('tooManyRequests'))}&tab=signup`)
  }

  const origin = await requestOrigin()
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(localizedPath(locale, next))}`,
      data: {
        adult_confirmed: true,
        terms_version: TERMS_VERSION,
        ...(inviteCode ? { invite_code: inviteCode } : {}),
      },
    },
  })

  if (error) {
    const msg = error.message?.toLowerCase() || ''
    const isExpectedSignupFailure =
      error.code === 'user_already_exists' ||
      msg.includes('user already registered') ||
      msg.includes('already exists')
    await logAppError({
      source: 'auth_signup',
      route: 'actions/signup',
      level: 'warn',
      errorCode: error.code || 'AUTH_SIGNUP_FAILED',
      httpStatus: error.status ?? 400,
      error,
      includeStack: !isExpectedSignupFailure,
      details: {
        ipHash: ip.slice(0, 12),
        emailHash: emailKey.slice(0, 12),
      },
    })
    let friendlyMessage = t('signupFailed')
    if (msg.includes('user already registered') || msg.includes('already exists')) {
      friendlyMessage = t('alreadyRegistered')
    } else if (msg.includes('password should be at least')) {
      friendlyMessage = t('passwordTooShort')
    } else if (msg.includes('invalid invite code') || msg.includes('invite')) {
      friendlyMessage = t('invalidInvite')
    } else if (msg.includes('too many requests') || error.status === 429) {
      friendlyMessage = t('tooManyRequests')
    }
    redirect(`/${locale}/login?error=${encodeURIComponent(friendlyMessage)}&tab=signup`)
  }

  // 若需要邮箱验证导致即时 session 为空
  if (!data.session) {
    redirect(`/${locale}/login?message=${encodeURIComponent(t('signupSuccess'))}`)
  }

  revalidatePath('/', 'layout')
  redirect(localizedPath(locale, next))
}

export async function resendVerification(formData: FormData) {
  const locale = formLocale(formData)
  const t = await getTranslations({ locale, namespace: 'LoginActions' })
  const supabase = await createClient()
  const email = String(formData.get('email') || '').trim()
  const next = safeInternalPath(String(formData.get('next') || '/stories'))

  if (email) {
    const [ip, emailKey] = [await clientAddressHash(), emailHash(email)]
    const [ipAllowed, emailAllowed] = await Promise.all([
      withinRateLimit('verify-resend:ip:hour', ip, 3600, 10),
      withinRateLimit('verify-resend:email:hour', emailKey, 3600, 3),
    ])
    if (ipAllowed && emailAllowed) {
      const origin = await requestOrigin()
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email,
        options: { emailRedirectTo: `${origin}/auth/callback?next=${encodeURIComponent(localizedPath(locale, next))}` },
      })
      if (error) {
        await logAppError({
          source: 'auth_resend_verification',
          route: 'actions/resendVerification',
          level: 'warn',
          errorCode: error.code || 'AUTH_RESEND_FAILED',
          httpStatus: error.status ?? 400,
          error,
        })
      }
    }
  }

  redirect(`/${locale}/login?message=${encodeURIComponent(t('verificationSent'))}&tab=signup`)
}

export async function requestPasswordReset(formData: FormData) {
  const locale = formLocale(formData)
  const t = await getTranslations({ locale, namespace: 'LoginActions' })
  const supabase = await createClient()
  const email = String(formData.get('email') || '').trim()

  if (email) {
    const [ip, emailKey] = [await clientAddressHash(), emailHash(email)]
    const [ipAllowed, emailAllowed] = await Promise.all([
      withinRateLimit('password-reset:ip:hour', ip, 3600, 10),
      withinRateLimit('password-reset:email:hour', emailKey, 3600, 3),
    ])
    if (ipAllowed && emailAllowed) {
      const origin = await requestOrigin()
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(`/${locale}/account/password?mode=reset`)}`,
      })
      if (error) {
        await logAppError({
          source: 'auth_password_reset',
          route: 'actions/requestPasswordReset',
          level: 'warn',
          errorCode: error.code || 'AUTH_RESET_FAILED',
          httpStatus: error.status ?? 400,
          error,
        })
      }
    }
  }

  // Always use the same response so this form cannot enumerate accounts.
  redirect(`/${locale}/login?message=${encodeURIComponent(t('resetSent'))}`)
}

export async function updatePassword(formData: FormData) {
  const locale = formLocale(formData)
  const t = await getTranslations({ locale, namespace: 'LoginActions' })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/${locale}/login?error=${encodeURIComponent(t('loginRequired'))}`)

  const password = String(formData.get('password') || '')
  const confirmation = String(formData.get('password_confirm') || '')
  if (password.length < MIN_PASSWORD_LENGTH) {
    redirect(`/${locale}/account/password?error=${encodeURIComponent(t('passwordTooShort'))}`)
  }
  if (password !== confirmation) {
    redirect(`/${locale}/account/password?error=${encodeURIComponent(t('passwordMismatch'))}`)
  }

  const { error } = await supabase.auth.updateUser({ password })
  if (error) {
    await logAppError({
      source: 'auth_password_update',
      route: 'actions/updatePassword',
      level: 'warn',
      errorCode: error.code || 'AUTH_PASSWORD_UPDATE_FAILED',
      httpStatus: error.status ?? 400,
      userId: user.id,
      error,
    })
    redirect(`/${locale}/account/password?error=${encodeURIComponent(t('passwordUpdateFailed'))}`)
  }

  redirect(`/${locale}/account?message=${encodeURIComponent(t('passwordUpdated'))}`)
}
