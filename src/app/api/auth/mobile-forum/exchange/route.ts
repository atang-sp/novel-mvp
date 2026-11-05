import { createClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { digest, privateJson, validFlowId, validProof } from '@/lib/mobile-forum'
import { keyedHash, requestIp } from '@/lib/request-security'

export async function POST(request: Request) {
  const admin = getSupabaseAdmin()
  const rate = await admin.rpc('check_rate_limit', { p_scope: 'mobile-sso:exchange', p_subject_hash: keyedHash(requestIp(request)), p_window_seconds: 60, p_limit: 20 })
  if (rate.error || !rate.data) return privateJson({ error: 'RATE_LIMITED' }, rate.error ? 503 : 429)
  const body = await request.json().catch(() => null)
  if (!validFlowId(body?.id) || !validProof(body?.verifier) || !validProof(body?.code)) return privateJson({ error: 'INVALID_REQUEST' }, 400)
  const challenge = digest(body.verifier), codeHash = digest(body.code)
  const { data: flow, error } = await admin.from('mobile_forum_flows').select('*').eq('id', body.id).eq('challenge', challenge).eq('code_hash', codeHash).is('consumed_at', null).gt('expires_at', new Date().toISOString()).maybeSingle()
  if (error || !flow) return privateJson({ error: 'AUTH_EXPIRED' }, 400)
  if (flow.binding_email) {
    if (body.action !== 'bind') return privateJson({ bindingRequired: true, username: flow.username })
    const bearer = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
    if (!bearer) return privateJson({ error: 'UNAUTHORIZED' }, 401)
    const { data: { user }, error: authError } = await admin.auth.getUser(bearer)
    if (authError || !user?.email_confirmed_at || user.email?.toLowerCase() !== flow.binding_email) return privateJson({ error: 'ACCOUNT_MISMATCH' }, 403)
    const bound = await admin.rpc('consume_mobile_forum_binding', { p_id: flow.id, p_challenge: challenge, p_code_hash: codeHash, p_user_id: user.id })
    if (bound.error || !bound.data) return privateJson({ error: 'BINDING_FAILED' }, 409)
    return privateJson({ bound: true })
  }
  // Claim atomically before minting any credential. Failures require a fresh authorization.
  const claim = await admin.from('mobile_forum_flows').update({ consumed_at: new Date().toISOString() }).eq('id', flow.id).is('consumed_at', null).gt('expires_at', new Date().toISOString()).select('id').maybeSingle()
  if (claim.error || !claim.data || !flow.user_id) return privateJson({ error: 'AUTH_EXPIRED' }, 400)
  const { data: owner, error: ownerError } = await admin.auth.admin.getUserById(flow.user_id)
  if (ownerError || !owner.user?.email) return privateJson({ error: 'UNAVAILABLE' }, 503)
  const link = await admin.auth.admin.generateLink({ type: 'magiclink', email: owner.user.email })
  if (link.error || !link.data.properties?.hashed_token) return privateJson({ error: 'UNAVAILABLE' }, 503)
  const client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false, autoRefreshToken: false } })
  const verified = await client.auth.verifyOtp({ type: 'magiclink', token_hash: link.data.properties.hashed_token })
  if (verified.error || !verified.data.session || verified.data.user?.id !== flow.user_id) return privateJson({ error: 'UNAVAILABLE' }, 503)
  return privateJson({ session: { access_token: verified.data.session.access_token, refresh_token: verified.data.session.refresh_token } })
}
