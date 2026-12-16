const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { normalizeVernacularDisciplineText } = loadTS('src/lib/prose-rules.ts')
const { filterProse, createLeadingChapterHeaderFilter } = loadTS('src/lib/prose-filter.ts')
const {
  SerialDeltaSchema,
  initialSerialState,
  defaultSerialState,
  serialExtractionPrompt,
  normalizeSerialDeltaShape,
  sanitizeDisciplineSpec,
  formatChapterPlanForWriting,
} = loadTS('src/lib/serial-continuity.ts')
const { inspectSpChapterQuality } = loadTS('src/lib/eval-judge.ts')
const { buildFinalChecklist } = loadTS('src/lib/prompts/shared.ts')

const plans = Array.from({ length: 5 }, (_, index) => ({
  chapter: index + 1,
  objective: `目标${index + 1}`,
  beats: [`事件${index + 1}`],
  requiredPayoffs: [],
}))

test('P2: normalizeVernacularDisciplineText and sanitizeDisciplineSpec eliminate formal buttocks/undress euphemisms', () => {
  const sample = '自己褪去衣物并褪下长裤，露出裸露的皮肤，臀峰到臀腿交界和臀沟都在左臀与右臀红肿范围内，甚至半边臀尖。'
  const cleaned = normalizeVernacularDisciplineText(sample)
  const filterResult = filterProse(cleaned, 'zh')
  const banned = filterResult.matches.filter(m =>
    m.patch.ruleId === 'formal-buttocks' ||
    m.patch.ruleId === 'formal-undress' ||
    m.patch.ruleId === 'euphemism-exposed-skin',
  )
  assert.deepEqual(banned, [])
  assert.match(cleaned, /脱掉衣服/)
  assert.match(cleaned, /脱下长裤/)
  assert.match(cleaned, /屁股和大腿交界处/)
  assert.match(cleaned, /屁股缝/)

  const dirtySpec = {
    trigger: '她私改凭证后站定',
    implement: '藤条',
    exposureAndPosition: '自己褪去长裤，露出光洁的肌肤，光着臀部伏在桌沿，露着臀峰和臀瓣',
    intensityArc: '前五下抽在左臀，后十下集中在臀腿交界处直到哭喊求饶',
    lectureAngle: '拆解她替人遮掩的心思',
    aftermathState: '双臀与臀尖红肿发烫，只能扶墙站立',
  }
  const cleanSpec = sanitizeDisciplineSpec(dirtySpec)
  for (const field of Object.values(cleanSpec)) {
    const ids = filterProse(field, 'zh').matches.map(m => m.patch.ruleId)
    assert.equal(ids.includes('formal-buttocks'), false)
    assert.equal(ids.includes('formal-undress'), false)
    assert.equal(ids.includes('euphemism-exposed-skin'), false)
  }

  const state = initialSerialState('third', '林晚', '核账立规', [
    { chapter: 1, objective: '立规', beats: ['确立条约', '签字收卷'], requiredPayoffs: [] },
    { chapter: 2, objective: '落刑', beats: ['质询隐瞒', '依约受罚'], requiredPayoffs: [], disciplineBeat: 'scene', disciplineSpec: dirtySpec },
    { chapter: 3, objective: '调查', beats: ['带伤核账', '发现差额'], requiredPayoffs: [] },
    { chapter: 4, objective: '加罚', beats: ['当场拿获', '更换藤条'], requiredPayoffs: [] },
    { chapter: 5, objective: '清算', beats: ['对质复盘', '定下观察期'], requiredPayoffs: [] },
  ])
  const renderedPlan = formatChapterPlanForWriting(state, 2, { locale: 'zh' })
  assert.doesNotMatch(renderedPlan, /臀峰|臀瓣|臀腿交界|臀部|褪去|光洁的肌肤/)
  const checklist = buildFinalChecklist('zh', { chapterGoal: '落实第2章惩罚', disciplineSpec: dirtySpec })
  assert.doesNotMatch(checklist, /臀峰|臀瓣|臀腿交界|臀部|褪去|光洁的肌肤/)
})

