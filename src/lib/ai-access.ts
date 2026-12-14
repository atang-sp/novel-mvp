import { getSupabaseAdmin } from '@/lib/supabase-admin'

export const AI_TERMS_VERSION = '2026-09-21'

export type AiAccessEndpoint =
  | 'generate'
  | 'evaluate'
  | 'refine'
  | 'gacha'
  | 'rewrite-selection'
  | 'suggest-plot'
  | 'revision-impact'
  | 'story-revision-scan'
  | 'story-revision-suggest'
  | 'enhance-instruction'

export type AiAccessError =
  | 'INVITE_REQUIRED'
  | 'TERMS_ACCEPTANCE_REQUIRED'
  | 'RATE_LIMITED'
  | 'AI_BUDGET_EXHAUSTED'
  | 'AI_ACCESS_UNAVAILABLE'

export type AiAccessResult =
  | { ok: true }
  | { ok: false; status: 403 | 429 | 503; error: AiAccessError; stage?: string }

function envLimit(name: string, fallback: number): number {
  const parsed = Number.parseInt(process.env[name] || '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function reasonText(reason: unknown): string {
  if (reason instanceof Error) return reason.message
  if (reason && typeof reason === 'object' && 'message' in reason) return String(reason.message)
  return String(reason ?? 'invalid RPC response')
}

function unavailable(endpoint: AiAccessEndpoint, stage: string, reason: unknown): AiAccessResult {
  console.error('[ai.access.unavailable]', { endpoint, stage, reason: reasonText(reason) })
  return { ok: false, status: 503, error: 'AI_ACCESS_UNAVAILABLE', stage }
}

/**
 * Single entry point for every AI route. Permission is decided by account
 * activation and adult terms; budgets are enforced by an aggregate per-user
 * daily request cap, a global daily request cap, and an optional global token
 * fuse measured from generation diagnostics.
 */
export async function checkAiAccess(userId: string, endpoint: AiAccessEndpoint): Promise<AiAccessResult> {
  let stage = 'admin'
  let admin: ReturnType<typeof getSupabaseAdmin>
  try {
    admin = getSupabaseAdmin()
  } catch (error) {
    return unavailable(endpoint, stage, error)
  }

  try {
    stage = 'access_checks'
    const checks = await Promise.allSettled([
      admin.rpc('ai_account_activated', { p_user_id: userId }),
      admin.rpc('ai_terms_accepted', { p_user_id: userId, p_terms_version: AI_TERMS_VERSION }),
      admin.rpc('check_rate_limit', {
        p_scope: 'ai:user:day',
        p_subject_hash: userId,
        p_window_seconds: 86400,
        p_limit: envLimit('AI_USER_DAILY_REQUESTS', 400),
      }),
      admin.rpc('check_rate_limit', {
        p_scope: 'ai:global:day',
        p_subject_hash: 'global',
        p_window_seconds: 86400,
        p_limit: envLimit('AI_GLOBAL_DAILY_REQUESTS', 10000),
      }),
    ])
    const stages = ['activation', 'terms', 'user_daily', 'global_daily']
    const verified: boolean[] = []
    for (const [index, check] of checks.entries()) {
      if (check.status === 'rejected') return unavailable(endpoint, stages[index], check.reason)
      if (check.value?.error || typeof check.value?.data !== 'boolean') {
        return unavailable(endpoint, stages[index], check.value?.error || 'invalid RPC response')
      }
      verified.push(check.value.data)
    }
    const [activated, terms, userDay, globalDay] = verified
    if (!activated) return { ok: false, status: 403, error: 'INVITE_REQUIRED' }
    if (!terms) return { ok: false, status: 403, error: 'TERMS_ACCEPTANCE_REQUIRED' }
    if (!userDay || !globalDay) return { ok: false, status: 429, error: 'RATE_LIMITED' }

    const tokenBudget = envLimit('AI_GLOBAL_DAILY_TOKEN_BUDGET', 0)
    if (tokenBudget > 0) {
      stage = 'token_usage'
      const usage = await admin.rpc('ai_token_usage_since', { p_hours: 24 })
      if (usage.error || usage.data === null || usage.data === undefined) {
        return unavailable(endpoint, stage, usage.error || 'invalid token usage response')
      }
      const used = Number(usage.data)
      if (!Number.isFinite(used) || used < 0) return unavailable(endpoint, stage, 'invalid token usage value')
      if (used >= tokenBudget) return { ok: false, status: 503, error: 'AI_BUDGET_EXHAUSTED' }
    }

    return { ok: true }
  } catch (error) {
    return unavailable(endpoint, stage, error)
  }
}
