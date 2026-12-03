import { DefaultChatTransport } from 'ai'

export class ChapterGenerationError extends Error {
  constructor(public readonly code: string, public readonly status?: number, public readonly receivedError = false) {
    super(code)
  }
}

export async function requireGenerationResponse(response: Response) {
  if (response.ok) return
  const body = await response.json().catch(() => null)
  const code = typeof body?.error === 'string' ? body.error
    : response.status === 401 ? 'UNAUTHORIZED'
    : response.status === 402 ? 'INSUFFICIENT_CREDITS'
    : response.status === 408 || response.status === 504 ? 'GENERATION_TIMEOUT'
    : response.status === 429 || response.status === 503 ? 'SERVER_BUSY'
    : 'GENERATION_CONNECTION_INTERRUPTED'
  throw new ChapterGenerationError(code, response.status)
}

const transport = new DefaultChatTransport({
  api: '/api/generate',
  prepareSendMessagesRequest: ({ body }) => ({ body: body ?? {} }),
  fetch: async (input, init) => {
    const response = await fetch(input, init)
    await requireGenerationResponse(response)
    return response
  },
})

export async function requestChapter(body: { requestId: string } & Record<string, unknown>, signal: AbortSignal, onText: (text: string) => void) {
  const stream = await transport.sendMessages({
    chatId: body.requestId, trigger: 'submit-message', messages: [], body, abortSignal: signal, messageId: undefined,
    headers: { 'X-Generation-Request-Id': body.requestId },
  })
  const reader = stream.getReader()
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return false
      if (value.type === 'error') throw new ChapterGenerationError(value.errorText, 200, true)
      if (value.type === 'finish') {
        if (value.finishReason === 'stop' && text.trim()) return true
        throw new ChapterGenerationError(text.trim() ? 'GENERATION_INCOMPLETE' : 'GENERATION_NO_PROSE', 200)
      }
      if (value.type === 'text-delta') {
        text += value.delta
        onText(text)
      }
    }
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
