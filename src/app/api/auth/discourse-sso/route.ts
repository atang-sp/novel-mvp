import crypto from 'crypto'
import { validFlowId } from '@/lib/mobile-forum'
import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isDiscourseSsoEnabled, keyedHash, requestIp, safeInternalPath } from '@/lib/request-security'
import { signDiscoursePayload } from '@/lib/discourse-sso'

export async function GET(request: Request) {
  if (!isDiscourseSsoEnabled()) return new Response('论坛登录维护中，请使用邮箱登录。', { status: 503 })
  const appUrl = process.env.APP_URL
  const secret = process.env.DISCOURSE_SSO_SECRET
  const discourseUrl = process.env.DISCOURSE_URL
  if (!appUrl || !secret || !discourseUrl) return new Response('论坛登录配置不完整。', { status: 503 })
  const admin = getSupabaseAdmin()
  const subject = keyedHash(requestIp(request))
  if (!subject) return new Response('论坛登录配置不完整。', { status: 503 })
  const { data: allowed, error } = await admin.rpc('check_rate_limit', { p_scope: 'sso:start', p_subject_hash: subject, p_window_seconds: 60, p_limit: 10 })
  if (error) return new Response('限流服务暂不可用。', { status: 503 })
  if (!allowed) return new Response('请求过于频繁。', { status: 429 })

  const nonce = crypto.randomBytes(32).toString('hex')
  const nonceHash = crypto.createHash('sha256').update(nonce).digest('hex')
  const mobile = new URL(request.url).searchParams.get('mobile')
  if (mobile !== null) {
    if (!validFlowId(mobile)) return new Response('Invalid request', { status: 400 })
    const flow = await admin.from('mobile_forum_flows').update({ nonce_hash: nonceHash }).eq('id', mobile).is('nonce_hash', null).is('consumed_at', null).gt('expires_at', new Date().toISOString()).select('id').maybeSingle()
    if (flow.error || !flow.data) return new Response('Authorization expired; return to app and retry.', { status: 400 })
  }
  const { error: nonceError } = await admin.from('sso_nonces').insert({
    nonce_hash: nonceHash,
    provider: 'discourse',
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  })
  if (nonceError) return new Response('论坛登录暂不可用。', { status: 503 })
  const returnUrl = new URL('/api/auth/discourse-sso/callback', appUrl).toString()
  const payload = Buffer.from(new URLSearchParams({ nonce, return_sso_url: returnUrl }).toString()).toString('base64')
  const sig = signDiscoursePayload(payload, secret)
  const target = new URL('/session/sso_provider', discourseUrl)
  target.searchParams.set('sso', payload)
  target.searchParams.set('sig', sig)
  const response = NextResponse.redirect(target)
  const secure = process.env.NODE_ENV === 'production'
  response.cookies.set('discourse_sso_nonce', nonce, { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: 600 })
  response.cookies.set('discourse_sso_next', safeInternalPath(new URL(request.url).searchParams.get('next')), { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: 600 })
  return response
}
