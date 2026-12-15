const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { initialSerialState } = loadTS('src/lib/serial-continuity.ts')
const { writingMemory, formatWritingMemory, SP_DISCIPLINE_CONTINUITY_BUDGET, SP_ANTI_REPEAT_BUDGET } = loadTS('src/lib/memory-context.ts')
const { DISCIPLINE_STRUCTURES, selectNextDisciplineStructure, formatRecentDisciplineSummary } = loadTS('src/lib/prompts/discipline-structures.ts')
const { analyzeDisciplineContext, getDisciplineCraftGuidance } = loadTS('src/lib/prompts/shared.ts')
const { getPromptProvider } = loadTS('src/lib/prompts/index.ts')
const { advancedWritingSystem } = loadTS('src/lib/prompts/advanced.ts')
const { enforceContextBudget } = loadTS('src/lib/context-budget.ts')

const plans = Array.from({ length: 5 }, (_, index) => ({
  chapter: index + 1,
  objective: `目标${index + 1}`,
  beats: [`事件${index + 1}`],
  requiredPayoffs: [],
}))

function stateWithThreePunishments() {
  const s = initialSerialState('third', '林晚', '在高压规训下查清账目真相', plans)
  s.lastReviewedChapter = 3
  s.disciplineLog = [
    {
      id: 'd1',
      chapter: 1,
      reason: '数据延迟提交',
      by: '沈知秋',
      to: '林晚',
      implement: '木尺',
      position: '趴在书桌沿',
      location: '书房',
      severity: 'medium',
      witnesses: [],
      lectureAngle: '守时底线',
      structure: 'cold-burst',
      evidence: { chapter: 1, quote: '光着屁股挨了十下木尺' },
    },
    {
      id: 'd2',
      chapter: 2,
      reason: '隐瞒签字漏洞',
      by: '沈知秋',
      to: '林晚',
      implement: '藤条',
      position: '扶着椅背站立',
      location: '会议室',
      severity: 'heavy',
      witnesses: [],
      lectureAngle: '欺瞒后果',
      structure: 'interrupted',
      evidence: { chapter: 2, quote: '藤条抽在后臀上' },
    },
    {
      id: 'd3',
      chapter: 3,
      reason: '再次逾越门禁',
      by: '沈知秋',
      to: '林晚',
      implement: '皮带',
      position: '跪在绒垫上',
      location: '偏厅',
      severity: 'heavy',
      witnesses: [],
      lectureAngle: '契约信任',
      structure: 'punish-then-question',
      evidence: { chapter: 3, quote: '皮带抽在红肿处' },
    },
  ]
  s.injuries = [{
    id: 'inj-butt',
    who: '林晚',
    area: '后臀与大腿交界',
    severity: '红肿发紫',
    sinceChapter: 3,
    expectedHealChapter: 6,
    evidence: { chapter: 3, quote: '皮带抽在红肿处' },
  }]
  s.houseRules = [{
    id: 'rule-honesty',
    rule: '所有原始凭证问题必须当日上报',
    setBy: '沈知秋',
    violations: [
      { chapter: 1, evidence: { chapter: 1, quote: '隐瞒未报' } },
      { chapter: 2, evidence: { chapter: 2, quote: '再次未报' } },
    ],
    escalation: '罚加倍并剥夺独立签字权',
    evidence: { chapter: 1, quote: '当日上报' },
  }]
  s.pendingPunishments = [{
    id: 'debt-ch2',
    who: '林晚',
    owedTo: '沈知秋',
    description: '第二章被打断后暂记的十五下藤条',
    amount: '15下藤条',
    dueTrigger: '月底结账后清算',
    evidence: { chapter: 2, quote: '暂记的十五下藤条' },
  }]
  s.relationships = [{
    id: 'rel-main',
    pair: ['沈知秋', '林晚'],
    stage: '高压监管与愧疚拉锯',
    trust: 3,
    lastShift: { chapter: 3, quote: '信任边界收紧' },
  }]
  return s
}

test('structure library exposes at least 8 structures and never repeats the last structure', () => {
  assert.ok(DISCIPLINE_STRUCTURES.length >= 8)
  for (const s of DISCIPLINE_STRUCTURES) {
    for (const loc of ['zh', 'zh-TW', 'en', 'ja']) {
      assert.ok(s.labels[loc].length > 0)
      assert.ok(s.outlines[loc].length > 10)
    }
  }
  const state = stateWithThreePunishments()
  const lastStructure = state.disciplineLog.at(-1).structure
  for (let seq = 4; seq <= 15; seq++) {
    const next = selectNextDisciplineStructure(state.disciplineLog, seq)
    assert.notEqual(next.id, lastStructure)
  }
})

