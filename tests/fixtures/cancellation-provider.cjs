const fs = require('node:fs')
const path = require('node:path')

const folder = process.env.GENERATION_FIXTURE_DIR
const nativeFetch = globalThis.fetch
const encoder = new TextEncoder()
const prose = '合成验收正文。顾岚在渡口核对了登记册。'
const log = event => fs.appendFileSync(path.join(folder, 'provider.ndjson'), JSON.stringify({ ...event, at: Date.now() }) + '\n')

globalThis.fetch = async (resource, init) => {
  if (!String(resource?.url || resource).startsWith('https://opencode.ai/zen/go/v1/')) return nativeFetch(resource, init)
  const input = JSON.parse(init.body)
  const kind = input.stream ? 'prose' : 'plan'
  const token = new Headers(init.headers).get('x-opencode-session')
  const mode = () => fs.readFileSync(path.join(folder, 'mode'), 'utf8')
  log({ event: 'start', kind, token })
  const signal = init.signal
  if (kind === 'plan') {
    if (mode() === 'plan') await new Promise((_, reject) => {
      signal.addEventListener('abort', () => { log({ event: 'abort', kind, token }); reject(signal.reason) }, { once: true })
    })
    const content = JSON.stringify({ objective: '核对登记册', beats: ['查对时间', '交接记录'], requiredPayoffs: [] })
    return Response.json({ model: input.model, choices: [{ index: 0, message: { content, role: 'assistant' }, finish_reason: 'stop' }] })
  }
  let cleanup
  return new Response(new ReadableStream({
    start(controller) {
      const send = (delta, finish_reason) => controller.enqueue(encoder.encode(
        `data: ${JSON.stringify({ model: input.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`))
      const abort = () => {
        log({ event: 'abort', kind, token })
        cleanup()
        controller.error(signal.reason)
      }
      let sent = false
      const step = () => {
        if (!sent && mode() !== 'before') { send({ content: prose }, null); sent = true }
        if (mode() === 'finish') {
          cleanup()
          send({}, 'stop')
          controller.enqueue(encoder.encode('data: [DONE]\n\n'))
          controller.close()
        }
      }
      const timer = setInterval(step, 25)
      cleanup = () => { clearInterval(timer); signal.removeEventListener('abort', abort) }
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) abort()
      else step()
    },
    cancel() { cleanup() },
  }), { headers: { 'Content-Type': 'text/event-stream' } })
}
