import crypto from 'crypto'
import { finishMobileForum, mobileReturn } from '@/lib/mobile-forum'
import { createServerClient } from '@supabase/ssr'
import { type NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isDiscourseSsoEnabled, keyedHash, requestIp, safeInternalPath } from '@/lib/request-security'
import { decodeDiscoursePayload, findDiscourseEmailOwner, verifyDiscourseSignature } from '@/lib/discourse-sso'
import { logAppError } from '@/lib/app-error-log'

function logStatus(requestId: string, status: string, userId?: string, error?: unknown) {
  if (error || status.endsWith('_failed') || status === 'config_missing' || status === 'mapped_user_missing' || status === 'new_user_compensated') {
    void logAppError({
      requestId,
      source: 'discourse_sso',
      route: '/api/auth/discourse-sso/callback',
      level: error ? 'error' : 'warn',
      errorCode: `SSO_${status.toUpperCase()}`,
      userId,
      error,
    })
  } else {
    console.info('[discourse.sso]', { requestId, status, ...(userId ? { userId } : {}) })
  }
}

export async function GET(request: NextRequest) {
  const requestId = crypto.randomUUID()
  const appUrl = process.env.APP_URL || new URL(request.url).origin
  let mobileId: string | undefined
  const fail = (code: string, status = 400, cause?: unknown) => {
    logStatus(requestId, code, undefined, cause)
    const destination = mobileId ? new URL(mobileReturn) : new URL(`/login?error=${encodeURIComponent('论坛登录验证失败，请重试。')}`, appUrl)
    if (mobileId) { destination.searchParams.set('state', mobileId); destination.searchParams.set('error', 'AUTH_FAILED') }
    const response = NextResponse.redirect(destination, { status: status >= 500 ? 307 : 302 })
    response.headers.set('Cache-Control', 'no-store'); response.headers.set('Referrer-Policy', 'no-referrer'); response.headers.set('X-Request-Id', requestId)
    response.cookies.delete('discourse_sso_nonce'); response.cookies.delete('discourse_sso_next')
    return response
  }
  if (!isDiscourseSsoEnabled()) return new Response('论坛登录维护中，请使用邮箱登录。', { status: 503 })
  const secret = process.env.DISCOURSE_SSO_SECRET
  if (!secret) return fail('config_missing', 503)
  const admin = getSupabaseAdmin()
  const ipHash = keyedHash(requestIp(request))
  if (!ipHash) return fail('config_missing', 503)
  const rate = await admin.rpc('check_rate_limit', { p_scope: 'sso:callback', p_subject_hash: ipHash, p_window_seconds: 60, p_limit: 10 })
  if (rate.error || !rate.data) return fail(rate.error ? 'rate_limit_error' : 'rate_limited', rate.error ? 503 : 429)

  const sso = request.nextUrl.searchParams.get('sso')
  const sig = request.nextUrl.searchParams.get('sig')
  const nonceCookie = request.cookies.get('discourse_sso_nonce')?.value
  if (nonceCookie) {
    const mobileResult = await admin.from('mobile_forum_flows').select('id').eq('nonce_hash', crypto.createHash('sha256').update(nonceCookie).digest('hex')).maybeSingle()
    if (mobileResult.error) return fail('mobile_flow_lookup_failed', 503, mobileResult.error)
    mobileId = mobileResult.data?.id
  }
  if (!sso || !sig || !nonceCookie || !verifyDiscourseSignature(sso, sig, secret)) return fail('invalid_signature')
  const values = decodeDiscoursePayload(sso)
  if (!values) return fail('invalid_payload')
  const nonce = values.get('nonce')
  const externalId = values.get('external_id')
  const email = values.get('email')?.trim().toLowerCase()
  const username = values.get('username') || values.get('name')
  if (!nonce || nonce !== nonceCookie || !externalId || !email || !username) return fail('nonce_or_identity_invalid')

  const nonceHash = crypto.createHash('sha256').update(nonce).digest('hex')
  const consumedAt = new Date().toISOString()
  const { data: consumedNonce, error: nonceError } = await admin.from('sso_nonces')
    .update({ consumed_at: consumedAt })
    .eq('nonce_hash', nonceHash)
    .eq('provider', 'discourse')
    .is('consumed_at', null)
    .gt('expires_at', consumedAt)
    .select('nonce_hash')
    .maybeSingle()
  if (nonceError) return fail('nonce_consume_failed', 500, nonceError)
  if (!consumedNonce) return fail('nonce_expired_or_replayed')

  const next = safeInternalPath(request.cookies.get('discourse_sso_next')?.value || null)
  const { data: mapping, error: mappingError } = await admin.from('external_identities').select('user_id').eq('provider', 'discourse').eq('external_id', externalId).maybeSingle()
  if (mappingError) return fail('mapping_lookup_failed', 500, mappingError)
  let userId = mapping?.user_id as string | undefined
  let createdUser = false

  if (!userId) {
    let emailOwner: { id: string } | null
    try { emailOwner = await findDiscourseEmailOwner(options => admin.auth.admin.listUsers(options), email) }
    catch (lookupError) { return fail('user_lookup_failed', 500, lookupError) }
    if (emailOwner) {
      if (mobileId) return finishMobileForum(mobileId, { binding_email: email, external_id: externalId, username })
      const bindToken = crypto.randomBytes(32).toString('base64url')
      const tokenHash = crypto.createHash('sha256').update(bindToken).digest('hex')
      const { error } = await admin.from('identity_binding_intents').upsert({
        provider: 'discourse', external_id: externalId, email, username, token_hash: tokenHash,
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(), consumed_at: null,
      }, { onConflict: 'provider,external_id' })
      if (error) return fail('binding_intent_failed', 500, error)
      const response = NextResponse.redirect(new URL('/account/connect', appUrl))
      response.cookies.set('discourse_bind_token', bindToken, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 600 })
      response.cookies.delete('discourse_sso_nonce'); response.cookies.delete('discourse_sso_next')
      logStatus(requestId, 'binding_required', emailOwner.id)
      return response
    }

    const provisioningCode = crypto.randomBytes(32).toString('hex').toUpperCase()
    const provisioning = await admin.from('invitation_codes').insert({
      code: provisioningCode,
      initial_credits: 0,
      max_uses: 1,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    })
    if (provisioning.error) return fail('user_provisioning_failed', 500, provisioning.error)
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email, email_confirm: true,
      app_metadata: { account_source: 'discourse' },
      user_metadata: { discourse_username: username, invite_code: provisioningCode },
    })
    if (createError || !created.user) {
      await admin.from('invitation_codes').delete().eq('code', provisioningCode)
      return fail('user_creation_failed', 500, createError)
    }
    userId = created.user.id; createdUser = true
    const provisioningUpdate = await admin.from('invitation_codes')
      .update({ created_by: userId, disabled_at: new Date().toISOString() })
      .eq('code', provisioningCode)
    const identity = await admin.from('external_identities').insert({ provider: 'discourse', external_id: externalId, user_id: userId, username })
    const grant = identity.error || provisioningUpdate.error ? null : await admin.rpc('service_grant_credit', { p_user_id: userId, p_amount: 20, p_source: 'sso_grant', p_reference_key: `discourse:${externalId}` })
    if (provisioningUpdate.error || identity.error || grant?.error) {
      await admin.auth.admin.deleteUser(userId)
      await admin.from('invitation_codes').delete().eq('code', provisioningCode)
      return fail('new_user_compensated', 500, provisioningUpdate.error || identity.error || grant?.error)
    }
  }

  if (mobileId) return finishMobileForum(mobileId, { user_id: userId })
  const { data: userResult, error: userError } = await admin.auth.admin.getUserById(userId)
  const accountEmail = userResult.user?.email
  if (userError || !accountEmail) {
    if (createdUser) await admin.auth.admin.deleteUser(userId)
    return fail('mapped_user_missing', 500, userError)
  }
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email: accountEmail })
  if (linkError || !link.properties.hashed_token) return fail('session_link_failed', 500, linkError)
  const response = NextResponse.redirect(new URL(next, appUrl))
  const sessionClient = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: cookies => cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options)),
    },
  })
  const { error: verifyError } = await sessionClient.auth.verifyOtp({ type: 'magiclink', token_hash: link.properties.hashed_token })
  if (verifyError) return fail('session_creation_failed', 500, verifyError)
  response.cookies.delete('discourse_sso_nonce'); response.cookies.delete('discourse_sso_next')
  logStatus(requestId, 'success', userId)
  return response
}
