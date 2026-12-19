const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
const loadTS = require('./load-ts.cjs')
const { samples, oldMarker, evidenceMarker } = require('./fixtures/serial-context-cases.cjs')
const { capture, makeInput } = require('../scripts/writing/serial-context.cjs')
const { createHarness, createSandbox, draftId, storyId } = require('../scripts/writing/sandbox.cjs')
const { modelResponse } = require('../scripts/writing/browser-fixture.cjs')

const userMessage = call => call.body.messages.find(message => message.role === 'user').content
const { generationTarget } = loadTS('src/lib/chapter-lengths.ts')

for (const id of ['through-3', 'recall-5', 'new-chapter', 'time-shift', 'plan-reorient']) {
  test(`serial context at the provider boundary: ${id}`, async () => {
    process.env.OPENCODE_GO_API_KEY ||= 'serial-context-fixture'
    const sample = samples.find(item => item.id === id)
    const row = await capture(sample, 'final', false, true)
    assert.equal(row.status, 'ok')
    assert.deepEqual(row.calls.map(call => call.step),
      sample.ordinary && id !== 'new-chapter' ? ['plan', 'write'] : ['write'])
    if (id === 'recall-5') assert.equal(row.snapshot.history_incomplete, true)
    const expectedRange = generationTarget(sample.instruction, sample.prefix?.length ?? 0, 'zh', 'short').range
    for (const call of row.calls) {
      const prompt = userMessage(call)
      assert(!prompt.includes(oldMarker), `${call.step} leaked saved chapter prose`)
      assert(!prompt.includes(evidenceMarker), `${call.step} leaked a saved evidence quote`)
      assert(prompt.includes(sample.instruction))
      assert(prompt.includes(sample.fact))
      assert(prompt.includes('以人物现场行动推进交接与调查。'))
      assert(prompt.includes(`第3章：${sample.fact}`))
      assert(prompt.includes(expectedRange), `${call.step} missing length range`)
      if (sample.due) {
        assert(prompt.includes(sample.due))
        assert(prompt.includes('左腕扭伤，不能负重'))
        assert(prompt.includes('东门交接室只有一张检验台'))
        assert(prompt.includes('别名：一号关口'))
        assert(!prompt.includes('应被过滤的旧场景设定'))
      }
      if (sample.prefix) assert(prompt.includes(sample.prefix.trim().split('\n\n').at(-1)))
      if (id === 'recall-5') assert(prompt.includes('朝向院子的窗由内侧搭扣锁住'))
    }
  })
}

test('staged opening and resumed stage keep the author direction and exact generation snapshots', async () => {
  process.env.OPENCODE_GO_API_KEY ||= 'serial-context-fixture'
  const sandbox = createSandbox({ premise: '一篇以水文仪器为线索的纪实故事。', settings: { opening: '围绕滩涂写开篇。' } })
  const run = createHarness((_url, init, row) => modelResponse(JSON.parse(init.body), row.step === 'plan'
    ? JSON.stringify({ objective: '找到滩涂的旧水文仪器', beats: ['检查水文记录', '找到坏掉的仪器'], replacedBeats: [], replacedPayoffs: [] })
    : '验收生成的开篇正文。'))
  for (const stage of [1, 2]) {
    const calls = []
    const requestId = randomUUID()
    const current = '探头留在原位，电池已取出。'
    const instruction = '本次只写寻找刻度牌。'
    const response = await run('stage', sandbox, { storyId, draftId, requestId, stage,
      length: 'short', context: stage === 2 ? current : '', partial: stage === 2 ? '她沿着旧线走到木桩前。' : '',
      instruction, supplementalInstruction: instruction, refreshPlan: stage === 2 }, { captures: calls })
    assert.equal(response.status, 200)
    assert.match(await response.text(), /"type":"finish"/)
    assert.deepEqual(calls.map(call => call.step), ['plan', 'stage'])
    for (const call of calls) {
      assert(userMessage(call).includes(instruction))
      if (stage === 2) assert(userMessage(call).includes(current))
      assert(!userMessage(call).includes(oldMarker))
    }
    const stageCall = calls.at(-1)
    const snapshot = sandbox.snapshots.find(row => row.request_id === requestId)
    assert.equal(snapshot.generation_prompt, userMessage(stageCall))
    assert.equal(snapshot.system_prompt, stageCall.body.messages.find(message => message.role === 'system').content)
    assert.equal(snapshot.history_incomplete, stage === 2)
  }
})

