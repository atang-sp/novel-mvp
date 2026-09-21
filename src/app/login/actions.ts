'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { safeInternalPath } from '@/lib/request-security'

export async function login(formData: FormData) {
  const supabase = await createClient()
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
  redirect(safeInternalPath(String(formData.get('next') || '/stories')))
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
    redirect(`/login?error=${encodeURIComponent(error.message)}`)
  }

  // 若需要邮箱验证导致即时 session 为空
  if (!data.session) {
    redirect(`/login?message=${encodeURIComponent('注册成功！若开启了邮箱验证请查收邮件，或直接输入账号登录。')}`)
  }

  revalidatePath('/', 'layout')
  redirect('/stories')
}