test('P2: ensureChapterPlan sanitizes euphemistic disciplineSpec fields emitted by planner model', async () => {
  const state = defaultSerialState('林晚站在桌前。', '主角：林晚。严格规矩契约。')
  state.chapterPlans = [
    { chapter: 1, objective: '立规', beats: ['签约立规', '留存隐患'], requiredPayoffs: [], disciplineBeat: 'tension' },
  ]
  const admin = {
    rpc: async (_name, args) => {
      const persistedPlan = {
        chapter: args.p_plan.chapter,
        objective: args.p_plan.objective,
        beats: args.p_plan.beats,
        requiredPayoffs: args.p_plan.requiredPayoffs,
      }
      return {
        data: [{ status: 'stored', serial_state: { ...state, chapterPlans: [...state.chapterPlans, persistedPlan] } }],
        error: null,
      }
    },
  }
  const { ensureChapterPlan } = loadTS('src/lib/chapter-planning.ts', {
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test-model' }) },
    ai: {
      generateText: async () => ({
        text: JSON.stringify({
          objective: '核账对质并依约责罚',
          beats: ['当面拿出原件', '按契约责罚并记录结果'],
          requiredPayoffs: ['确立周五汇报制度'],
          disciplineBeat: 'scene',
          disciplineSpec: {
            trigger: '隐瞒异常单据',
            implement: '紫檀木尺',
            exposureAndPosition: '自己褪下裤子伏在桌沿，光着臀峰到臀腿交界',
            intensityArc: '二十下抽在双臀上直到哭出声',
            lectureAngle: '点破她企图蒙混过关的心态',
            aftermathState: '后臀红肿，无法安稳坐下',
          },
        }),
        finishReason: 'stop',
        usage: {},
      }),
    },
  })

  const res = await ensureChapterPlan({
    admin,
    storyId: '00000000-0000-4000-8000-000000000001',
    userId: 'owner',
    sequence: 2,
    directions: '本章第一次正式破规受罚。',
    premise: '严格规矩契约。',
    settings: { serialState: state, creationMode: 'tag', tagIds: ['sp', 'ruler'], language: 'zh' },
  })
  assert.equal(res.ok, true)
  const plan2 = res.state.chapterPlans.find(p => p.chapter === 2)
  assert.ok(plan2?.disciplineSpec)
  const combinedSpec = Object.values(plan2.disciplineSpec).join(' ')
  assert.doesNotMatch(combinedSpec, /臀峰|臀腿交界|双臀|后臀|褪下/)
})

test('P2: normalizeSerialDeltaShape repairs quirky deepseek-v4.1-flash outputs while keeping quotes verbatim', () => {
  const quoteButt = '左臀峰到臀腿交界肿起五道红棱，自己脱了裤子站在水泥地上。'
  const raw = {
    resolvedThreads: [
      {},
      { id: 'thread-voucher', evidence: { chapter: '2', quote: '原件交回桌面' } },
    ],
    disciplineLog: [{
      id: 'd2',
      chapter: '2',
      reason: '隐瞒差额',
      by: '沈知秋',
      to: '林晚',
      implement: null,
      position: '光着臀峰趴在桌沿',
      location: '档案室',
      severity: '重度',
      interrupted: 'false',
      witnesses: ['王岚', null],
      aftercare: null,
      evidence: { chapter: 2, quote: quoteButt },
    }],
    injuries: [{
      id: 'i2',
      who: '林晚',
      area: '臀峰至臀腿交界',
      severity: '中度红肿',
      sinceChapter: '2',
      expectedHealChapter: null,
      healedBy: {},
      evidence: { chapter: 2, quote: quoteButt },
    }],
    houseRules: [{
      id: 'r1',
      rule: '异常凭证必须当日上报',
      setBy: null,
      escalation: '',
      violations: [{ chapter: '2', quote: '原件交回桌面' }],
      evidence: { chapter: 1, quote: '签下三条契约细则' },
    }],
    pendingPunishments: [{
      id: 'p1',
      who: '林晚',
      owedTo: null,
      description: '补写检讨',
      amount: null,
      dueTrigger: '',
      evidence: { chapter: 2, quote: '原件交回桌面' },
    }],
    relationships: [{
      id: 'rel1',
      pair: ['沈知秋', '林晚'],
      stage: '严厉监管',
      trust: '1',
      lastShift: { chapter: 2, quote: '信任跌至冰点' },
    }],
  }

  const normalized = normalizeSerialDeltaShape(raw, 2)
  const parsed = SerialDeltaSchema.parse(normalized)
  assert.equal(parsed.resolvedThreads.length, 1)
  assert.equal(parsed.resolvedThreads[0].key, 'thread-voucher')
  assert.equal(parsed.resolvedThreads[0].resolvedBy.chapter, 2)

  assert.equal(parsed.disciplineLog[0].chapter, 2)
  assert.equal(parsed.disciplineLog[0].severity, 'heavy')
  assert.equal(parsed.disciplineLog[0].interrupted, false)
  assert.equal(parsed.disciplineLog[0].implement, undefined)
  assert.doesNotMatch(parsed.disciplineLog[0].position, /臀/)
  assert.equal(parsed.disciplineLog[0].evidence.quote, quoteButt)

  assert.equal(parsed.injuries[0].sinceChapter, 2)
  assert.equal(parsed.injuries[0].expectedHealChapter, undefined)
  assert.equal(parsed.injuries[0].healedBy, undefined)
  assert.equal(parsed.injuries[0].area, '屁股至屁股和大腿交界处')
  assert.equal(parsed.injuries[0].evidence.quote, quoteButt)

  assert.equal(parsed.houseRules[0].setBy, undefined)
  assert.equal(parsed.houseRules[0].violations.length, 1)
  assert.equal(parsed.houseRules[0].violations[0].chapter, 2)

  assert.equal(parsed.relationships[0].trust, 1)
})

