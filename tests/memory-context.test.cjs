const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { appendChapterOutline, memoryLoreContext, recentOutline } = loadTS('src/lib/memory-context.ts')
const { initialSerialState, serialPromptState } = loadTS('src/lib/serial-continuity.ts')

test('long outlines keep every saved chapter while model input uses a bounded recent view', () => {
  const previous = `第1章：${'旧事实。'.repeat(1100)}\n第2章：签收记录`
  const complete = appendChapterOutline(previous, 3, ['负责人签收', '日期已核对'])
  assert.equal(complete, `${previous}\n第3章：负责人签收；日期已核对`)
  assert.ok(complete.length > 4000)
  const recent = recentOutline(complete)
  assert.ok(recent.length <= 4000)
  assert.match(recent, /^第2章：签收记录/)
  assert.match(recent, /第3章：负责人签收；日期已核对$/)
})

test('memory prompt keeps urgent obligations and recent facts within a fixed budget', () => {
  const plans = Array.from({ length: 5 }, (_, index) => ({ chapter: index + 1, objective: `目标${index + 1}`, beats: ['核对'], requiredPayoffs: [] }))
  const state = initialSerialState('first', '林晚', '完成调查', plans)
  state.promises.push({ id: 'urgent', dueChapter: 2, description: '交付记录', evidence: { chapter: 1, quote: '交付记录' } })
  for (let chapter = 1; chapter <= 150; chapter++) state.facts.push({ key: `fact-${chapter}`, value: `事实${chapter}:${'详情'.repeat(25)}`, evidence: { chapter, quote: '详情' } })
  const context = serialPromptState(state, 2)
  assert.ok(JSON.stringify(context).length <= 12000)
  assert.equal(context.promises[0].id, 'urgent')
  assert.equal(context.facts[0].key, 'fact-150')
  assert.ok(context.facts.length < state.facts.length)
  assert.equal(state.facts.length, 150)
})

test('model memory input excludes generated cards and caps manual lore', () => {
  const cards = [
    { name: '生成事实', category: 'rule', content: '重复资料', entity_state: { source: 'memory-worker' } },
    { name: '用户置顶', category: 'character', content: '关键人物', pinned: true },
    ...Array.from({ length: 20 }, (_, index) => ({ name: `设定${index}`, category: 'rule', content: '长设定'.repeat(600) })),
  ]
  const result = memoryLoreContext(cards)
  assert.ok(result.length <= 4000)
  assert.match(result, /用户置顶/)
  assert.doesNotMatch(result, /生成事实/)
  assert.ok(JSON.parse(result).length < cards.length)
})


test('explicitly skipped chapters remain visible in subsequent model context', () => {
  const { defaultSerialState, SerialStateSchema } = loadTS('src/lib/serial-continuity.ts')
  const state = defaultSerialState('我拿到凭证', '核查凭证')
  state.memorySkippedChapters = [1, 3]
  assert.deepEqual(serialPromptState(SerialStateSchema.parse(state), 4).memorySkippedChapters, [1, 3])
})
