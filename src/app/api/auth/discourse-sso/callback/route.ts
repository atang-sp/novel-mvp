/**
 * Discourse SSO 回调接口
 *
 * Discourse 授权后会带着 sso + sig 参数重定向回这里。
 * 这里负责：
 *   1. 验证签名防篡改
 *   2. 解析用户信息（email、username、外部 ID）
 *   3. 用 Admin API 查找或创建 Supabase 用户（免邮件验证）
 *   4. 生成 magic link，下发登录 cookie
 *   5. 首次登录时查询 Discourse 积分并初始化余额
 */

import { NextResponse, type NextRequest } from 'next/server'
import crypto from 'crypto'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'

const DISCOURSE_URL = 'https://atang-sp.run.place'
const SSO_SECRET = process.env.DISCOURSE_SSO_SECRET!
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!
const DISCOURSE_API_KEY = process.env.DISCOURSE_API_KEY!

/** 用 HMAC-SHA256 对 payload 签名 */
function hmacSha256(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex')
}

/** 为用户生成确定性强密码（避免 Supabase 需要密码的问题） */
function deterministicPassword(externalId: string): string {
  return crypto
    .createHmac('sha256', SSO_SECRET)
    .update(`discourse-sso-user-${externalId}`)
    .digest('base64')
    .slice(0, 32) + 'Aa1!'  // 满足复杂度要求
}

/** 从 Discourse API 查询用户积分 */
async function getDiscourseScore(username: string): Promise<number> {
  if (!DISCOURSE_API_KEY) return 0
  try {
    const res = await fetch(
      `${DISCOURSE_URL}/u/${encodeURIComponent(username)}.json`,
      {
        headers: {
          'Api-Key': DISCOURSE_API_KEY,
          'Api-Username': 'system',
          'Accept': 'application/json',
        },
      }
    )
    if (!res.ok) return 0
    const data = await res.json()
    return data?.user?.community_level?.score || 0
  } catch {
    return 0
  }
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const sso = searchParams.get('sso')
  const sig = searchParams.get('sig')
  const next = searchParams.get('next') ?? '/stories'
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'

  // ── 1. 基本参数校验 ────────────────────────────────────────────────────────
  if (!sso || !sig) {
    return NextResponse.redirect(`${siteUrl}/login?error=missing_sso_params`)
  }

  // ── 2. 验证 HMAC 签名 ──────────────────────────────────────────────────────
  const expectedSig = hmacSha256(sso, SSO_SECRET)
  if (
    !crypto.timingSafeEqual(
      Buffer.from(sig, 'hex'),
      Buffer.from(expectedSig, 'hex')
    )
  ) {
    console.error('[Discourse SSO] 签名验证失败')
    return NextResponse.redirect(`${siteUrl}/login?error=invalid_signature`)
  }

  // ── 3. 解码 payload，提取用户信息 ──────────────────────────────────────────
  const decoded = Buffer.from(sso, 'base64').toString('utf-8')
  const params = new URLSearchParams(decoded)

  const externalId = params.get('external_id')!
  const email = params.get('email')!
  const username = params.get('username') || params.get('name') || email.split('@')[0]
  const name = params.get('name') || username
  const avatarUrl = params.get('avatar_url') || null
  const isAdmin = params.get('admin') === 'true'

  if (!email || !externalId) {
    return NextResponse.redirect(`${siteUrl}/login?error=missing_user_info`)
  }

  console.log(`[Discourse SSO] 用户登录: ${username} (${email}), externalId: ${externalId}`)

  // ── 4. 用 Admin (service_role) 客户端操作 ──────────────────────────────────
  const adminSupabase = createSupabaseClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  // 先查是否已存在该用户（用 email 匹配）
  const { data: listData } = await adminSupabase.auth.admin.listUsers()
  const existingUser = listData?.users?.find(u => u.email === email)

  let userId: string
  const password = deterministicPassword(externalId)
  let redirectUrl = `${siteUrl}${next}`

  if (existingUser) {
    userId = existingUser.id
    console.log(`[Discourse SSO] 已有用户: ${userId}`)
    // 同步确保密码与 deterministicPassword 一致，以便后续静默登录
    await adminSupabase.auth.admin.updateUserById(userId, {
      password,
      user_metadata: {
        discourse_username: username,
        discourse_external_id: externalId,
        full_name: name,
        avatar_url: avatarUrl,
        is_discourse_admin: isAdmin,
      },
    })
  } else {
    // ── 5. 首次登录：静默创建用户（无需发邮件） ────────────────────────────
    console.log(`[Discourse SSO] 新用户，创建中: ${email}`)

    const { data: created, error: createError } = await adminSupabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,  // 直接标记为已验证，无需邮件确认
      user_metadata: {
        discourse_username: username,
        discourse_external_id: externalId,
        full_name: name,
        avatar_url: avatarUrl,
        is_discourse_admin: isAdmin,
      },
    })

    if (createError || !created?.user) {
      console.error('[Discourse SSO] 创建用户失败:', createError)
      return NextResponse.redirect(`${siteUrl}/login?error=user_creation_failed`)
    }

    userId = created.user.id

    // ── 6. 查询 Discourse 积分，初始化余额 ────────────────────────────────
    const forumScore = await getDiscourseScore(username)
    const baseCredits = 20
    const bonusCredits = Math.floor(forumScore / 10)
    const totalCredits = baseCredits + bonusCredits

    console.log(`[Discourse SSO] 初始化用户 ${userId}: 积分=${forumScore}, 额度=${totalCredits}`)

    const { error: balanceError } = await adminSupabase
      .from('user_balances')
      .upsert(
        { user_id: userId, credits: totalCredits, total_consumed: 0 },
        { onConflict: 'user_id' }
      )

    if (balanceError) {
      console.error('[Discourse SSO] 初始化余额失败:', balanceError)
    }

    // 注入 Welcome 参数供前端读取展示礼包弹窗
    const urlObj = new URL(redirectUrl, siteUrl)
    urlObj.searchParams.set('welcome', 'true')
    urlObj.searchParams.set('username', username)
    urlObj.searchParams.set('forumScore', forumScore.toString())
    urlObj.searchParams.set('bonusCredits', bonusCredits.toString())
    urlObj.searchParams.set('baseCredits', baseCredits.toString())
    urlObj.searchParams.set('totalCredits', totalCredits.toString())
    redirectUrl = urlObj.toString()
  }

  // ── 7. 静默登录并直接将 Session Cookies 注入重定向 Response ────────────────
  const response = NextResponse.redirect(redirectUrl)

  const supabase = createServerClient(
    SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options)
          })
        },
      },
    }
  )

  const { error: signInError } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (signInError) {
    console.error('[Discourse SSO] 静默登录失败:', signInError)
    return NextResponse.redirect(`${siteUrl}/login?error=signin_failed`)
  }

  console.log(`[Discourse SSO] ✅ 登录成功，下发凭证并跳转至: ${next}`)
  return response
}
