'use server'

import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'
import { revalidatePath } from 'next/cache'
import crypto from 'crypto'
import { getLocalizedMessage } from '@/lib/localized-message'

function generateRandomCode() {
  return crypto.randomBytes(16).toString('hex').toUpperCase()
}

export async function generateInviteCodes(count: number, initialCredits: number, locale: string) {
  const t = (key: string) => getLocalizedMessage(locale, 'AdminActions', key)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error(t('permissionDenied'))
  }

  if (!Number.isInteger(count) || count < 1 || count > 100) {
    throw new Error(t('invalidCount'))
  }

  if (!Number.isInteger(initialCredits) || initialCredits < 0 || initialCredits > 100000) {
    throw new Error(t('invalidCredits'))
  }

  const adminSupabase = getSupabaseAdmin()

  const codes = []
  for (let i = 0; i < count; i++) {
    codes.push({
      code: generateRandomCode(),
      max_uses: 1,
      used_count: 0,
      initial_credits: initialCredits
    })
  }

  const { error } = await adminSupabase
    .from('invitation_codes')
    .insert(codes)

  if (error) {
    console.error('Failed to generate invite codes', error)
    throw new Error(t('generateFailed'))
  }

  revalidatePath('/admin')
  return codes.map(c => c.code)
}

export async function getRecentInviteCodes(locale: string) {
  const t = (key: string) => getLocalizedMessage(locale, 'AdminActions', key)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error(t('permissionDenied'))
  }

  const adminSupabase = getSupabaseAdmin()

  const { data, error } = await adminSupabase
    .from('invitation_codes')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50)

  if (error) {
    console.error('Failed to get invite codes', error)
    throw new Error(t('readFailed'))
  }

  return data
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function grantCredits(userId: string, amount: number, locale: string) {
  const t = (key: string) => getLocalizedMessage(locale, 'AdminActions', key)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error(t('permissionDenied'))
  }

  if (!UUID_RE.test(userId)) {
    throw new Error(t('invalidUserId'))
  }

  if (!Number.isInteger(amount) || amount < 1 || amount > 100000) {
    throw new Error(t('invalidGrantAmount'))
  }

  const adminSupabase = getSupabaseAdmin()
  const referenceKey = `admin:${user!.id}:${Date.now()}`

  const { error } = await adminSupabase.rpc('service_grant_credit', {
    p_user_id: userId,
    p_amount: amount,
    p_source: 'admin_grant',
    p_reference_key: referenceKey,
  })

  if (error) {
    console.error('Failed to grant credits', error)
    throw new Error(t('grantFailed'))
  }

  revalidatePath('/admin/users')
}

export async function unpublishReportedStory(storyId: string, reportId: string, locale: string) {
  const t = (key: string) => getLocalizedMessage(locale, 'AdminActions', key)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!isAdminUser(user)) throw new Error(t('permissionDenied'))
  const admin = getSupabaseAdmin()
  const { error: storyError } = await admin.from('stories').update({ is_public: false, updated_at: new Date().toISOString() }).eq('id', storyId)
  if (storyError) throw new Error(t('unpublishFailed'))
  const { error: reportError } = await admin.from('public_story_reports').update({ status: 'reviewed' }).eq('id', reportId)
  if (reportError) throw new Error(t('reportUpdateFailed'))
  revalidatePath('/admin')
}
