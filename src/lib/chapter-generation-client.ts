import { markBrowserGeneration } from './browser-generation-timing'
import { DefaultChatTransport } from 'ai'

export const CLIENT_STREAM_IDLE_MS = 35_000
export type GenerationStage = 'planning' | 'writing' | 'polishing'
const GENERATION_STAGES = new Set<string>(['planning', 'writing', 'polishing'])
type TransportPhase = 'response_headers' | 'stream_read' | 'stream_eof' | 'stream_idle'

const NON_TAKEOVER_CODES = new Set([
  'GENERATION_CANCELLED',
  'GENERATION_STOPPED',
  'CHAPTER_LENGTH_LIMIT',
  'GENERATION_NO_PROSE',
  'GENERATION_INCOMPLETE',
])

export function shouldTakeOverAfterDisconnect(error: unknown, options?: { userStopped?: boolean }): boolean {
  if (options?.userStopped) return false
  if (!(error instanceof ChapterGenerationError)) return false
  if (error.receivedError || !error.transport) return false
  if (NON_TAKEOVER_CODES.has(error.code)) return false
  return true
}

export function transportTiming() {
  const start = performance.now()
  let heartbeat: number | undefined
  return {
    ping() { heartbeat = performance.now() },
    snapshot() {
      const now = performance.now()
      return {
        clientElapsedMs: Math.round(now - start),
        lastHeartbeatAgoMs: heartbeat === undefined ? null : Math.round(now - heartbeat),
        online: typeof navigator === 'undefined' ? null : navigator.onLine ?? null,
        visibility: typeof document === 'undefined' ? null : document.visibilityState,
      }
    },
  }
}

type TransportTiming = ReturnType<typeof transportTiming>

export class ChapterGenerationError extends Error {
  constructor(
    public readonly code: string,
    public readonly status?: number,
    public readonly receivedError = false,
    public readonly requestId?: string,
    public readonly retryable?: boolean,
    public readonly transport?: { phase: TransportPhase; cause?: unknown; timing?: ReturnType<TransportTiming['snapshot']> },
  ) {
    super(code)
  }
}

export function generationTransportError(requestId: string, phase: TransportPhase, cause?: unknown, status?: number, timing?: TransportTiming) {
  const idle = phase === 'stream_idle'
  return new ChapterGenerationError(idle ? 'GENERATION_TIMEOUT' : 'GENERATION_CONNECTION_INTERRUPTED',
    status, false, requestId, undefined, { phase, cause, timing: timing?.snapshot() })
}

export async function requireGenerationResponse(response: Response) {
  if (response.ok) return
  const body = await response.json().catch(() => null) as Record<string, unknown> | null
  const requestId = typeof body?.requestId === 'string'
    ? body.requestId
    : response.headers.get('X-Request-Id') || undefined
  const retryable = typeof body?.retryable === 'boolean' ? body.retryable : undefined
  const code = typeof body?.error === 'string' ? body.error
    : response.status === 401 ? 'UNAUTHORIZED'
    : response.status === 402 ? 'INSUFFICIENT_CREDITS'
    : response.status === 403 ? 'FORBIDDEN'
    : response.status === 408 || response.status === 504 ? 'GENERATION_TIMEOUT'
    : response.status === 429 ? 'RATE_LIMITED'
    : response.status === 503 ? 'SERVER_BUSY'
    : 'GENERATION_CONNECTION_INTERRUPTED'
  throw new ChapterGenerationError(code, response.status, false, requestId, retryable)
}

export async function readWithIdleTimeout<T>(
  read: () => Promise<T>,
  idleMs: number,
  onIdle: () => void,
  signal?: AbortSignal,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  signal?.throwIfAborted()
  try {
    return await Promise.race([
      new Promise<never>((_resolve, reject) => {
        // Some browsers keep an outstanding stream read pending after aborting the fetch.
        if (signal) {
          onAbort = () => reject(signal.reason)
          signal.addEventListener('abort', onAbort, { once: true })
        }
        timer = setTimeout(() => {
          onIdle()
          reject(new ChapterGenerationError('GENERATION_TIMEOUT', 408))
        }, idleMs)
      }),
      read(),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (onAbort) signal?.removeEventListener('abort', onAbort)
  }
}

const transport = new DefaultChatTransport({
  api: '/api/generate',
  prepareSendMessagesRequest: ({ body }) => ({ body: body ?? {} }),
  fetch: async (input, init) => {
    const response = await fetch(input, init)
    markBrowserGeneration(new Headers(init?.headers).get('X-Generation-Request-Id') ?? undefined, 'headers')
    await requireGenerationResponse(response)
    return response
  },
})

export async function requestChapter(
  body: { requestId: string } & Record<string, unknown>,
  signal: AbortSignal,
  onText: (text: string) => void,
  onStage?: (stage: GenerationStage) => void,
) {
  const timing = transportTiming()
  const idleAbort = new AbortController()
  const combinedSignal = AbortSignal.any([signal, idleAbort.signal])
  const stream = await transport.sendMessages({
    chatId: body.requestId, trigger: 'submit-message', messages: [], body, abortSignal: combinedSignal, messageId: undefined,
    headers: { 'X-Generation-Request-Id': body.requestId, 'X-Request-Id': body.requestId },
  }).catch((error: unknown) => {
    if (signal.aborted || error instanceof ChapterGenerationError) throw error
    throw generationTransportError(body.requestId, 'response_headers', error, undefined, timing)
  })
  const reader = stream.getReader()
  let text = ''
  let received = false
  let candidate: { original: string; replacement: string } | undefined
  try {
    for (;;) {
      const { done, value } = await readWithIdleTimeout(() => reader.read(), CLIENT_STREAM_IDLE_MS, () => idleAbort.abort(), signal)
        .catch((error: unknown) => {
          if (signal.aborted) throw error
          throw generationTransportError(body.requestId, idleAbort.signal.aborted ? 'stream_idle' : 'stream_read', error, 200, timing)
        })
      if (done) throw generationTransportError(body.requestId, 'stream_eof', undefined, 200, timing)
      if (value.type === 'data-keepalive') timing.ping()
      if (value.type === 'data-stage') {
        timing.ping()
        const stage = value.data && typeof value.data === 'object' && 'stage' in value.data && typeof value.data.stage === 'string'
          ? value.data.stage
          : ''
        if (GENERATION_STAGES.has(stage)) onStage?.(stage as GenerationStage)
      }
      if (value.type === 'error') throw new ChapterGenerationError(value.errorText, 200, true, body.requestId)
      if (value.type === 'finish') {
        if (value.finishReason === 'stop' && text.trim()) return candidate
        throw new ChapterGenerationError(text.trim() ? 'GENERATION_INCOMPLETE' : 'GENERATION_NO_PROSE', 200, false, body.requestId)
      }
      if (value.type === 'text-delta') {
        candidate = undefined
        if (!received && value.delta.trim()) {
          received = true
          markBrowserGeneration(body.requestId, 'prose')
        }
        text += value.delta
        onText(text)
      }
      if (
        value.type === 'data-polish-candidate' &&
        value.data &&
        typeof value.data === 'object' &&
        'text' in value.data &&
        typeof value.data.text === 'string' &&
        value.data.text.trim()
      ) {
        candidate = { original: text, replacement: value.data.text }
      }
    }
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
