import crypto from 'crypto'
import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export const mobileReturn = 'novel-mvp://forum-return'
export const digest = (value: string) => crypto.createHash('sha256').update(value).digest('hex')
export const validProof = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
export const validFlowId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value)
export function privateJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
}
export async function finishMobileForum(id: string, result: { user_id: string } | { binding_email: string; external_id: string; username: string }) {
  const code = crypto.randomBytes(32).toString('hex')
  const { data, error } = await getSupabaseAdmin().from('mobile_forum_flows').update({
    ...result, code_hash: digest(code), expires_at: new Date(Date.now() + 120000).toISOString(),
  }).eq('id', id).is('code_hash', null).is('consumed_at', null).gt('expires_at', new Date().toISOString()).select('id').maybeSingle()
  if (error || !data) return privateJson({ error: 'AUTH_EXPIRED' }, 400)
  const target = new URL(mobileReturn)
  target.searchParams.set('state', id); target.searchParams.set('code', code)
  const response = NextResponse.redirect(target, 302)
  response.headers.set('Cache-Control', 'no-store'); response.headers.set('Referrer-Policy', 'no-referrer')
  response.cookies.delete('discourse_sso_nonce'); response.cookies.delete('discourse_sso_next')
  return response
}
