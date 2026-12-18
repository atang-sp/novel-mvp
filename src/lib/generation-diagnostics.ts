import type { SupabaseClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { logAppError } from '@/lib/app-error-log'

type DiagnosticsScope = { requestId: string; storyId: string; userId: string }
type EventMetadata = { httpStatus?: number; code?: string; outcome?: string; elapsedMs?: number }

type UsageTotals = { promptTokens: number | null; completionTokens: number | null; cachedTokens: number | null }

function usageTotals(usage: unknown): UsageTotals {
  const record = usage && typeof usage === 'object' ? usage as Record<string, unknown> : {}
  const details = record.inputTokenDetails && typeof record.inputTokenDetails === 'object'
    ? record.inputTokenDetails as Record<string, unknown>
    : undefined
  const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null
  return {
    promptTokens: count(record.inputTokens) ?? count(record.promptTokens),
    completionTokens: count(record.outputTokens) ?? count(record.completionTokens),
    cachedTokens: count(details?.cacheReadTokens) ?? count(record.cachedInputTokens),
  }
}

async function recordGenerationUsage(scope: DiagnosticsScope, model: string, usage: unknown) {
  const totals = usageTotals(usage)
  try {
    const query = getSupabaseAdmin().rpc('record_generation_usage', {
      p_request_id: scope.requestId, p_model: model,
      p_prompt_tokens: totals.promptTokens, p_completion_tokens: totals.completionTokens, p_cached_tokens: totals.cachedTokens,
    })
    const { data, error } = await (typeof query.abortSignal === 'function' ? query.abortSignal(AbortSignal.timeout(1500)) : query)
    if (error) throw error
    if (data === false) {
      console.warn('[generation.usage.unassociated]', { requestId: scope.requestId, model })
      return 'unassociated'
    }
    console.info('[generation.usage]', { requestId: scope.requestId, model, ...totals })
    return 'recorded'
  } catch (error) {
    console.error('[generation.usage.write_failed]', { requestId: scope.requestId, model,
      dbCode: (error as { code?: string } | undefined)?.code })
    return 'unavailable'
  }
}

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
    console.info('[generation.diagnostic]', { requestId: scope.requestId, event, observedAt, ...metadata })
    return 'recorded'
  } catch (error) {
    console.error('[generation.diagnostic.write_failed]', { requestId: scope.requestId, event, observedAt, ...metadata,
      dbCode: (error as { code?: string } | undefined)?.code })
    return 'unavailable'
  }
}

function generationRejection(requestId: string | undefined, code: string, status: number, extra?: object) {
  const headers = new Headers()
  if (requestId) headers.set('X-Request-Id', requestId)
  return Response.json({ error: code, requestId: requestId ?? null, ...extra }, { status, headers })
}

export async function unassociatedGenerationRejection(
  requestId: string | undefined,
  code: string,
  status: number,
  options: { route?: string; userId?: string | null; storyId?: string | null; error?: unknown; accessStage?: string } = {},
) {
  requestId ??= crypto.randomUUID()
  console.info('[generation.preflight.unassociated]', { requestId, code, httpStatus: status })
  await logAppError({
    requestId,
    source: 'generation_preflight',
    route: options.route ?? '/api/generate',
    level: status >= 500 || status === 408 || status === 429 ? 'error' : 'warn',
    errorCode: code,
    httpStatus: status,
    userId: options.userId ?? null,
    storyId: options.storyId ?? null,
    error: options.error,
    details: { accessStage: options.accessStage },
  })
  return generationRejection(requestId, code, status)
}

export function reservationRejection(message: string): [string, number] {
  const normalized = message.toLowerCase()
  if (normalized.includes('memory rebuild pending')) return ['CONTINUITY_CONTEXT_PENDING', 409]
  if (normalized.includes('generation cancelled')) return ['GENERATION_CANCELLED', 409]
  if (normalized.includes('already running')) return ['GENERATION_IN_PROGRESS', 409]
  if (normalized.includes('insufficient')) return ['INSUFFICIENT_CREDITS', 402]
  if (normalized.includes('adult terms')) return ['TERMS_ACCEPTANCE_REQUIRED', 403]
  if (normalized.includes('wallet')) return ['INVITE_REQUIRED', 403]
  if (normalized.includes('invalid reservation') || normalized.includes('request id conflict')) return ['RESERVATION_FAILED', 400]
  if (normalized.includes('authentication required')) return ['UNAUTHORIZED', 401]
  if (normalized.includes('story not found')) return ['STORY_NOT_FOUND', 404]
  return ['GENERATION_STATUS_UNAVAILABLE', 503]
}

