'use server'

import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'
import { revalidatePath } from 'next/cache'
import crypto from 'crypto'

function generateRandomCode() {
  return crypto.randomBytes(16).toString('hex').toUpperCase()
}

export async function generateInviteCodes(count: number, initialCredits: number) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error('无权执行此操作，请重新登录管理员账号。')
  }

  if (!Number.isInteger(count) || count < 1 || count > 100) {
    throw new Error('生成数量必须是 1 到 100 之间的整数。')
  }

  if (!Number.isInteger(initialCredits) || initialCredits < 0 || initialCredits > 100000) {
    throw new Error('附赠额度必须是 0 到 100000 之间的整数。')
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
    throw new Error(`邀请码生成失败：${error.message}`)
  }

  revalidatePath('/admin')
  return codes.map(c => c.code)
}

export async function getRecentInviteCodes() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error('无权读取邀请码，请重新登录管理员账号。')
  }

  const adminSupabase = getSupabaseAdmin()

  const { data, error } = await adminSupabase
    .from('invitation_codes')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50)

  if (error) {
    console.error('Failed to get invite codes', error)
    throw new Error(`邀请码读取失败：${error.message}`)
  }

  return data
}

export async function unpublishReportedStory(storyId: string, reportId: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!isAdminUser(user)) throw new Error('无权执行此操作')
  const admin = getSupabaseAdmin()
  const { error: storyError } = await admin.from('stories').update({ is_public: false, updated_at: new Date().toISOString() }).eq('id', storyId)
  if (storyError) throw new Error('取消公开失败')
  const { error: reportError } = await admin.from('public_story_reports').update({ status: 'reviewed' }).eq('id', reportId)
  if (reportError) throw new Error('举报状态更新失败')
  revalidatePath('/admin')
}
