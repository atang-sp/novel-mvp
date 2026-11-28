import { DefaultChatTransport } from 'ai'

const transport = new DefaultChatTransport({
  api: '/api/generate',
  prepareSendMessagesRequest: ({ body }) => ({ body: body ?? {} }),
})

export async function requestChapter(body: { requestId: string } & Record<string, unknown>, signal: AbortSignal, onText: (text: string) => void) {
  const stream = await transport.sendMessages({
    chatId: body.requestId, trigger: 'submit-message', messages: [], body, abortSignal: signal, messageId: undefined,
  })
  const reader = stream.getReader()
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return false
      if (value.type === 'error') throw new Error(value.errorText)
      if (value.type === 'finish') return value.finishReason === 'stop'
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
