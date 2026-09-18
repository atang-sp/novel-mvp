import { createUIMessageStream, createUIMessageStreamResponse } from 'ai'

export class GenerationMessage extends Error {}

type StreamPart = { type: string; text?: string; finishReason?: string; error?: unknown }

// Forward text immediately; never turn an empty, truncated or failed stream into success.
export function chapterStreamResponse(parts: AsyncIterable<StreamPart>) {
  return createUIMessageStreamResponse({
    headers: { 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' },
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
            throw new GenerationMessage('本次生成已停止或超时。已收到的正文会保留，可以接着写。')
          } else if (part.type === 'finish') {
            finishReason = part.finishReason
          }
        }
        if (started) writer.write({ type: 'text-end', id })
        if (!hasText) throw new GenerationMessage('本次没有收到正文。可以重试本章，或切换为短章。')
        if (finishReason === 'length') throw new GenerationMessage('本次输出已达到长度上限，正文已保留。点击“接着写本章”即可续上。')
        if (finishReason !== 'stop') throw new GenerationMessage('生成未正常完成，已收到的正文会保留。可以接着写或重试。')
        writer.write({ type: 'finish', finishReason: 'stop' })
      },
      onError: error => error instanceof GenerationMessage
        ? error.message
        : '生成连接中断。已收到的正文会保留，请稍后重试或接着写。',
    }),
  })
}
