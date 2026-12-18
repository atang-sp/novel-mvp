// Run against an exported tree via WRITING_APPLICATION_DIR. Only hashes and timings leave the fixture.
const { createSandbox, createHarness, draftId, storyId } = require('./sandbox.cjs')
const { createWritingDb } = require('./local-db.cjs')
const { createHash } = require('node:crypto')
const { setTimeout: sleep } = require('node:timers/promises')
const assert = require('node:assert/strict')
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const plan = { chapter: 1, objective: '在东码头核对值班记录', beats: ['检查回执', '交接登记簿'], requiredPayoffs: [] }
const premise = '林舟左手打着石膏，钥匙由老许保管。港口夜班需要交接。'
const start = '林舟走到东码头。'
const instruction = '在东码头核对值班记录，钥匙留给老许。'
const cases = {
  chapter: { instruction },
  long: { instruction, continuation: start + '潮汐记录。'.repeat(2300) + start },
  redirect: {
    instruction,
    continuation: start,
    refreshPlan: true,
    supplementalInstruction: '改为去东码头，不去西门，核对值班记录。',
  },
  stage: { stage: 2, context: start + '\n\n', partial: '老许点了点头。' },
}
const real = process.argv.includes('--live')
const delay = Number(process.env.REPLAY_DELAY ?? 35)
let only = process.env.REPLAY_ONLY
let times, origin
const wait = (key) => {
  times[key] ??= Math.round(performance.now() - origin)
  return !only || only === key ? sleep(delay) : Promise.resolve()
}
const prose = '老许把钥匙收进口袋，林舟用右手接过登记簿。'.repeat(210)
let trace
console.info = (tag, value) => {
  if (tag === '[generation.timing]') trace = value
  if (tag === '[generation.diagnostic]' && value.event === 'first_prose') trace = { first: value.elapsedMs }
}
console.warn = console.error = () => {}
async function main() {
  if (!real) process.env.OPENCODE_GO_API_KEY = 'isolated'
  const local = await createWritingDb()
  const run = createHarness(async (url, init, row) => {
    if (real && row.step !== 'plan') return fetch(url, init)
    await wait(row.step)
    const { model } = row.body
    if (row.step === 'plan')
      return Response.json({
        model,
        choices: [
          {
            message: {
              role: 'assistant',
              content: JSON.stringify({ ...plan, replacedBeats: [], replacedPayoffs: [] }),
            },
            finish_reason: 'stop',
          },
        ],
      })
    const packet = (delta, finish_reason) =>
      'data: ' + JSON.stringify({ model, choices: [{ index: 0, delta, finish_reason }] }) + '\n\n'
    return new Response(packet({ content: prose }, null) + packet({}, 'stop') + 'data: [DONE]\n\n', {
      headers: { 'Content-Type': 'text/event-stream' },
    })
  })
  const wrap = (client) => ({
    ...client,
    auth: {
      getUser: async () => {
        if (only === 'auth') await wait('auth')
        return client.auth.getUser()
      },
    },
    rpc(name, args) {
      const result = client.rpc(name, args)
      const delayed = async () => {
        await wait(name)
        return result
      }
      return { then: (a, b) => delayed().then(a, b), abortSignal: () => delayed() }
    },
    from(name) {
      const q = client.from(name)
      for (const key of ['single', 'maybeSingle', 'then']) {
        const fn = q[key]
        q[key] = (...args) => wait(name).then(() => fn(...args))
      }
      return q
    },
  })
  try {
    for (let i = 0; i < Number(process.env.REPEATS || 1); i++)
      for (const [mode, body] of Object.entries(cases)) {
        if (process.env.MODE && !process.env.MODE.split(',').includes(mode)) continue
        if (process.send) {
          process.send({ ready: true })
          only = (await require('node:events').once(process, 'message'))[0].only
        }
        const sandbox = createSandbox({ premise, plan })
        if (!i && mode === (process.env.MODE?.split(',')[0] || 'chapter')) await local.seed(sandbox.story)
        else await local.db.query('update stories set settings=$1', [JSON.stringify(sandbox.story.settings)])
        await local.db.exec('delete from rate_limits')
        sandbox.client = wrap(local.client)
        sandbox.admin = wrap(local.admin)
        const requestId = crypto.randomUUID()
        const captures = []
        const input = { storyId, draftId, length: 'initial', ...(mode === 'stage' ? {} : { sequence: 1 }), ...body }
        trace = null
        times = {}
        const t = (origin = performance.now())
        const response = await run(
          mode === 'stage' ? 'stage' : 'generate',
          sandbox,
          { requestId, ...input },
          { captures },
        )
        const headers = performance.now() - t
        await response.text()
        const total = performance.now() - t
        const {
          rows: [ledger],
        } = await local.db.query(
          'select status,content,complete,(select sum(amount)::int from credit_transactions where request_id=r.id) net from generation_requests r left join generation_outputs o on o.request_id=r.id where r.id=$1',
          [requestId],
        )
        const output = ledger?.content || ''
        const calls = captures.map((c) => [
          c.step,
          hash(c.body),
          c.body.thinking?.type,
          c.http,
          c.finishReason,
          c.firstMs,
          c.totalMs,
        ])
        if (trace) delete trace.requestId
        const result = {
          mode,
          i,
          times,
          only,
          input: hash([premise, plan, input]),
          calls,
          headers,
          total,
          status: response.status,
          trace,
          net: ledger?.net,
          complete: ledger?.complete,
          chars: output.length,
          han: output.match(/\p{Script=Han}/gu)?.length ?? 0,
          output: hash(output),
          paragraphs: output.split(/\n+/).filter(Boolean).length,
          unique: new Set(output.split(/\n+/).filter(Boolean)).size,
          checks: [
            /左手.{0,4}(拿|接|握|写|提)/.test(output),
            /登记|记录|交接/.test(output),
            /东码头/.test(output),
            /西门/.test(output),
            /左手/.test(output),
            /老许/.test(output),
          ],
        }
        if (process.send) process.send(result)
        else console.log(JSON.stringify(result))
        if (!real) {
          assert.equal(ledger?.complete, true)
          assert.ok(output === prose)
          assert.equal(ledger.net, -1)
        }
      }
  } finally {
    await local.db.close()
    process.disconnect?.()
  }
}
main().catch((e) => {
  console.log(e.name, e.code)
  process.exitCode = 1
})
