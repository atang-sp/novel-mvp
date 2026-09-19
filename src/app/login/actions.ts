'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'

export async function login(formData: FormData) {
  const supabase = createClient()
  const email = String(formData.get('email') || '').trim()
  const password = String(formData.get('password') || '')

  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (error) {
    console.error('[auth.login]', error.message, { code: error.code, status: error.status })
    redirect(`/login?error=${encodeURIComponent(error.message)}`)
  }

  revalidatePath('/', 'layout')
  redirect('/stories')
}

export async function signup(formData: FormData) {
  const supabase = createClient()
  const email = String(formData.get('email') || '').trim()
  const password = String(formData.get('password') || '')
  const inviteCode = String(formData.get('invite_code') || '').trim().toUpperCase()

  // ── 验证邀请码 ────────────────────────────────────────────
  if (!inviteCode) {
    redirect(`/login?error=${encodeURIComponent('注册需要邀请码。')}`)
  }

  const { data: codeRow, error: codeError } = await supabase
    .from('invitation_codes')
    .select('code, max_uses, used_count, initial_credits')
    .eq('code', inviteCode)
    .single()

  if (codeError || !codeRow) {
    redirect(`/login?error=${encodeURIComponent('邀请码无效，请确认后重试。')}`)
  }

  if (codeRow.used_count >= codeRow.max_uses) {
    redirect(`/login?error=${encodeURIComponent('该邀请码已达到使用上限。')}`)
  }
  // ─────────────────────────────────────────────────────────

  // ── 注册账号 ──────────────────────────────────────────────
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
  })

  if (error) {
    console.error('[auth.signup]', error.message, { code: error.code, status: error.status })
    redirect(`/login?error=${encodeURIComponent(error.message)}`)
  }

  // 需要邮箱验证，此时 session 为 null
  if (!data.session || !data.user) {
    redirect(`/login?message=${encodeURIComponent('请检查邮箱中的确认链接，确认后再登录。')}`)
  }
  // ─────────────────────────────────────────────────────────

  // ── 用 RPC 原子性完成：消耗邀请码 + 创建钱包 ──────────────
  const { error: activateError } = await supabase.rpc('activate_invite', {
    p_user_id: data.user.id,
    p_code: inviteCode,
    p_credits: codeRow.initial_credits,
  })

  if (activateError) {
    // 邀请码激活失败时记录日志，但不回滚已创建的用户
    // （用户仍然可以登录，额度可由管理员手动补充）
    console.error('[auth.signup.activate_invite]', activateError.message)
  }
  // ─────────────────────────────────────────────────────────

  revalidatePath('/', 'layout')
  redirect('/stories')
}
