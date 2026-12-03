import type { SupabaseClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

type DiagnosticsScope = { requestId: string; storyId: string; userId: string }
type EventMetadata = { httpStatus?: number; code?: string; outcome?: string; elapsedMs?: number }

function diagnosticArgs(scope: DiagnosticsScope, event: string, observedAt: string, metadata: EventMetadata) {
  return {
    p_request_id: scope.requestId,
    p_story_id: scope.storyId,
    p_user_id: scope.userId,
    p_event: event,
    p_observed_at: observedAt,
    p_http_status: metadata.httpStatus ?? null,
    p_code: metadata.code ?? null,
    p_outcome: metadata.outcome ?? null,
    p_elapsed_ms: metadata.elapsedMs ?? null,
  }
}

export async function recordGenerationDiagnostic(scope: DiagnosticsScope, event: string, observedAt: string, metadata: EventMetadata = {}) {
  try {
    const query = getSupabaseAdmin().rpc('record_generation_diagnostic', diagnosticArgs(scope, event, observedAt, metadata))
    const { data, error } = await (typeof query.abortSignal === 'function' ? query.abortSignal(AbortSignal.timeout(1500)) : query)
    if (error) throw error
    if (data === false) return 'unassociated'
    console.info('[generation.diagnostic]', { ...scope, event, observedAt, ...metadata })
    return 'recorded'
  } catch (error) {
    console.error('[generation.diagnostic.write_failed]', { ...scope, event, observedAt, ...metadata,
      dbCode: (error as { code?: string } | undefined)?.code })
    return 'unavailable'
  }
}

export function generationRejection(requestId: string | undefined, code: string, status: number, extra?: object) {
  return Response.json({ error: code, requestId, ...extra }, { status })
}

export function reservationRejection(message: string): [string, number] {
  const normalized = message.toLowerCase()
  if (normalized.includes('already running')) return ['GENERATION_IN_PROGRESS', 409]
  if (normalized.includes('insufficient')) return ['INSUFFICIENT_CREDITS', 402]
  if (normalized.includes('adult terms')) return ['TERMS_ACCEPTANCE_REQUIRED', 403]
  if (normalized.includes('wallet')) return ['ACCOUNT_NOT_INITIALIZED', 409]
  return ['RESERVATION_FAILED', 400]
}

export function generationDiagnostics(scope: DiagnosticsScope, mode: string, startedAt: number) {
  const pending: Promise<unknown>[] = []
  const record = (event: string, metadata: EventMetadata = {}) => {
    pending.push(recordGenerationDiagnostic(scope, event, new Date().toISOString(), metadata))
  }
  record('server_received', { outcome: mode })
  const flush = async () => { await Promise.all(pending) }
  return {
    firstProse: () => record('first_prose', { elapsedMs: Math.max(0, Date.now() - startedAt) }),
    modelEnd: (outcome: string) => record('model_end', { outcome }),
    settle: async (admin: SupabaseClient, hadOutput: boolean, reason: string) => {
      try {
        const { data, error } = await admin.rpc('settle_generation', {
          p_request_id: scope.requestId, p_had_output: hadOutput, p_error_code: reason,
        })
        record('settlement', { outcome: error ? 'write_failed' : data ?? 'unknown', code: error?.code })
        if (error || data === 'refund_pending' || data === 'running') {
          console.error('[credits.settle.pending]', { requestId: scope.requestId, reason, code: error?.code ?? data })
        }
      } catch {
        record('settlement', { outcome: 'write_failed' })
        console.error('[credits.settle.pending]', { requestId: scope.requestId, reason })
      }
    },
    reject: async (code: string, status: number, extra?: object) => {
      record('preflight_rejected', { code, httpStatus: status })
      await flush()
      return generationRejection(scope.requestId, code, status, extra)
    },
    flush,
  }
}
