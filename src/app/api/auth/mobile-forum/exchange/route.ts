import { createClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { digest, privateJson, validFlowId, validProof } from '@/lib/mobile-forum'
import { keyedHash, requestIp } from '@/lib/request-security'
import { resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'

export async function POST(request: Request) {
  const requestId = resolveRequestId(request)
  const respond = (data: unknown, status = 200) => withRequestId(privateJson(data, status), requestId)
  const admin = getSupabaseAdmin()
  const ipHash = keyedHash(requestIp(request))
  if (!ipHash) return respond({ error: 'UNAVAILABLE' }, 503)
  const rate = await admin.rpc('check_rate_limit', { p_scope: 'mobile-sso:exchange', p_subject_hash: ipHash, p_window_seconds: 60, p_limit: 20 })
  if (rate.error || !rate.data) {
    await logAppError({ requestId, source: 'mobile_sso_exchange', route: '/api/auth/mobile-forum/exchange', level: rate.error ? 'error' : 'warn', errorCode: rate.error ? 'RATE_LIMIT_UNAVAILABLE' : 'RATE_LIMITED', httpStatus: rate.error ? 503 : 429, error: rate.error })
    return respond({ error: 'RATE_LIMITED' }, rate.error ? 503 : 429)
  }
  const body = await request.json().catch(() => null)
  if (!validFlowId(body?.id) || !validProof(body?.verifier) || !validProof(body?.code)) return respond({ error: 'INVALID_REQUEST' }, 400)
  const challenge = digest(body.verifier), codeHash = digest(body.code)
  const { data: flow, error } = await admin.from('mobile_forum_flows').select('*').eq('id', body.id).eq('challenge', challenge).eq('code_hash', codeHash).is('consumed_at', null).gt('expires_at', new Date().toISOString()).maybeSingle()
  if (error) {
    await logAppError({ requestId, source: 'mobile_sso_exchange', route: '/api/auth/mobile-forum/exchange', errorCode: 'AUTH_FLOW_READ_FAILED', httpStatus: 400, error })
  }
  if (error || !flow) return respond({ error: 'AUTH_EXPIRED' }, 400)
  if (flow.binding_email) {
    if (body.action !== 'bind') return respond({ bindingRequired: true, username: flow.username })
    const bearer = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
    if (!bearer) return respond({ error: 'UNAUTHORIZED' }, 401)
    const { data: { user }, error: authError } = await admin.auth.getUser(bearer)
    if (authError || !user?.email_confirmed_at || user.email?.toLowerCase() !== flow.binding_email) return respond({ error: 'ACCOUNT_MISMATCH' }, 403)
    const bound = await admin.rpc('consume_mobile_forum_binding', { p_id: flow.id, p_challenge: challenge, p_code_hash: codeHash, p_user_id: user.id })
    if (bound.error || !bound.data) {
      await logAppError({ requestId, source: 'mobile_sso_exchange', route: '/api/auth/mobile-forum/exchange', errorCode: 'BINDING_FAILED', httpStatus: 409, userId: user.id, error: bound.error })
      return respond({ error: 'BINDING_FAILED' }, 409)
    }
    return respond({ bound: true })
  }
  // Claim atomically before minting any credential. Failures require a fresh authorization.
  const claim = await admin.from('mobile_forum_flows').update({ consumed_at: new Date().toISOString() }).eq('id', flow.id).is('consumed_at', null).gt('expires_at', new Date().toISOString()).select('id').maybeSingle()
  if (claim.error) {
    await logAppError({ requestId, source: 'mobile_sso_exchange', route: '/api/auth/mobile-forum/exchange', errorCode: 'AUTH_CLAIM_FAILED', httpStatus: 400, userId: flow.user_id, error: claim.error })
  }
  if (claim.error || !claim.data || !flow.user_id) return respond({ error: 'AUTH_EXPIRED' }, 400)
  const { data: owner, error: ownerError } = await admin.auth.admin.getUserById(flow.user_id)
  if (ownerError || !owner.user?.email) {
    await logAppError({ requestId, source: 'mobile_sso_exchange', route: '/api/auth/mobile-forum/exchange', errorCode: 'SSO_OWNER_LOOKUP_FAILED', httpStatus: 503, userId: flow.user_id, error: ownerError })
    return respond({ error: 'UNAVAILABLE' }, 503)
  }
  const link = await admin.auth.admin.generateLink({ type: 'magiclink', email: owner.user.email })
  if (link.error || !link.data.properties?.hashed_token) {
    await logAppError({ requestId, source: 'mobile_sso_exchange', route: '/api/auth/mobile-forum/exchange', errorCode: 'SSO_LINK_FAILED', httpStatus: 503, userId: flow.user_id, error: link.error })
    return respond({ error: 'UNAVAILABLE' }, 503)
  }
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })
  const verified = await client.auth.verifyOtp({ type: 'magiclink', token_hash: link.data.properties.hashed_token })
  if (verified.error || !verified.data.session || verified.data.user?.id !== flow.user_id) {
    await logAppError({ requestId, source: 'mobile_sso_exchange', route: '/api/auth/mobile-forum/exchange', errorCode: 'SSO_OTP_VERIFY_FAILED', httpStatus: 503, userId: flow.user_id, error: verified.error })
    return respond({ error: 'UNAVAILABLE' }, 503)
  }
  return respond({ session: { access_token: verified.data.session.access_token, refresh_token: verified.data.session.refresh_token } })
}
