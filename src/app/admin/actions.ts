'use server'

import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/utils/supabase/server'
import { isAdminUser } from '@/lib/admin-auth'
import { revalidatePath } from 'next/cache'
import crypto from 'crypto'

function generateRandomCode(length = 8) {
  return crypto.randomBytes(length).toString('hex').toUpperCase().slice(0, length)
}

export async function generateInviteCodes(count: number, initialCredits: number) {
  const supabase = createClient()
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

  const adminSupabase = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

  const codes = []
  for (let i = 0; i < count; i++) {
    codes.push({
      code: generateRandomCode(8),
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
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error('无权读取邀请码，请重新登录管理员账号。')
  }

  const adminSupabase = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  )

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
