import { z } from 'zod'
import { classifyAiProviderError, extractErrorInfo, redactLogDetails, redactLogText, sanitizeErrorText, type ClassifiedAiError } from '@/lib/error-classify'

export { classifyAiProviderError, extractErrorInfo, redactLogDetails, redactLogText, sanitizeErrorText, type ClassifiedAiError }

const uuidSchema = z.string().uuid()

export type AppErrorLevel = 'warn' | 'error'

export interface AppErrorInput {
  requestId?: string | null
  source: string
  route: string
  level?: AppErrorLevel
  errorCode: string
  httpStatus?: number | null
  userId?: string | null
  storyId?: string | null
  provider?: string | null
  upstreamStatus?: number | null
  error?: unknown
  message?: string
  details?: Record<string, unknown>
  includeStack?: boolean
}

function safeUuid(value: string | null | undefined): string | null {
  return value && uuidSchema.safeParse(value).success ? value : null
}

/**
 * Structured error logger: always writes to server console logs immediately, and
 * best-effort persists to `public.app_error_logs` without throwing or blocking
 * beyond a short timeout.
 */
export async function logAppError(input: AppErrorInput): Promise<void> {
  // The error table accepts only warn/error. Keep expected cancellations in request diagnostics.
  if (input.errorCode === 'GENERATION_CANCELLED' && (!input.httpStatus || input.httpStatus < 500)) {
    console.info('[generation.cancelled]', { requestId: input.requestId, source: input.source })
    return
  }
  const level = input.level ?? 'error'
  const info = extractErrorInfo(input.error)
  const message = input.message || info.message ? redactLogText(input.message || info.message || '', 500) : undefined
  const upstreamStatus = input.upstreamStatus ?? info.upstreamStatus ?? null
  const details: Record<string, unknown> = {
    ...(redactLogDetails(input.details ?? {}) as Record<string, unknown>),
    ...(info.name ? { errorName: info.name } : {}),
    ...(info.dbCode ? { dbCode: info.dbCode } : {}),
    ...(info.isRetryable !== undefined ? { retryable: info.isRetryable } : {}),
    ...(info.responseSnippet ? { responseSnippet: info.responseSnippet } : {}),
    ...(input.includeStack !== false && info.stack ? { stack: info.stack } : {}),
  }

  const logLine = {
    requestId: input.requestId ?? null,
    source: input.source,
    route: input.route,
    errorCode: input.errorCode,
    httpStatus: input.httpStatus ?? null,
    userId: input.userId ?? null,
    storyId: input.storyId ?? null,
    provider: input.provider ?? null,
    upstreamStatus,
    message: message ?? null,
    ...(Object.keys(details).length ? { details } : {}),
  }

  if (level === 'warn') console.warn(`[app.error.${input.source}]`, logLine)
  else console.error(`[app.error.${input.source}]`, logLine)

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const { getSupabaseAdmin } = await import('@/lib/supabase-admin')
    const admin = getSupabaseAdmin() as unknown as {
      from?: (table: string) => {
        insert?: (row: Record<string, unknown>) => {
          abortSignal?: (signal: AbortSignal) => Promise<{ error: { code?: string; message?: string } | null }>
        } & PromiseLike<{ error: { code?: string; message?: string } | null }>
      }
    }
    const table = admin?.from?.('app_error_logs')
    if (!table || typeof table.insert !== 'function') return
    const query = table.insert({
      request_id: input.requestId?.slice(0, 128) ?? null,
      source: input.source.slice(0, 64),
      route: input.route.slice(0, 200),
      level,
      error_code: input.errorCode.slice(0, 64),
      http_status: input.httpStatus ?? null,
      user_id: safeUuid(input.userId),
      story_id: safeUuid(input.storyId),
      provider: input.provider?.slice(0, 64) ?? null,
      upstream_status: upstreamStatus,
      message: message ?? null,
      details: Object.keys(details).length ? details : null,
    })
    let result
    if (typeof query.abortSignal === 'function') {
      const controller = new AbortController()
      timer = setTimeout(() => controller.abort(), 1200)
      if (typeof timer === 'object' && 'unref' in timer) timer.unref()
      result = await query.abortSignal(controller.signal)
    } else {
      result = await query
    }
    if (result?.error) {
      console.warn('[app.error_log.write_failed]', { requestId: input.requestId, code: result.error.code, message: result.error.message })
    }
  } catch (persistError) {
    if (persistError instanceof Error && (
      persistError.name === 'ServerConfigurationError' ||
      persistError.message.includes('Client Component module')
    )) return
    console.warn('[app.error_log.write_failed]', {
      requestId: input.requestId,
      message: persistError instanceof Error ? persistError.message : 'unknown',
    })
  } finally {
    if (timer) clearTimeout(timer)
  }
}
