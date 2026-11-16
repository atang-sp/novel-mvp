const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { appendChapterOutline, memoryLoreContext, recentOutline, serialMemoryCards } = loadTS('src/lib/memory-context.ts')
const { defaultSerialState, initialSerialState, serialPromptState, serialExtractionPrompt } = loadTS('src/lib/serial-continuity.ts')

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

test('extraction does not append an unbounded second list of historical thread keys', () => {
  const state = defaultSerialState('我核对凭证', '主角：林晚')
  state.unresolved = Array.from({ length: 5000 }, (_, index) => ({
    key: `thread-${index}-${'stable-key-'.repeat(12)}`, value: `待查线索${index}`, evidence: { chapter: index + 1, quote: '待查' },
  }))
  const context = serialPromptState(state, 5001)
  const prompt = serialExtractionPrompt(state, 5001, '我核对了凭证。')
  assert.ok(prompt.length < 14000)
  assert.ok(context.unresolved[0].key.length > 100, 'stable keys cannot be shortened for extraction')
  assert.equal(context.unresolved[0].key, state.unresolved[4999].key)
  assert.ok(!prompt.includes(state.unresolved[0].key), 'unselected historical keys must not leak into the prompt')
  assert.equal(state.unresolved.length, 5000, 'the full archive is retained')
})

test('incremental card writes include changed states and alias evidence but omit identical history', () => {
  const previous = defaultSerialState('我核对凭证', '主角：林晚')
  previous.characters.push({ id: 'shen', name: '沈见微', aliases: ['负责人'], role: '签收人', evidence: { chapter: 1, quote: '沈见微签收' } })
  previous.facts.push({ key: 'sealed', value: '资料已封存', evidence: { chapter: 1, quote: '资料已封存' } })
  const next = structuredClone(previous)
  assert.deepEqual(serialMemoryCards(next, previous), [])
  next.characters[0].physicalState = '手臂受伤'
  next.characters[0].stateEvidence = { chapter: 2, quote: '手臂受伤' }
  next.characters[0].aliases.push('小沈')
  next.characters[0].aliasEvidence = { 小沈: { chapter: 2, quote: '小沈' } }
  next.facts.push({ key: 'signed', value: '凭证已签收', evidence: { chapter: 2, quote: '凭证已签收' } })
  const cards = serialMemoryCards(next, previous)
  assert.deepEqual(cards.map(card => card.name), ['沈见微', '事实:signed'])
  assert.equal(cards[0].entity_state.physicalState, '手臂受伤')
  assert.equal(cards[0].entity_state.aliasEvidence.小沈.chapter, 2)
  assert.equal(serialMemoryCards(next).length, 3, 'other callers can still request all cards')
  assert.equal(previous.characters[0].physicalState, undefined)
})
