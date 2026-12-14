const { createOpenAICompatible } = require('@ai-sdk/openai-compatible')
const { performance } = require('node:perf_hooks')
const { hash } = require('./calibration.cjs')

function modelStep(body, route) {
  const system = body.messages.find(message => message.role === 'system')?.content ?? ''
  if (system.includes('连载小说的剧情策划')) return 'plan'
  if (route === 'evaluate' && system.includes('[定向事实补证 / Targeted fact evidence]')) return 'fact-supplement'
  if (route === 'evaluate' && system.includes('[定向范围补证 / Scoped quote check]')) return 'quote-supplement'
  if (route === 'evaluate' && !body.stream) return 'extract'
  return { evaluate: 'review', revisionImpact: 'impact', memory: 'memory', refine: 'refine', generate: 'write', stage: 'stage' }[route]
}

function providerClient(config, scope, transport) {
  return createOpenAICompatible({
    ...config,
    async fetch(url, init) {
      const { captures, route, arm, target, requestId } = scope()
      const body = JSON.parse(init.body)
      const step = modelStep(body, route)
      if (step === target && arm) {
        body.thinking = { type: arm === 'low' ? 'enabled' : 'disabled' }
        body.reasoning_effort = arm === 'low' ? 'low' : 'none'
      }
      const { thinking, reasoning_effort, ...input } = body
      const started = performance.now()
      const row = { step, requestId, path: new URL(url).pathname, body, inputHash: hash(JSON.stringify(input)) }
      captures.push(row)
      function read(packet) {
        if (packet.usage) {
          row.inputTokens = packet.usage.prompt_tokens ?? row.inputTokens
          row.outputTokens = packet.usage.completion_tokens ?? row.outputTokens
          row.cachedInputTokens = packet.usage.prompt_tokens_details?.cached_tokens ?? row.cachedInputTokens
        }
        row.actualModel = packet.model || row.actualModel
        row.providerRequestId ||= packet.id
        const choice = packet.choices?.[0]
        const message = choice?.delta ?? choice?.message
        row.reasoning ||= Boolean(message?.reasoning_content || message?.reasoning || packet.usage?.completion_tokens_details?.reasoning_tokens)
        if (typeof message?.content === 'string') {
          if (message.content.trim()) row.firstMs ??= performance.now() - started
          row.output = (row.output || '') + message.content
        }
        row.finishReason = choice?.finish_reason || row.finishReason
        if (packet.error) row.errorCode = packet.error.code || packet.error.type || 'provider-error'
      }
      const observedInit = { ...init, body: JSON.stringify(body) }
      try {
        const response = await transport(url, observedInit, row)
        row.http = response.status
        row.providerRequestId = response.headers.get('x-request-id') ?? undefined
        if (!response.ok || !body.stream) {
          const raw = await response.text()
          try { read(JSON.parse(raw)) } catch { /* Non-JSON errors have an HTTP status. */ }
          row.totalMs = performance.now() - started
          return new Response(raw, { status: response.status, headers: response.headers })
        }
        const noteAbort = () => {
          row.errorCode = 'aborted'
          row.totalMs = performance.now() - started
        }
        init.signal?.addEventListener('abort', noteAbort, { once: true })
        let pending = ''
        const decoder = new TextDecoder()
        const stream = response.body.pipeThrough(new TransformStream({
          transform(bytes, controller) {
            pending += decoder.decode(bytes, { stream: true })
            let newline
            while ((newline = pending.indexOf('\n')) !== -1) {
              const line = pending.slice(0, newline).trim()
              pending = pending.slice(newline + 1)
              if (line.startsWith('data:') && line.slice(5).trim() !== '[DONE]') {
                try { read(JSON.parse(line.slice(5))) } catch { /* The SDK reports malformed events. */ }
              }
            }
            controller.enqueue(bytes)
          },
          flush() {
            init.signal?.removeEventListener('abort', noteAbort)
            row.totalMs = performance.now() - started
          },
        }))
        return new Response(stream, { status: response.status, headers: response.headers })
      } catch (error) {
        row.errorCode = init.signal?.aborted ? 'aborted' : (error.cause?.code || error.name)
        row.totalMs = performance.now() - started
        throw error
      }
    },
  })
}

function status(calls, arm) {
  if (!calls.length) return 'no-model-call'
  const last = calls.at(-1)
  if (calls.some(row => [401, 403].includes(row.http))) return 'authentication'
  if (calls.some(row => row.http === 402 || /quota|insufficient_balance|budget/i.test(row.errorCode ?? ''))) return 'quota'
  if (last.http === 429) return 'rate-limit'
  if (last.errorCode === 'aborted') return 'timeout'
  if (last.errorCode || last.http >= 400) return 'provider-error'
  if (!last.output?.trim()) return 'empty-output'
  if (last.finishReason !== 'stop') return 'incomplete-output'
  if (calls.some(row => !row.actualModel || row.actualModel !== row.body.model || Boolean(row.reasoning) !== (arm === 'low'))) {
    return 'mode-undetermined'
  }
  return 'ok'
}

module.exports = { providerClient, status }
