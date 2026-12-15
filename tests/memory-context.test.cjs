const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { appendChapterOutline, formatWritingMemory, memoryLoreContext, normalizeChapterTitle, recentOutline, resolveEstablishedPov, serialMemoryCards, writingMemory, writingOutline } = loadTS('src/lib/memory-context.ts')
const { defaultSerialState, detectNarrativePov, initialSerialState, serialPromptState, serialExtractionPrompt } = loadTS('src/lib/serial-continuity.ts')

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
  assert.deepEqual(cards.map(card => card.name), ['沈见微'])
  assert.equal(cards[0].entity_state.physicalState, '手臂受伤')
  assert.equal(cards[0].entity_state.aliasEvidence.小沈.chapter, 2)
  assert.equal(serialMemoryCards(next).length, 1, 'other callers can still request all cards')
  assert.equal(previous.characters[0].physicalState, undefined)
})

test('P1: readable localized memory renders handoff/character/promise sections without JSON keys or evidence quotes', () => {
  const state = defaultSerialState('我坐在门边。', '主角：林晚')
  state.characters.push({
    id: 'lin',
    name: '林晚',
    aliases: ['小晚'],
    role: '下属',
    physicalState: '跪在瓷砖地上，长裤褪到膝弯',
    mentalState: '紧绷发抖，强忍羞耻',
    evidence: { chapter: 1, quote: 'evidenceMarker-never-leak-1' },
    stateEvidence: { chapter: 2, quote: 'evidenceMarker-never-leak-2' },
  })
  state.facts.push(
    { key: '章末空间位置', value: '两人仍在反锁的书房西侧靠墙处', evidence: { chapter: 2, quote: 'evidenceMarker-never-leak-3' } },
    { key: '旧钥匙位置', value: '黄铜钥匙锁在抽屉底层', evidence: { chapter: 1, quote: 'evidenceMarker-never-leak-4' } },
  )
  state.promises.push({
    id: 'p1',
    dueChapter: 3,
    description: '周五前当面说明违约缘由',
    evidence: { chapter: 1, quote: 'evidenceMarker-never-leak-5' },
  })
  state.unresolved.push(
    { key: '门外脚步声', value: '门外有人停步尚未离开', evidence: { chapter: 2, quote: 'evidenceMarker-never-leak-6' } },
    { key: '匿名举报信来源', value: '寄信人笔迹仍未查明', evidence: { chapter: 1, quote: 'evidenceMarker-never-leak-7' } },
  )

  state.lastReviewedChapter = 2
  const memory = writingMemory(state, 3, '林晚 书房 钥匙')
  const renderedZh = formatWritingMemory(memory, 'zh')
  assert.match(renderedZh, /\[叙事与主线设定\]/)
  assert.match(renderedZh, /\[上一章交接状态\]/)
  assert.match(renderedZh, /\[在场\/相关人物当前伤情与心理\]/)
  assert.match(renderedZh, /\[待兑现承诺\]/)
  assert.match(renderedZh, /\[已确立关键事实\]/)
  assert.match(renderedZh, /\[未解线索\]/)
  assert.ok(renderedZh.includes('跪在瓷砖地上，长裤褪到膝弯'))
  assert.ok(renderedZh.includes('两人仍在反锁的书房西侧靠墙处'))
  assert.ok(renderedZh.includes('周五前当面说明违约缘由'))
  assert.doesNotMatch(renderedZh, /evidenceMarker-never-leak|"pov"|"protagonist"|"physicalState"/)

  const renderedEn = formatWritingMemory(memory, 'en', { establishedPov: 'first' })
  assert.match(renderedEn, /\[Previous Chapter Handoff State\]/)
  assert.match(renderedEn, /\[Present \/ Relevant Characters: Injuries & Psychology\]/)
  assert.ok(renderedEn.includes(' (Aliases: 小晚) | 下属 | Physical/Injuries:'))
  assert.doesNotMatch(renderedEn, /evidenceMarker-never-leak|：|｜|（/)

  const outlineEn = writingOutline({ authorOutline: 'Lighthouse arc.' }, '第1章：修好铜灯。', 'en')
  assert.match(outlineEn, /^\[Author Long-Term Outline\]/)
})