test('P2: serialExtractionPrompt instructs recording signed discipline rules into houseRules', () => {
  const state = initialSerialState('third', '林晚', '建立规矩', plans)
  const prompt = serialExtractionPrompt(state, 1, '两人签下《复核纪律契约》。', false)
  assert.match(prompt, /惩戒契约.*houseRules|houseRules/)
  assert.match(prompt, /resolvedThreads 仅含/)
})

test('P2: inspectSpChapterQuality flags counting loopholes and multi-digit quoted counting without false positives', () => {
  const loopholeProse = '沈知秋冷笑：“自己数着，不算你报数。”木尺落下后，林晚咬着牙挤出声：“第十一。”“第十四。”“十九。”'
  const findings = inspectSpChapterQuality(loopholeProse, null, 2)
  const lectureIssues = findings.filter(f => f.dimension === 'lectureFit')
  assert.ok(lectureIssues.length >= 1)

  const multiDigitOnly = '木尺一下下落在光着的屁股上，林晚抽着气挤出声：“第十一。”又挨两下，她哭着说：“第十四。”紧接着是：“十九。”'
  const multiFindings = inspectSpChapterQuality(multiDigitOnly, null, 2)
  assert.ok(multiFindings.some(f => f.dimension === 'lectureFit'))

  const cleanDialogue = '王岚看着表格说：“一箱多记了四盒。”林晚回她：“三号单据我已经核对了。”后来陈姐也问：“十点能整理完吗？”'
  const cleanFindings = inspectSpChapterQuality(cleanDialogue, null, 2)
  assert.equal(cleanFindings.some(f => f.dimension === 'lectureFit'), false)
})

test('P2: createLeadingChapterHeaderFilter strips stray leading headers and filterProse flags chapter-header-stray', () => {
  assert.ok(filterProse('章\n\n沈知秋放下文件。', 'zh').matches.some(m => m.patch.ruleId === 'chapter-header-stray'))

  const f1 = createLeadingChapterHeaderFilter(true)
  assert.equal(f1.push('章') + f1.push('\n\n') + f1.push('沈知秋放下文件。') + f1.flush(), '沈知秋放下文件。')

  const f2 = createLeadingChapterHeaderFilter(true)
  assert.equal(f2.push('第1章 立规试探\n\n') + f2.push('林晚推门进来。') + f2.flush(), '林晚推门进来。')

  const f3 = createLeadingChapterHeaderFilter(true)
  const out3 = f3.push('章经理走进办公室。') + f3.flush()
  assert.equal(out3, '章经理走进办公室。')

  const f4 = createLeadingChapterHeaderFilter(true)
  const out4 = f4.push('第一段就这么开始。\n\n') + f4.flush()
  assert.equal(out4, '第一段就这么开始。\n\n')

  const f5 = createLeadingChapterHeaderFilter(true)
  assert.equal(f5.push('章') + f5.flush(), '章')
})
