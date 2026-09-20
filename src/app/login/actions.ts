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
    options: {
      data: {
        invite_code: inviteCode,
      },
    },
  })

  if (error) {
    console.error('[auth.signup]', error.message, { code: error.code, status: error.status })
    redirect(`/login?error=${encodeURIComponent(error.message)}`)
  }

  // ── 用 RPC 原子性完成：消耗邀请码 + 创建钱包 ──────────────
  // 只要用户创建成功即刻绑定，不论是否开启了邮箱验证
  if (data.user?.id) {
    const { error: activateError } = await supabase.rpc('activate_invite', {
      p_user_id: data.user.id,
      p_code: inviteCode,
      p_credits: codeRow.initial_credits,
    })

    if (activateError) {
      console.error('[auth.signup.activate_invite]', activateError.message)
    }
  }
  // ─────────────────────────────────────────────────────────

  // 若需要邮箱验证导致即时 session 为空
  if (!data.session) {
    redirect(`/login?message=${encodeURIComponent('注册成功！若开启了邮箱验证请查收邮件，或直接输入账号登录。')}`)
  }

  revalidatePath('/', 'layout')
  redirect('/stories')
}

export async function loginWithDiscourse() {
  // 直接重定向到我们的 Native Discourse SSO 接口
  // 这个接口会生成 nonce 然后跳转到论坛授权页，无需任何第三方网关
  redirect('/api/auth/discourse-sso')
}
