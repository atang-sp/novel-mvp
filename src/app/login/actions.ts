'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { safeInternalPath } from '@/lib/request-security'

export async function login(formData: FormData) {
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
    let friendlyMessage = '登录失败，请检查账号密码。'
    const msg = error.message?.toLowerCase() || ''
    if (msg.includes('invalid login credentials')) {
      friendlyMessage = '邮箱或密码错误，请核对后重试。'
    } else if (msg.includes('email not confirmed')) {
      friendlyMessage = '该账号邮箱尚未完成验证，请查收验证邮件。'
    } else if (msg.includes('too many requests') || error.status === 429) {
      friendlyMessage = '登录尝试过于频繁，请稍后再试。'
    } else if (error.message) {
      friendlyMessage = error.message
    }
    const nextParam = next && next !== '/stories' ? `&next=${encodeURIComponent(next)}` : ''
    redirect(`/login?error=${encodeURIComponent(friendlyMessage)}${nextParam}`)
  }

  revalidatePath('/', 'layout')
  redirect(next)
}

export async function signup(formData: FormData) {
  const supabase = await createClient()
  const email = String(formData.get('email') || '').trim()
  const password = String(formData.get('password') || '')
  const inviteCode = String(formData.get('invite_code') || '').trim().toUpperCase()

  if (!inviteCode) {
    redirect(`/login?error=${encodeURIComponent('注册需要邀请码。')}`)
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
    let friendlyMessage = '注册失败，请稍后重试。'
    const msg = error.message?.toLowerCase() || ''
    if (msg.includes('user already registered') || msg.includes('already exists')) {
      friendlyMessage = '该邮箱已注册，请直接登录。'
    } else if (msg.includes('password should be at least')) {
      friendlyMessage = '密码长度不足，请输入至少 6 位密码。'
    } else if (msg.includes('invalid invite code') || msg.includes('invite')) {
      friendlyMessage = '邀请码无效或已被使用，请核对后重试。'
    } else if (error.message) {
      friendlyMessage = error.message
    }
    redirect(`/login?error=${encodeURIComponent(friendlyMessage)}`)
  }

  // 若需要邮箱验证导致即时 session 为空
  if (!data.session) {
    redirect(`/login?message=${encodeURIComponent('注册成功！若开启了邮箱验证请查收邮件，或直接输入账号登录。')}`)
  }

  revalidatePath('/', 'layout')
  redirect('/stories')
}
