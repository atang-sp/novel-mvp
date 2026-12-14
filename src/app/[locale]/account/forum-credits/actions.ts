'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { logAppError } from '@/lib/app-error-log'
import {
  deductForumPoints,
  fetchForumScore,
  forumApiConfig,
  forumConversionCooldownSeconds,
  forumConversionQuote,
} from '@/lib/forum-credits'

const supportedLocales = new Set(['zh', 'zh-TW', 'en', 'ja'])

function formLocale(formData: FormData) {
  const value = String(formData.get('locale') || 'zh')
  return supportedLocales.has(value) ? value : 'zh'
}

function fail(locale: string, message: string): never {
  redirect(`/${locale}/account/forum-credits?error=${encodeURIComponent(message)}`)
}

export async function convertForumPoints(formData: FormData) {
  const locale = formLocale(formData)
  const t = await getTranslations({ locale, namespace: 'ForumCredits' })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/${locale}/login?next=${encodeURIComponent(`/${locale}/account/forum-credits`)}`)

  const admin = getSupabaseAdmin()
  const [minute, day] = await Promise.all([
    admin.rpc('check_rate_limit', { p_scope: 'forum-convert:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 3 }),
    admin.rpc('check_rate_limit', { p_scope: 'forum-convert:day', p_subject_hash: user.id, p_window_seconds: 86400, p_limit: 10 }),
  ])
  if (minute.error || day.error) fail(locale, t('unavailable'))
  if (!minute.data || !day.data) fail(locale, t('rateLimited'))

  const mapping = await admin.from('external_identities')
    .select('external_id, username').eq('provider', 'discourse').eq('user_id', user.id).maybeSingle()
  if (mapping.error) fail(locale, t('unavailable'))
  const mappingData = mapping.data
  if (!mappingData?.username || !mappingData.external_id) fail(locale, t('notLinked'))
  if (!forumApiConfig()) fail(locale, t('notConfigured'))
  const externalId = String(mappingData.external_id)
  const username = String(mappingData.username)

  let score: number
  try {
    score = await fetchForumScore(username)
  } catch (error) {
    await logAppError({
      source: 'forum_credit_score', route: '/account/forum-credits', level: 'warn',
      errorCode: error instanceof Error && error.message === 'FORUM_API_NOT_CONFIGURED' ? 'FORUM_API_NOT_CONFIGURED' : 'FORUM_SCORE_UNAVAILABLE',
      httpStatus: 503, userId: user.id, error,
    })
    fail(locale, t('scoreUnavailable'))
  }

  const quote = forumConversionQuote(score)
  if (quote.credits < 1) fail(locale, t('noCredits'))
  const requestedCredits = Number.parseInt(String(formData.get('credits') || ''), 10)
  if (!Number.isSafeInteger(requestedCredits) || requestedCredits < 1 || requestedCredits > quote.credits) {
    fail(locale, t('invalidAmount'))
  }
  const credits = requestedCredits
  const points = credits * quote.rate

  let conversionId: string
  try {
    const { data, error } = await admin.rpc('begin_forum_conversion', {
      p_user_id: user.id,
      p_external_id: externalId,
      p_points: points,
      p_credits: credits,
      p_cooldown_seconds: forumConversionCooldownSeconds(),
    })
    if (error) throw error
    if (typeof data !== 'string') throw new Error('invalid conversion response')
    conversionId = data
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
    await logAppError({
      source: 'forum_credit_begin', route: '/account/forum-credits', level: 'warn',
      errorCode: message.includes('cooldown') ? 'FORUM_CONVERSION_COOLDOWN'
        : message.includes('pending') ? 'FORUM_CONVERSION_PENDING' : 'FORUM_CONVERSION_START_FAILED',
      httpStatus: 409, userId: user.id, error,
    })
    fail(locale, message.includes('cooldown') ? t('cooldown') : message.includes('pending') ? t('pending') : t('failed'))
  }

  let eventId: number
  try {
    eventId = await deductForumPoints(externalId, points)
  } catch (error) {
    await admin.rpc('fail_forum_conversion', {
      p_id: conversionId,
      p_error: error instanceof Error ? error.message.slice(0, 300) : 'forum deduction failed',
    })
    await logAppError({
      source: 'forum_credit_deduct', route: '/account/forum-credits',
      errorCode: 'FORUM_DEDUCT_FAILED', httpStatus: 503, userId: user.id, error,
    })
    fail(locale, t('forumFailed'))
  }

  try {
    const { error } = await admin.rpc('complete_forum_conversion', {
      p_id: conversionId, p_discourse_event_id: eventId,
    })
    if (error) throw error
  } catch (error) {
    await logAppError({
      source: 'forum_credit_complete', route: '/account/forum-credits',
      errorCode: 'FORUM_GRANT_FAILED', httpStatus: 500, userId: user.id, error,
      details: { conversionId, eventId },
    })
    fail(locale, t('grantFailed'))
  }

  revalidatePath('/', 'layout')
  redirect(`/${locale}/account/forum-credits?message=${encodeURIComponent(t('success', { credits }))}`)
}
