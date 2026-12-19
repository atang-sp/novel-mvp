import { createUIMessageStream, createUIMessageStreamResponse } from 'ai'
import { classifyAiProviderError } from '@/lib/error-classify'

export class GenerationMessage extends Error {}

type StreamPart = { type: string; text?: string; finishReason?: string; error?: unknown; stage?: 'planning' | 'writing' | 'polishing' }

/** Maps a completed model stream to a public error code when prose is missing or incomplete. */
export function streamFinishErrorCode(hasProse: boolean, finishReason?: string): string | null {
  if (finishReason === 'content-filter') return 'GENERATION_CONTENT_FILTERED'
  if (!hasProse) return 'GENERATION_NO_PROSE'
  if (finishReason === 'length') return 'GENERATION_OUTPUT_LIMIT'
  if (finishReason !== 'stop') return 'GENERATION_INCOMPLETE'
  return null
}

// Forward text immediately; never turn an empty, truncated or failed stream into success.
export function chapterStreamResponse(
  parts: AsyncIterable<StreamPart>,
  options: { requestId?: string; keepaliveMs?: number; onFirstWrite?: () => void } = {},
) {
  const keepaliveMs = options.keepaliveMs ?? (Number(process.env.CHAPTER_STREAM_KEEPALIVE_MS) || 8_000)
  return createUIMessageStreamResponse({
    headers: {
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      ...(options.requestId ? { 'X-Request-Id': options.requestId } : {}),
    },
    stream: createUIMessageStream({
      execute: async ({ writer }) => {
        const id = crypto.randomUUID()
        let hasText = false
        let started = false
        let active = true
        let finishReason: string | undefined
        writer.write({ type: 'start' })
        // Keep the SSE stream and client idle timer alive while reasoning models think before first prose.
        const keepalive = keepaliveMs > 0 ? setInterval(() => {
          if (!active) return
          try {
            writer.write({ type: 'data-keepalive', data: null, transient: true })
          } catch {
            active = false
            clearInterval(keepalive)
          }
        }, keepaliveMs) : undefined
        if (keepalive && typeof keepalive === 'object' && 'unref' in keepalive) keepalive.unref()
        try {
          for await (const part of parts) {
            if (part.type === 'text-delta' && part.text) {
              if (!started) {
                writer.write({ type: 'text-start', id })
                started = true
              }
              const first: boolean = !hasText && !!part.text.trim()
              hasText ||= first
              writer.write({ type: 'text-delta', id, delta: part.text })
              if (first) options.onFirstWrite?.()
            } else if (part.type === 'stage' && part.stage) {
              writer.write({ type: 'data-stage', data: { stage: part.stage }, transient: true })
            } else if (part.type === 'polish-candidate' && part.text) {
              writer.write({ type: 'data-polish-candidate', data: { text: part.text }, transient: true })
            } else if (part.type === 'error') {
              throw part.error || new Error('Provider stream failed')
            } else if (part.type === 'abort') {
              throw new GenerationMessage('GENERATION_CONNECTION_INTERRUPTED')
            } else if (part.type === 'finish') {
              finishReason = part.finishReason
            }
          }
        } finally {
          active = false
          clearInterval(keepalive)
        }
        if (started) writer.write({ type: 'text-end', id })
        const finishError = streamFinishErrorCode(hasText, finishReason)
        if (finishError) throw new GenerationMessage(finishError)
        writer.write({ type: 'finish', finishReason: 'stop' })
      },
      onError: error => {
        if (error instanceof GenerationMessage) return error.message
        return classifyAiProviderError(error, { fallbackCode: 'GENERATION_CONNECTION_INTERRUPTED' }).code
      },
    }),
  })
}