export function generationDiagnostics(scope: DiagnosticsScope, mode: string, startedAt: number, timing?: import('./generation-timing').GenerationTiming) {
  const pending: Promise<unknown>[] = []
  const staged = mode.startsWith('stage')
  const route = staged ? '/api/generate/stage' : '/api/generate'
  const record = (event: string, metadata: EventMetadata = {}, observedAt = Date.now()) => {
    pending.push(recordGenerationDiagnostic(scope, event, new Date(observedAt).toISOString(), metadata))
  }
  record('server_received', { outcome: mode }, startedAt)
  const flush = async () => { await Promise.all(pending) }
  return {
    timing,
    report: (outcome: string) => timing?.report(scope.requestId, mode, outcome),
    firstProse: (ms?: number) => record('first_prose', { elapsedMs: ms ?? Math.max(0, Date.now() - startedAt) }),
    cancelObserved: (requestedAt: string, observedAt: number) =>
      record('cancel_observed', { elapsedMs: Math.max(0, observedAt - Date.parse(requestedAt)) }, observedAt),
    settleCancellable: async (admin: SupabaseClient, reason: string, output?: string): Promise<string | undefined> => {
      try {
        const { data, error } = await admin.rpc('settle_cancellable_generation', {
          p_request_id: scope.requestId, p_error_code: reason, ...(output ? { p_output: output } : {}),
        }).abortSignal(AbortSignal.timeout(4000))
        if (error || data?.ledgerStatus === 'refund_pending' || data?.ledgerStatus === 'running') {
          console.error('[credits.settle.pending]', { requestId: scope.requestId, reason, code: error?.code ?? data?.ledgerStatus })
          pending.push(logAppError({ ...scope, source: 'credits_settle', route, errorCode: 'SETTLEMENT_PENDING',
            error, details: { reason, settleOutcome: data?.ledgerStatus ?? null } }))
        }
        return typeof data?.cancelRequestedAt === 'string' ? data.cancelRequestedAt : undefined
      } catch (error) {
        console.error('[credits.settle.pending]', { requestId: scope.requestId, reason })
        pending.push(logAppError({ ...scope, source: 'credits_settle', route, errorCode: 'SETTLEMENT_FAILED',
          error, details: { reason } }))
      }
    },
    streamFailure: (
      code: string,
      provider: string,
      status: number,
      characters: number,
      error?: unknown,
      upstreamStatus?: number | null,
      details?: Record<string, unknown>,
    ) => {
      pending.push(logAppError({
        ...scope,
        source: staged ? 'stage_stream' : 'generate_stream',
        route,
        level: status >= 500 ? 'error' : 'warn',
        errorCode: code,
        httpStatus: status,
        provider,
        upstreamStatus,
        error,
        details: { characters, elapsedMs: Date.now() - startedAt, ...(details ?? {}) },
      }))
    },
    modelEnd: (outcome: string) => record('model_end', { outcome }),
    // The usage RPC updates the model_end row, so wait for the event insert first.
    recordUsage: (model: string, usage: unknown) => {
      const prior = pending.slice()
      pending.push((async () => {
        await Promise.all(prior)
        await recordGenerationUsage(scope, model, usage)
      })())
    },
    settle: async (admin: SupabaseClient, hadOutput: boolean, reason: string) => {
      try {
        const { data, error } = await admin.rpc('settle_generation', {
          p_request_id: scope.requestId, p_had_output: hadOutput, p_error_code: reason,
        })
        record('settlement', { outcome: error ? 'write_failed' : data ?? 'unknown', code: error?.code })
        if (error || data === 'refund_pending' || data === 'running') {
          console.error('[credits.settle.pending]', { requestId: scope.requestId, reason, code: error?.code ?? data })
          pending.push(logAppError({
            requestId: scope.requestId,
            source: 'credits_settle',
            route,
            level: 'error',
            errorCode: 'SETTLEMENT_PENDING',
            userId: scope.userId,
            storyId: scope.storyId,
            error,
            details: { reason, settleOutcome: data ?? null, hadOutput },
          }))
        }
      } catch (settleError) {
        record('settlement', { outcome: 'write_failed' })
        console.error('[credits.settle.pending]', { requestId: scope.requestId, reason })
        pending.push(logAppError({
          requestId: scope.requestId,
          source: 'credits_settle',
          route,
          level: 'error',
          errorCode: 'SETTLEMENT_FAILED',
          userId: scope.userId,
          storyId: scope.storyId,
          error: settleError,
          details: { reason, hadOutput },
        }))
      }
    },
    reject: async (
      code: string,
      status: number,
      extra?: Record<string, unknown> & { route?: string; cause?: unknown; provider?: string | null; upstreamStatus?: number | null; details?: Record<string, unknown> },
    ) => {
      const { route: routeOverride, cause, provider, upstreamStatus, details, ...publicExtra } = (extra ?? {}) as {
        route?: string
        cause?: unknown
        provider?: string | null
        upstreamStatus?: number | null
        details?: Record<string, unknown>
        [key: string]: unknown
      }
      record('preflight_rejected', { code: code.slice(0, 64), httpStatus: status })
      pending.push(logAppError({
        requestId: scope.requestId,
        source: staged ? 'stage_preflight' : 'generate_preflight',
        route: routeOverride ?? route,
        level: status >= 500 || status === 408 || status === 429 ? 'error' : 'warn',
        errorCode: code,
        httpStatus: status,
        userId: scope.userId,
        storyId: scope.storyId,
        provider: provider ?? null,
        upstreamStatus: upstreamStatus ?? null,
        error: cause,
        details: { mode, ...(details ?? {}) },
      }))
      timing?.report(scope.requestId, mode, code)
      await flush()
      return generationRejection(scope.requestId, code, status, Object.keys(publicExtra).length ? publicExtra : undefined)
    },
    flush,
  }
}
