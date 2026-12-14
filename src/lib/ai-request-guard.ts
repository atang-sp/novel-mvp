import { randomUUID } from 'node:crypto'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { checkAiAccess, type AiAccessError } from '@/lib/ai-access'

type AiEndpoint = 'evaluate' | 'refine'
type GuardResult =
  | { ok: true; release: () => Promise<void> }
  | { ok: false; status: 403 | 429 | 503; stage?: string; error: AiAccessError | 'AI_CONCURRENCY_LIMITED' | 'RATE_LIMIT_UNAVAILABLE' }

export async function acquireAiRequestGuard(userId: string, endpoint: AiEndpoint): Promise<GuardResult> {
  const access = await checkAiAccess(userId, endpoint)
  if (!access.ok) return access
  let stage = 'guard_admin'
  let admin: ReturnType<typeof getSupabaseAdmin>
  try {
    admin = getSupabaseAdmin()
    stage = 'endpoint_limits'
    const [minute, day] = await Promise.all([
      admin.rpc('check_rate_limit', {
        p_scope: `${endpoint}:minute`, p_subject_hash: userId, p_window_seconds: 60, p_limit: 20,
      }),
      admin.rpc('check_rate_limit', {
        p_scope: `${endpoint}:day`, p_subject_hash: userId, p_window_seconds: 86400, p_limit: 200,
      }),
    ])
    if (minute.error || day.error || typeof minute.data !== 'boolean' || typeof day.data !== 'boolean') {
      console.error('[ai.guard.rate-limit]', minute.error?.message || day.error?.message || 'invalid RPC response')
      return { ok: false, status: 503, error: 'RATE_LIMIT_UNAVAILABLE', stage }
    }
    if (!minute.data || !day.data) return { ok: false, status: 429, error: 'RATE_LIMITED' }

    stage = 'lease'
    const leaseId = randomUUID()
    const { data, error } = await admin.rpc('acquire_ai_request_lease', {
      p_lease_id: leaseId,
      p_user_id: userId,
      p_endpoint: endpoint,
      p_ttl_seconds: endpoint === 'evaluate' ? 240 : 180,
    })
    if (error || typeof data !== 'boolean') {
      console.error('[ai.guard.concurrency]', error?.message || 'invalid RPC response')
      return { ok: false, status: 503, error: 'RATE_LIMIT_UNAVAILABLE', stage }
    }
    if (!data) return { ok: false, status: 429, error: 'AI_CONCURRENCY_LIMITED' }

    return {
      ok: true,
      release: async () => {
        try {
          const { error: releaseError } = await admin.rpc('release_ai_request_lease', { p_lease_id: leaseId })
          if (releaseError) console.error('[ai.guard.release]', releaseError.message)
        } catch (releaseError) {
          console.error('[ai.guard.release]', releaseError instanceof Error ? releaseError.message : 'unknown')
        }
      },
    }
  } catch (error) {
    console.error('[ai.guard.unavailable]', error instanceof Error ? error.message : 'unknown')
    return { ok: false, status: 503, error: 'RATE_LIMIT_UNAVAILABLE', stage }
  }
}
