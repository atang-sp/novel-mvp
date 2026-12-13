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
  const referenceKey = `admin:${user!.id}:${crypto.randomUUID()}`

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

export async function banUser(userId: string, duration: string, reason: string, locale: string) {
  const t = (key: string) => getLocalizedMessage(locale, 'AdminActions', key)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error(t('permissionDenied'))
  }

  if (!UUID_RE.test(userId)) {
    throw new Error(t('invalidUserId'))
  }

  const adminSupabase = getSupabaseAdmin()
  const { error } = await adminSupabase.auth.admin.updateUserById(userId, {
    ban_duration: duration,
    user_metadata: { ban_reason: reason, banned_by: user!.id },
  })

  if (error) {
    console.error('Failed to ban user', error)
    throw new Error(t('banFailed'))
  }

  revalidatePath('/admin/users')
}

export async function unbanUser(userId: string, locale: string) {
  const t = (key: string) => getLocalizedMessage(locale, 'AdminActions', key)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error(t('permissionDenied'))
  }

  if (!UUID_RE.test(userId)) {
    throw new Error(t('invalidUserId'))
  }

  const adminSupabase = getSupabaseAdmin()
  const { error } = await adminSupabase.auth.admin.updateUserById(userId, {
    ban_duration: 'none',
  })

  if (error) {
    console.error('Failed to unban user', error)
    throw new Error(t('unbanFailed'))
  }

  revalidatePath('/admin/users')
}

export async function deductCredits(userId: string, amount: number, reason: string, locale: string) {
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
    throw new Error(t('invalidDeductAmount'))
  }

  if (!reason || reason.trim().length === 0) {
    throw new Error(t('reasonRequired'))
  }

  const adminSupabase = getSupabaseAdmin()

  const { error } = await adminSupabase.rpc('service_deduct_credit', {
    p_user_id: userId,
    p_amount: amount,
    p_reason: reason.trim(),
    p_admin_id: user!.id,
  })

  if (error) {
    console.error('Failed to deduct credits', error)
    throw new Error(t('deductFailed'))
  }

  revalidatePath('/admin/users')
}

export async function deleteAdminUser(userId: string, locale: string) {
  const t = (key: string) => getLocalizedMessage(locale, 'AdminActions', key)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error(t('permissionDenied'))
  }

  if (!UUID_RE.test(userId)) {
    throw new Error(t('invalidUserId'))
  }

  const adminSupabase = getSupabaseAdmin()
  const { error: purgeError } = await adminSupabase.rpc('purge_user_ledger', { p_user_id: userId })
  if (purgeError) {
    console.error('Failed to purge user ledger', purgeError)
    throw new Error(t('deleteFailed'))
  }
  const { error } = await adminSupabase.auth.admin.deleteUser(userId)

  if (error) {
    console.error('Failed to delete user', error)
    throw new Error(t('deleteFailed'))
  }

  revalidatePath('/admin/users')
}

export async function batchBanUsers(userIds: string[], duration: string, reason: string, locale: string) {
  const t = (key: string) => getLocalizedMessage(locale, 'AdminActions', key)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error(t('permissionDenied'))
  }

  if (!Array.isArray(userIds) || userIds.length === 0 || userIds.length > 100) {
    throw new Error(t('invalidBatchSize'))
  }

  const banReason = (reason || '').trim() || 'batch_ban'

  const adminSupabase = getSupabaseAdmin()
  const errors: string[] = []

  for (const uid of userIds) {
    if (!UUID_RE.test(uid)) { errors.push(uid); continue }
    const { error } = await adminSupabase.auth.admin.updateUserById(uid, {
      ban_duration: duration,
      user_metadata: { ban_reason: banReason, banned_by: user!.id },
    })
    if (error) { console.error(`Failed to ban ${uid}`, error); errors.push(uid) }
  }

  revalidatePath('/admin/users')

  if (errors.length > 0) {
    throw new Error(t('batchPartialFail') + ': ' + errors.length)
  }
}

export async function batchDeleteUsers(userIds: string[], locale: string) {
  const t = (key: string) => getLocalizedMessage(locale, 'AdminActions', key)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error(t('permissionDenied'))
  }

  if (!Array.isArray(userIds) || userIds.length === 0 || userIds.length > 100) {
    throw new Error(t('invalidBatchSize'))
  }

  const adminSupabase = getSupabaseAdmin()
  const errors: string[] = []

  for (const uid of userIds) {
    if (!UUID_RE.test(uid)) { errors.push(uid); continue }
    const { error: purgeError } = await adminSupabase.rpc('purge_user_ledger', { p_user_id: uid })
    if (purgeError) { console.error(`Failed to purge ledger for ${uid}`, purgeError); errors.push(uid); continue }
    const { error } = await adminSupabase.auth.admin.deleteUser(uid)
    if (error) { console.error(`Failed to delete ${uid}`, error); errors.push(uid) }
  }

  revalidatePath('/admin/users')

  if (errors.length > 0) {
    throw new Error(t('batchPartialFail') + ': ' + errors.length)
  }
}

export async function batchGrantCredits(userIds: string[], amount: number, locale: string) {
  const t = (key: string) => getLocalizedMessage(locale, 'AdminActions', key)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error(t('permissionDenied'))
  }

  if (!Array.isArray(userIds) || userIds.length === 0 || userIds.length > 100) {
    throw new Error(t('invalidBatchSize'))
  }

  if (!Number.isInteger(amount) || amount < 1 || amount > 100000) {
    throw new Error(t('invalidGrantAmount'))
  }

  const adminSupabase = getSupabaseAdmin()
  const errors: string[] = []

  for (const uid of userIds) {
    if (!UUID_RE.test(uid)) {
      errors.push(uid)
      continue
    }
    const referenceKey = `admin:${user!.id}:batch:${Date.now()}:${uid}`
    const { error } = await adminSupabase.rpc('service_grant_credit', {
      p_user_id: uid,
      p_amount: amount,
      p_source: 'admin_grant',
      p_reference_key: referenceKey,
    })
    if (error) {
      console.error(`Failed to grant credits to ${uid}`, error)
      errors.push(uid)
    }
  }

  revalidatePath('/admin/users')

  if (errors.length > 0) {
    throw new Error(t('batchPartialFail') + ': ' + errors.length)
  }
}

export async function retryFailedMemoryJob(jobId: string, locale: string) {
  const t = (key: string) => getLocalizedMessage(locale, 'AdminActions', key)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error(t('permissionDenied'))
  }

  if (!UUID_RE.test(jobId)) {
    throw new Error('Invalid job ID')
  }

  const adminSupabase = getSupabaseAdmin()
  const { error } = await adminSupabase.rpc('retry_failed_memory_job', { p_job_id: jobId })

  if (error) {
    console.error('Failed to retry memory job', error)
    throw new Error('Retry failed: ' + error.message)
  }

  revalidatePath('/admin')
}
