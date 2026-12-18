'use client'

const recentlyReported = new Map<string, number>()
const DEDUPE_MS = 10_000

export type ApiErrorInfo = {
  code: string
  requestId?: string
  status: number
  retryable?: boolean
  details?: Record<string, unknown>
}

export async function readApiError(response: Response, fallbackCode = 'REQUEST_FAILED'): Promise<ApiErrorInfo> {
  const headerId = response.headers.get('X-Request-Id') || undefined
  const body = response.bodyUsed
    ? null
    : await response.clone().json().catch(() => null) as Record<string, unknown> | null
  const code = typeof body?.error === 'string' && body.error
    ? body.error
    : typeof body?.errorCode === 'string' && body.errorCode
      ? body.errorCode
      : response.status === 401
        ? 'UNAUTHORIZED'
        : response.status === 402
          ? 'INSUFFICIENT_CREDITS'
          : response.status === 403
            ? 'FORBIDDEN'
            : response.status === 408 || response.status === 504
              ? 'REQUEST_TIMEOUT'
              : response.status === 429
                ? 'RATE_LIMITED'
                : response.status === 503
                  ? 'SERVER_BUSY'
                  : fallbackCode
  const requestId = typeof body?.requestId === 'string' ? body.requestId : headerId
  const retryable = typeof body?.retryable === 'boolean' ? body.retryable : undefined
  return { code, requestId, status: response.status, retryable, details: body ?? undefined }
}

export function reportClientError(input: {
  source: string
  errorCode: string
  requestId?: string
  message?: string
  route?: string
  storyId?: string
  httpStatus?: number
  details?: Record<string, string | number | boolean | null>
}) {
  if (typeof window === 'undefined') return
  if (input.errorCode === 'GENERATION_CANCELLED' && (!input.httpStatus || input.httpStatus < 500)) {
    console.info('[client.generation.cancelled]', { requestId: input.requestId })
    return
  }
  const dedupeKey = `${input.source}:${input.errorCode}:${input.requestId ?? ''}`
  const now = Date.now()
  const last = recentlyReported.get(dedupeKey)
  if (last && now - last < DEDUPE_MS) return
  recentlyReported.set(dedupeKey, now)
  if (recentlyReported.size > 100) {
    for (const [key, time] of recentlyReported) {
      if (now - time > DEDUPE_MS) recentlyReported.delete(key)
    }
  }

  console.error(`[client.${input.source}]`, {
    requestId: input.requestId,
    errorCode: input.errorCode,
    httpStatus: input.httpStatus,
    storyId: input.storyId,
    message: input.message,
  })

  try {
    void fetch('/api/client-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        requestId: input.requestId?.slice(0, 128),
        source: input.source.slice(0, 64),
        errorCode: input.errorCode.slice(0, 64),
        message: input.message?.slice(0, 500),
        route: (input.route ?? window.location.pathname).slice(0, 200),
        storyId: input.storyId,
        httpStatus: input.httpStatus,
        details: input.details,
      }),
    }).catch(() => {})
  } catch { /* Never let telemetry break UX. */ }
}
