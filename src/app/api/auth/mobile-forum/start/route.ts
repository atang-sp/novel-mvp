import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isDiscourseSsoEnabled, keyedHash, requestIp } from '@/lib/request-security'
import { privateJson, validProof } from '@/lib/mobile-forum'

export async function POST(request: Request) {
  if (!isDiscourseSsoEnabled() || !process.env.APP_URL) return privateJson({ error: 'UNAVAILABLE' }, 503)
  const admin = getSupabaseAdmin()
  const ipHash = keyedHash(requestIp(request))
  if (!ipHash) return privateJson({ error: 'UNAVAILABLE' }, 503)
  const rate = await admin.rpc('check_rate_limit', { p_scope: 'mobile-sso:start', p_subject_hash: ipHash, p_window_seconds: 60, p_limit: 10 })
  if (rate.error || !rate.data) return privateJson({ error: 'RATE_LIMITED' }, rate.error ? 503 : 429)
  const body = await request.json().catch(() => null)
  if (!validProof(body?.challenge)) return privateJson({ error: 'INVALID_REQUEST' }, 400)
  const { data, error } = await admin.from('mobile_forum_flows').insert({ challenge: body.challenge }).select('id').single()
  if (error || !data) return privateJson({ error: 'UNAVAILABLE' }, 503)
  const url = new URL('/api/auth/discourse-sso', process.env.APP_URL)
  url.searchParams.set('mobile', data.id)
  return privateJson({ id: data.id, url: url.toString() })
}
