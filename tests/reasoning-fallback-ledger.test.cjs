const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createWritingDb } = require('../scripts/writing/local-db.cjs')
const { createSandbox, createHarness, storyId, draftId } = require('../scripts/writing/sandbox.cjs')

test('reasoning fallback preserves provider input, one ledger reservation and one recoverable result or refund', async t => {
  const originalKey = process.env.OPENCODE_GO_API_KEY
  process.env.OPENCODE_GO_API_KEY = 'isolated-test'
  t.after(() => {
    if (originalKey === undefined) delete process.env.OPENCODE_GO_API_KEY
    else process.env.OPENCODE_GO_API_KEY = originalKey
  })
  const local = await createWritingDb()
  t.after(() => local.db.close())
  const sandbox = createSandbox({
    premise: '港口的夜班记录需要交接。',
    plan: { chapter: 1, objective: '核对登记后交接', beats: ['检查回执'], requiredPayoffs: [] },
  })
  await local.seed(sandbox.story)
  sandbox.client = local.client
  sandbox.admin = local.admin
  const prose = '他把回执放在桌上。'
  let recover
  const run = createHarness(async (_url, init) => {
    const { model, thinking } = JSON.parse(init.body)
    const success = recover && thinking.type === 'disabled'
    const packet = (delta, finish_reason) => 'data: ' + JSON.stringify({
      model, choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n'
    return new Response(packet(success ? { content: prose } : { reasoning_content: 'thinking' }, null) +
      packet({}, success ? 'stop' : 'length') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
  })
  for (recover of [true, false]) {
    const requestId = crypto.randomUUID()
    const captures = []
    const response = await run('generate', sandbox, {
      requestId, storyId, draftId, sequence: 1, continuation: '他来到港口。', length: 'initial', instruction: '不要离开港口，核对登记后交接。',
    }, { captures })
    const body = await response.text()
    assert.equal(response.status, 200, body)
    assert.deepEqual(captures.map(call => call.body.thinking.type), ['enabled', 'disabled'])
    assert.equal(captures[0].inputHash, captures[1].inputHash)
    assert.equal(body.includes(prose), recover)
    assert.equal(body.includes('GENERATION_NO_PROSE'), !recover)
    const { rows } = await local.db.query(`
      select status, output_started, content, complete,
        (select array_agg(amount order by amount) from credit_transactions where request_id = r.id) charges
      from generation_requests r left join generation_outputs o on r.id = o.request_id where r.id = $1`, [requestId])
    assert.deepEqual(rows, [{
      status: recover ? 'succeeded' : 'refunded', output_started: recover,
      content: recover ? prose : null, complete: recover ? true : null, charges: recover ? [-1] : [-1, 1],
    }])
  }
})