test('P1: serialExtractionPrompt asks for chapter-end handoff states and advanced mode preserves confirmed POV', () => {
  const base = defaultSerialState('', '写一个克制的现代故事。', true)
  const extractPrompt = serialExtractionPrompt(base, 1, '他把戒尺放在桌面左侧。', true)
  assert.match(extractPrompt, /空间位置|身体姿态|衣物穿脱或暴露状态|动作悬停点/)

  const unconfirmed = defaultSerialState('', '写一个现代双人故事。', true)
  assert.equal(unconfirmed.povConfirmed, undefined)
  assert.equal(resolveEstablishedPov({ state: unconfirmed, advanced: true, brief: '现代背景。' }), undefined)

  const confirmedFromOpening = defaultSerialState('我攥紧门把，站在走廊尽头不敢喘气。', '现代背景。', true)
  assert.equal(confirmedFromOpening.pov, 'first')
  assert.equal(confirmedFromOpening.povConfirmed, true)
  assert.equal(resolveEstablishedPov({ state: confirmedFromOpening, advanced: true, brief: '现代背景。' }), 'first')

  const confirmedWithOtherWord = defaultSerialState('这里没有其他人，我站在门边，握紧了手中的钥匙。', '现代背景。', true)
  assert.equal(confirmedWithOtherWord.pov, 'first')
  assert.equal(confirmedWithOtherWord.povConfirmed, true)

  const thirdDetected = detectNarrativePov('她低头看着鞋尖，没有回嘴。他把门扣死后转身走近书桌。林晚退了半步，她只觉得脊背发凉。他冷冷看着她，没有多说一句话。')
  assert.equal(thirdDetected, 'third')

  const renderedAdv = formatWritingMemory(
    writingMemory(confirmedFromOpening, 2, '门把', true),
    'zh',
    { establishedPov: 'first' },
  )
  assert.match(renderedAdv, /第一人称/)
  assert.doesNotMatch(renderedAdv, /"pov"|"protagonist"/)
})

test('normalizeChapterTitle collapses whitespace and clamps overlong titles by Unicode code points', () => {
  assert.equal(normalizeChapterTitle(null), '')
  assert.equal(normalizeChapterTitle('   \n\t  '), '')
  assert.equal(normalizeChapterTitle('  第一章\n  核对凭证  '), '第一章 核对凭证')

  const exact = '字'.repeat(100)
  assert.equal(normalizeChapterTitle(exact), exact)

  const overlong = '字'.repeat(150)
  const clamped = normalizeChapterTitle(overlong)
  assert.equal([...clamped].length, 100)
  assert.ok(clamped.endsWith('…'))

  const emojiOverlong = '🔥'.repeat(120)
  const emojiClamped = normalizeChapterTitle(emojiOverlong)
  assert.equal([...emojiClamped].length, 100)
  assert.ok(emojiClamped.endsWith('…'))
})

test('serialMemoryCards clamps overlong character names and roles to database check limits', () => {
  const state = defaultSerialState('我核对凭证', '主角：林晚')
  state.characters.push({
    id: 'long-char',
    name: '角'.repeat(150),
    aliases: [],
    role: '职'.repeat(12000),
    evidence: { chapter: 1, quote: '主角' },
  })
  const cards = serialMemoryCards(state)
  assert.equal(cards.length, 1)
  assert.equal([...cards[0].name].length, 100)
  assert.ok(cards[0].name.endsWith('…'))
  assert.equal([...cards[0].content].length, 10000)
  assert.ok(cards[0].content.endsWith('…'))
})