test('chapter order and memory readiness reject a request before the SDK is called', async () => {
  process.env.OPENCODE_GO_API_KEY ||= 'serial-context-fixture'
  const sample = samples.find(item => item.id === 'new-chapter')
  const { sandbox, input } = makeInput(sample)
  const run = createHarness(() => assert.fail('The provider must not be called'))
  const calls = []
  sandbox.story.last_memory_sequence = 2
  const staleMemory = await run('generate', sandbox, input, { captures: calls })
  assert.equal(staleMemory.status, 409)
  assert.equal((await staleMemory.json()).error, 'CONTINUITY_CONTEXT_PENDING')
  sandbox.story.last_memory_sequence = 3
  sandbox.segments.push({ story_id: storyId, sequence: 4 })
  const staleSequence = await run('generate', sandbox, input, { captures: calls })
  assert.equal(staleSequence.status, 409)
  assert.equal((await staleSequence.json()).error, 'CONTINUITY_CONTEXT_PENDING')
  assert.equal(calls.length, 0)
  assert.equal(sandbox.snapshots.length, 0)
})

test('each turn sends its own direction with the still-active chapter context and snapshot', async () => {
  process.env.OPENCODE_GO_API_KEY ||= 'serial-context-fixture'
  const sample = samples.find(item => item.id === 'plan-reorient')
  const { sandbox, input } = makeInput(sample, true)
  const firstDirection = '本轮让林岚把椅子挪到桌边。'
  const nextDirection = '改向。本轮把档袋交给周芹，只写东门现场。'
  const generated = '林岚把椅子挪到桌边。'
  const run = createHarness((_url, init, row) => modelResponse(JSON.parse(init.body), row.step === 'plan'
    ? JSON.stringify({ objective: '按本轮指令推进东门交接', beats: ['描写人物动作', '核对物品归属'], replacedBeats: ['从东门动身', '找出西门失火的原因'], replacedPayoffs: [] })
    : generated))
  const firstCalls = []
  const first = await run('generate', sandbox, {
    ...input, instruction: firstDirection, supplementalInstruction: firstDirection,
  }, { captures: firstCalls })
  assert.equal(first.status, 200)
  await first.text()
  assert.deepEqual(firstCalls.map(call => call.step), ['plan', 'write'])
  assert(firstCalls.every(call => userMessage(call).includes(firstDirection)))
  const continuation = sample.prefix + generated
  const requestId = randomUUID()
  const calls = []
  const second = await run('generate', sandbox, {
    ...input, requestId, previousRequestId: input.requestId, promptRequestIds: [input.requestId],
    instruction: nextDirection, supplementalInstruction: nextDirection, continuation,
    instructionState: { ranges: { [input.requestId]: { start: sample.prefix.length, end: continuation.length } } },
  }, { captures: calls })
  assert.equal(second.status, 200)
  assert.match(await second.text(), /"finishReason":"stop"/)
  assert.deepEqual(calls.map(call => call.step), ['plan', 'write'])
  for (const call of calls) {
    const prompt = userMessage(call)
    for (const item of [nextDirection, generated, sample.fact, sample.due, '别名：一号关口']) {
      assert(prompt.includes(item), `${call.step} missing ${item}`)
    }
    assert(!prompt.includes(firstDirection))
  }
  assert.equal(sandbox.snapshots.find(row => row.request_id === input.requestId).supplemental_instruction, firstDirection)
  const snapshot = sandbox.snapshots.find(row => row.request_id === requestId)
  assert.equal(snapshot.supplemental_instruction, nextDirection)
  assert.equal(snapshot.generation_prompt, userMessage(calls.at(-1)))
})
