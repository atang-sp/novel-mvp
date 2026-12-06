import { createUIMessageStream, createUIMessageStreamResponse } from 'ai'
import { classifyAiProviderError } from '@/lib/error-classify'

export class GenerationMessage extends Error {}

type StreamPart = { type: string; text?: string; finishReason?: string; error?: unknown }

/** Maps a completed model stream to a public error code when prose is missing or incomplete. */
export function streamFinishErrorCode(hasProse: boolean, finishReason?: string): string | null {
  if (finishReason === 'content-filter') return 'GENERATION_CONTENT_FILTERED'
  if (!hasProse) return 'GENERATION_NO_PROSE'
  if (finishReason === 'length') return 'GENERATION_OUTPUT_LIMIT'
  if (finishReason !== 'stop') return 'GENERATION_INCOMPLETE'
  return null
}

// Forward text immediately; never turn an empty, truncated or failed stream into success.
export function chapterStreamResponse(parts: AsyncIterable<StreamPart>, options: { requestId?: string } = {}) {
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
        let finishReason: string | undefined
        writer.write({ type: 'start' })
        for await (const part of parts) {
          if (part.type === 'text-delta' && part.text) {
            if (!started) {
              writer.write({ type: 'text-start', id })
              started = true
            }
            hasText ||= !!part.text.trim()
            writer.write({ type: 'text-delta', id, delta: part.text })
          } else if (part.type === 'error') {
            throw part.error || new Error('Provider stream failed')
          } else if (part.type === 'abort') {
            throw new GenerationMessage('GENERATION_CONNECTION_INTERRUPTED')
          } else if (part.type === 'finish') {
            finishReason = part.finishReason
          }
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
