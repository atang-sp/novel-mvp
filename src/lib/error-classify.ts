export interface ClassifiedAiError {
  code: string
  status: number
  retryable: boolean
  upstreamStatus?: number
}

const REDACT_PATTERNS: [RegExp, string][] = [
  [/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]'],
  [/\b(?:sk|sb_secret|AIza)[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_KEY]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
  [/\b((?:postgres(?:ql)?|mysql|redis|https?):\/\/[^:\s/@]+):[^@\s]+@/gi, '$1:[REDACTED]@'],
  [/([?&](?:apikey|api_key|key|token|secret|password)=)[^&\s]+/gi, '$1[REDACTED]'],
]

export function sanitizeErrorText(value: string, maxLength = 500): string {
  let result = value
  for (const [pattern, replacement] of REDACT_PATTERNS) {
    result = result.replace(pattern, replacement)
  }
  return result.slice(0, maxLength)
}

export function extractErrorInfo(error: unknown): {
  message?: string
  name?: string
  stack?: string
  dbCode?: string
  upstreamStatus?: number
  isRetryable?: boolean
  responseSnippet?: string
} {
  if (!error) return {}
  if (error instanceof Error) {
    const extra = error as Error & {
      code?: unknown
      status?: unknown
      statusCode?: unknown
      isRetryable?: unknown
      responseBody?: unknown
    }
    const dbCode = typeof extra.code === 'string' ? extra.code : undefined
    const statusCandidate = typeof extra.statusCode === 'number' ? extra.statusCode
      : typeof extra.status === 'number' ? extra.status : undefined
    return {
      name: error.name,
      message: sanitizeErrorText(error.message),
      stack: error.stack ? sanitizeErrorText(error.stack, 1000) : undefined,
      dbCode,
      upstreamStatus: statusCandidate && statusCandidate >= 100 && statusCandidate <= 599 ? statusCandidate : undefined,
      isRetryable: typeof extra.isRetryable === 'boolean' ? extra.isRetryable : undefined,
      responseSnippet: typeof extra.responseBody === 'string' ? sanitizeErrorText(extra.responseBody, 300) : undefined,
    }
  }
  if (typeof error === 'object') {
    const record = error as {
      name?: unknown
      message?: unknown
      code?: unknown
      status?: unknown
      statusCode?: unknown
      details?: unknown
      isRetryable?: unknown
      responseBody?: unknown
    }
    const dbCode = typeof record.code === 'string' ? record.code : undefined
    const rawMsg = typeof record.message === 'string' ? record.message
      : typeof record.details === 'string' ? record.details : JSON.stringify(record)
    const statusCandidate = typeof record.statusCode === 'number' ? record.statusCode
      : typeof record.status === 'number' ? record.status : undefined
    return {
      name: typeof record.name === 'string' ? record.name : undefined,
      message: rawMsg ? sanitizeErrorText(rawMsg) : undefined,
      dbCode,
      upstreamStatus: statusCandidate && statusCandidate >= 100 && statusCandidate <= 599 ? statusCandidate : undefined,
      isRetryable: typeof record.isRetryable === 'boolean' ? record.isRetryable : undefined,
      responseSnippet: typeof record.responseBody === 'string' ? sanitizeErrorText(record.responseBody, 300) : undefined,
    }
  }
  return { message: sanitizeErrorText(String(error)) }
}

export function classifyAiProviderError(
  error: unknown,
  options: { fallbackCode?: string; timeoutCode?: string; fallbackStatus?: number } = {},
): ClassifiedAiError {
  const fallbackCode = options.fallbackCode ?? 'PROVIDER_UNAVAILABLE'
  const timeoutCode = options.timeoutCode ?? 'GENERATION_TIMEOUT'
  const fallbackStatus = options.fallbackStatus ?? 503

  const info = extractErrorInfo(error)
  const msg = (info.message || '').toLowerCase()

  if (info.name === 'CircuitBreakerOpenError' || msg.includes('circuit breaker is open')) {
    return { code: 'AI_CIRCUIT_OPEN', status: 503, retryable: true }
  }
  if (info.name === 'ServerConfigurationError' || msg.includes('api_key is not configured') || msg.includes('unsupported ai provider')) {
    return { code: 'AI_NOT_CONFIGURED', status: 503, retryable: false }
  }
  if (info.name === 'TimeoutError' || (error instanceof DOMException && error.name === 'TimeoutError') || msg.includes('timed out') || msg.includes('timeout')) {
    return { code: timeoutCode, status: 408, retryable: true, upstreamStatus: info.upstreamStatus }
  }
  if (msg.includes('content_filter') || msg.includes('content filter') || msg.includes('safety')) {
    return { code: 'GENERATION_CONTENT_FILTERED', status: 422, retryable: false, upstreamStatus: info.upstreamStatus }
  }
  if (msg.includes('no object generated')) {
    return { code: 'PROVIDER_BAD_RESPONSE', status: 502, retryable: true, upstreamStatus: info.upstreamStatus }
  }
  if (msg.includes('missing x-opencode-session') || msg.includes('x-opencode-session')) {
    return { code: 'PROVIDER_MISSING_SESSION', status: 502, retryable: true, upstreamStatus: info.upstreamStatus }
  }

  const upstream = info.upstreamStatus
  if (upstream === 429) {
    return { code: 'PROVIDER_RATE_LIMITED', status: 429, retryable: true, upstreamStatus: 429 }
  }
  if (upstream === 401 || upstream === 403) {
    return { code: 'PROVIDER_AUTH_FAILED', status: 503, retryable: false, upstreamStatus: upstream }
  }
  if (upstream === 400 || upstream === 422) {
    return { code: 'PROVIDER_BAD_REQUEST', status: 502, retryable: false, upstreamStatus: upstream }
  }
  if (upstream === 408 || upstream === 504) {
    return { code: timeoutCode, status: 408, retryable: true, upstreamStatus: upstream }
  }
  if (upstream !== undefined && upstream >= 500) {
    return { code: 'PROVIDER_UNAVAILABLE', status: 503, retryable: true, upstreamStatus: upstream }
  }

  return { code: fallbackCode, status: fallbackStatus, retryable: false, upstreamStatus: upstream }
}

const SENSITIVE_DETAIL_KEYS = new Set([
  'content', 'prose', 'draft', 'draftcontent', 'story', 'storytext', 'text',
  'prompt', 'prompttext', 'generationprompt', 'systemprompt', 'instruction',
  'authorinstruction', 'supplementalinstruction', 'chapterinstruction', 'excerpt',
  'disciplinelog', 'injuries', 'houserules', 'pendingpunishments', 'relationships',
  'serialstate', 'spcontinuity',
])

function isSensitiveKey(key: string) {
  return SENSITIVE_DETAIL_KEYS.has(key.replace(/[_\-\s]/g, '').toLowerCase())
}

/**
 * Error logs must never retain private story prose. Messages keep a short prefix
 * for diagnosis; detail values under prose-like keys are removed entirely.
 */
export function redactLogText(value: string, maxLength = 500): string {
  const sanitized = sanitizeErrorText(value, 4000)
  if (sanitized.length <= 240) return sanitized.slice(0, maxLength)
  return `${sanitized.slice(0, 120)}…[REDACTED ${sanitized.length} chars]`.slice(0, maxLength)
}

export function redactLogDetails(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[REDACTED_DEPTH]'
  if (typeof value === 'string') return redactLogText(value, 1000)
  if (Array.isArray(value)) return value.slice(0, 50).map(item => redactLogDetails(item, depth + 1))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [
      key,
      isSensitiveKey(key) ? '[REDACTED]'
        : key === 'stack' && typeof item === 'string' ? sanitizeErrorText(item, 1000)
        : redactLogDetails(item, depth + 1),
    ]))
  }
  return value
}
