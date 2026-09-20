/**
 * Discourse SSO 登录接口（纯 Next.js 原生实现）
 *
 * 流程：
 * GET /api/auth/discourse-sso          → 生成 nonce，重定向到 Discourse 授权
 * GET /api/auth/discourse-sso/callback → 验证签名，解析用户，静默建号并登录
 */

import { NextResponse } from 'next/server'
import crypto from 'crypto'
import { createClient } from '@supabase/supabase-js'

const DISCOURSE_URL = 'https://atang-sp.run.place'
const SSO_SECRET = process.env.DISCOURSE_SSO_SECRET!

/** 用 HMAC-SHA256 对 payload 签名 */
function hmacSha256(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex')
}

/** 为用户生成一个确定性的强密码（基于 user_id + secret，每次相同） */
function deterministicPassword(userId: string): string {
  return crypto
    .createHmac('sha256', SSO_SECRET)
    .update(`discourse-sso-user-${userId}`)
    .digest('base64')
    .slice(0, 32)
}

// ─── 去程：发起 Discourse SSO 授权 ────────────────────────────────────────────

export async function GET(request: Request) {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
  const returnPath = new URL(request.url).searchParams.get('next') ?? '/stories'

  // 生成随机 nonce，存到 cookie 里用于回来时验证
  const nonce = crypto.randomBytes(16).toString('hex')
  const returnSsoUrl = `${siteUrl}/api/auth/discourse-sso/callback?next=${encodeURIComponent(returnPath)}`

  const rawPayload = `nonce=${nonce}&return_sso_url=${returnSsoUrl}`
  const b64Payload = Buffer.from(rawPayload).toString('base64')
  const sig = hmacSha256(b64Payload, SSO_SECRET)

  const discourseUrl = `${DISCOURSE_URL}/session/sso_provider?sso=${encodeURIComponent(b64Payload)}&sig=${sig}`

  const res = NextResponse.redirect(discourseUrl)
  // 把 nonce 存入 cookie，回调时校验防重放
  res.cookies.set('discourse_sso_nonce', nonce, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    maxAge: 60 * 10, // 10 分钟有效
    path: '/',
    sameSite: 'lax',
  })

  return res
}