test('three-punishment state injects injury, repeat houseRule, unpaid debt, relationship, anti-repeat summary, and non-repeating structure', () => {
  const state = stateWithThreePunishments()
  const memory = writingMemory(state, 4, '林晚 账目 沈知秋')
  const rendered = formatWritingMemory(memory, 'zh', { sequence: 4 })

  assert.match(rendered, /\[训诫连续性\]/)
  assert.match(rendered, /未痊愈伤势：林晚｜后臀与大腿交界/)
  assert.match(rendered, /生效家规：所有原始凭证问题必须当日上报｜已违规 2 次；累犯，应体现加重/)
  assert.match(rendered, /未结清欠账：林晚→沈知秋｜第二章被打断后暂记的十五下藤条/)
  assert.match(rendered, /关系阶段：沈知秋 \/ 林晚｜高压监管与愧疚拉锯/)
  assert.match(rendered, /\[近期惩罚摘要与本章避重建议/)
  assert.match(rendered, /木尺.*藤条.*皮带|刑具\(木尺、藤条、皮带\)/)

  const system = getPromptProvider('zh').getSystemPrompt({
    suppressDefaultTrope: false,
    recentDisciplineLog: state.disciplineLog,
    sequence: 4,
  })
  const lastDef = DISCIPLINE_STRUCTURES.find(s => s.id === state.disciplineLog.at(-1).structure)
  const suggested = selectNextDisciplineStructure(state.disciplineLog, 4)
  assert.notEqual(suggested.id, lastDef.id)
  assert.ok(system.includes(suggested.labels.zh))
  assert.ok(!system.includes(`【${lastDef.labels.zh}】`))
  assert.match(system, /禁止连续沿用上一次结构/)
})

test('negatesPunishment suppresses punishment guidance and anti-repeat suggestions while keeping injury and relationship continuity', () => {
  const state = stateWithThreePunishments()
  const discipline = analyzeDisciplineContext({
    creationMode: 'tag',
    latestDirection: '本章只写日常相处与复核账目，不要安排任何惩罚或打屁股。',
    sequence: 4,
  })
  assert.equal(discipline.negatesPunishment, true)
  assert.equal(discipline.suppressDisciplineGuidance, true)

  const system = getPromptProvider('zh').getSystemPrompt({
    suppressDefaultTrope: discipline.suppressDisciplineGuidance,
    recentDisciplineLog: state.disciplineLog,
    sequence: 4,
  })
  assert.doesNotMatch(system, /SP \/ 训诫题材专项技法指引/)
  assert.doesNotMatch(system, /本章建议惩戒结构/)

  const memory = writingMemory(state, 4, '林晚 复核账目')
  const rendered = formatWritingMemory(memory, 'zh', {
    negatesPunishment: discipline.negatesPunishment,
    sequence: 4,
  })
  assert.match(rendered, /\[训诫连续性\]/)
  assert.match(rendered, /未痊愈伤势：林晚/)
  assert.match(rendered, /关系阶段：沈知秋 \/ 林晚/)
  assert.doesNotMatch(rendered, /近期惩罚摘要与本章避重建议/)
})

test('advanced mode preserves baseline behavior without injecting SP ledger blocks', () => {
  const state = stateWithThreePunishments()
  const advMemory = writingMemory(state, 4, '林晚 账目', true)
  const advRendered = formatWritingMemory(advMemory, 'zh', { advanced: true, sequence: 4 })
  assert.equal(advMemory.disciplineContinuity, undefined)
  assert.deepEqual(advMemory.recentPunishments, [])
  assert.doesNotMatch(advRendered, /\[训诫连续性\]/)
  assert.doesNotMatch(advRendered, /近期惩罚摘要/)

  const advSuppressed = advancedWritingSystem('zh', { suppressDefaultTrope: true })
  assert.doesNotMatch(advSuppressed, /SP \/ 训诫题材专项技法指引/)
})

test('new SP continuity and anti-repeat blocks honor character budgets and never displace priority-1 instructions or prose', () => {
  const state = stateWithThreePunishments()
  for (let i = 0; i < 20; i++) {
    state.injuries.push({
      id: `extra-inj-${i}`,
      who: `人物${i}`,
      area: '背部',
      severity: '红肿擦伤'.repeat(8),
      sinceChapter: 1,
      evidence: { chapter: 1, quote: '伤情' },
    })
  }
  const memory = writingMemory(state, 4, '林晚', false, {
    maxDisciplineContinuityChars: 600,
    maxAntiRepeatChars: 400,
  })
  assert.ok(JSON.stringify(memory.disciplineContinuity).length <= 700)
  const summary = formatRecentDisciplineSummary(state.disciplineLog, 4, 'zh', 400)
  assert.ok(summary.length <= 400)
  assert.ok(SP_DISCIPLINE_CONTINUITY_BUDGET === 1600 && SP_ANTI_REPEAT_BUDGET === 900)

  const rendered = formatWritingMemory(memory, 'zh', { sequence: 4 })
  const budgeted = enforceContextBudget([
    { label: 'activeDirections', content: '作者指令：本章必须守住真相', priority: 1 },
    { label: 'existingProse', content: '已有正文：林晚站在窗前。'.repeat(20), priority: 1 },
    { label: 'memory', content: rendered, priority: 2 },
  ], 600)
  assert.equal(budgeted.sections.find(s => s.label === 'activeDirections').content, '作者指令：本章必须守住真相')
  assert.equal(budgeted.sections.find(s => s.label === 'existingProse').content, '已有正文：林晚站在窗前。'.repeat(20))
})

test('all four locales format discipline craft guidance and continuity without errors', () => {
  const state = stateWithThreePunishments()
  const memory = writingMemory(state, 4, '林晚')
  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const guidance = getDisciplineCraftGuidance(locale, { recentDisciplineLog: state.disciplineLog, sequence: 4 })
    const rendered = formatWritingMemory(memory, locale, { sequence: 4 })
    assert.ok(guidance.length > 50)
    assert.ok(rendered.length > 100)
  }
})
