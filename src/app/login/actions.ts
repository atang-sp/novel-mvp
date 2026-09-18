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

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
  })

  if (error) {
    console.error('[auth.signup]', error.message, { code: error.code, status: error.status })
    redirect(`/login?error=${encodeURIComponent(error.message)}`)
  }

  if (!data.session) {
    redirect(`/login?message=${encodeURIComponent('请检查邮箱中的确认链接，确认后再登录。')}`)
  }

  revalidatePath('/', 'layout')
  redirect('/stories')
}
