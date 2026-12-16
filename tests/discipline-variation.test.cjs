const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const {
  VARIATION_POOLS,
  classifyVariationOptions,
  collectDisciplineHistory,
  planDisciplineVariation,
  formatVariationDirective,
  findSpecCollisions,
  formatCollisionRepairNote,
  textSimilarity,
} = loadTS('src/lib/discipline-variation.ts')
const { defaultSerialState, formatChapterPlanForWriting } = loadTS('src/lib/serial-continuity.ts')
const { buildFinalChecklist } = loadTS('src/lib/prompts/shared.ts')
const { DISCIPLINE_EXEMPLARS, selectDisciplineExemplar } = loadTS('src/lib/prompts/discipline-exemplars.ts')
const { punishmentBriefLines } = loadTS('src/lib/prompts/discipline-brief.ts')
const { PROSE_RULES } = loadTS('src/lib/prose-rules.ts')

function logEntry(chapter, extra = {}) {
  return {
    id: `d${chapter}`,
    chapter,
    reason: '数据延迟提交',
    by: '沈知秋',
    to: '林晚',
    severity: 'medium',
    witnesses: [],
    evidence: { chapter, quote: '光着屁股挨了十下' },
    ...extra,
  }
}

const baseSpec = {
  trigger: '复核单据时发现私改签字日期并隐瞒不报',
  implement: '紫檀戒尺',
  exposureAndPosition: '自己脱了裤子光着屁股趴在书桌沿上',
  intensityArc: '前三记立规慢打，中段针对隐瞒原因加重力度至哭出声，最后两记定格余痛',
  lectureAngle: '拆解她宁可担责也要替副手遮掩的侥幸心理',
  aftermathState: '屁股上留下清晰红肿尺印，当晚只能侧躺或扶桌站立',
}

test('classification recognises options across simplified, traditional, English and Japanese text', () => {
  assert.deepEqual(classifyVariationOptions('implement', '紫檀戒尺'), ['ruler'])
  assert.deepEqual(classifyVariationOptions('implement', '一根藤條'), ['cane'])
  assert.deepEqual(classifyVariationOptions('implement', 'a leather belt'), ['belt'])
  assert.deepEqual(classifyVariationOptions('implement', 'スリッパ'), ['slipper'])
  assert.deepEqual(classifyVariationOptions('location', '她把他叫进书房'), ['study'])
  assert.deepEqual(classifyVariationOptions('tone', '盛怒之下厉声呵斥'), ['rage'])
  assert.deepEqual(classifyVariationOptions('implement', '没有任何刑具信息'), [])
  // ASCII keywords respect word boundaries; stems cover inflections.
  assert.deepEqual(classifyVariationOptions('trigger', 'she had to translate the plate'), [])
  assert.deepEqual(classifyVariationOptions('tone', 'parked in the garage'), [])
  assert.deepEqual(classifyVariationOptions('tone', 'a sarcastic smile'), ['sarcastic'])
  assert.deepEqual(classifyVariationOptions('trigger', 'he lied about the deadline'), ['lie', 'late'])
  assert.deepEqual(classifyVariationOptions('location', 'she studied him'), [])
  assert.deepEqual(classifyVariationOptions('implement', undefined), [])
  for (const [dimension, options] of Object.entries(VARIATION_POOLS)) {
    assert.equal(new Set(options.map(option => option.id)).size, options.length, `${dimension} option ids are unique`)
  }
})

test('history prefers ledger entries, backfills from plan specs, and ignores the current and later chapters', () => {
  const state = defaultSerialState('林晚低头站在桌前。', '主角：林晚。')
  state.disciplineLog = [
    logEntry(1, { implement: '木尺', location: '书房', lectureAngle: '守时底线' }),
    logEntry(4, { implement: '皮带' }),
  ]
  state.chapterPlans = [
    { chapter: 1, objective: 'a', beats: ['b'], requiredPayoffs: [], disciplineSpec: { ...baseSpec, location: '客厅' } },
    { chapter: 2, objective: 'a', beats: ['b'], requiredPayoffs: [], disciplineSpec: { ...baseSpec, implement: '藤条' } },
    { chapter: 3, objective: 'a', beats: ['b'], requiredPayoffs: [], disciplineSpec: { ...baseSpec, implement: '衣架' } },
  ]
  const history = collectDisciplineHistory(state, 3)
  assert.deepEqual(history.map(item => item.chapter), [1, 2])
  assert.equal(history[0].implement, '木尺', 'ledger wins over the plan spec')
  assert.equal(history[0].location, '书房', 'ledger wins over the plan spec')
  assert.equal(history[0].position, baseSpec.exposureAndPosition, 'missing ledger fields are backfilled from the plan spec')
  assert.equal(history[0].intensityArc, baseSpec.intensityArc)
  assert.equal(history[1].implement, '藤条', 'a chapter the ledger missed falls back to the plan spec')
})

test('plan excludes recently used options in every enforced dimension and proposes a fresh target', () => {
  const history = [
    { chapter: 1, implement: '戒尺', position: '趴在书桌沿', location: '书房', tone: '暴怒', trigger: '说谎隐瞒', aftermath: '红肿难坐' },
    { chapter: 2, implement: '藤条', position: '扶墙站着', location: '客厅', tone: '冷处理', trigger: '迟到', aftermath: '上药' },
  ]
  const plan = planDisciplineVariation({ history, sequence: 3, seed: 'story-a' })
  assert.deepEqual([...plan.implement.excludedIds].sort(), ['cane', 'ruler'])
  assert.deepEqual([...plan.location.excludedIds].sort(), ['living', 'study'])
  assert.deepEqual([...plan.tone.excludedIds].sort(), ['cold', 'rage'])
  assert.deepEqual([...plan.trigger.excludedIds].sort(), ['late', 'lie'])
  for (const dimension of ['implement', 'position', 'location', 'tone']) {
    assert.ok(plan[dimension].targetId, `${dimension} gets a target`)
    assert.ok(!plan[dimension].excludedIds.includes(plan[dimension].targetId), `${dimension} target is not excluded`)
  }
  assert.equal(plan.trigger.targetId, undefined, 'trigger is exclusion-only')
  assert.equal(plan.aftermath.targetId, undefined, 'aftermath is exclusion-only')
  const again = planDisciplineVariation({ history, sequence: 3, seed: 'story-a' })
  assert.deepEqual(again, plan, 'planning is deterministic')
})

test('feeding each chapter target back as history never repeats a prescriptive dimension inside its window', () => {
  const history = []
  const seen = { implement: [], position: [], location: [], tone: [] }
  const labelOf = (dimension, id) => VARIATION_POOLS[dimension].find(option => option.id === id).label
  for (let sequence = 1; sequence <= 40; sequence++) {
    const plan = planDisciplineVariation({ history, sequence, seed: 'long-story' })
    const item = { chapter: sequence }
    for (const dimension of Object.keys(seen)) {
      const id = plan[dimension].targetId ?? VARIATION_POOLS[dimension][sequence % VARIATION_POOLS[dimension].length].id
      item[dimension] = labelOf(dimension, id)
      seen[dimension].push(id)
    }
    history.push(item)
  }
  const windows = { implement: 4, position: 3, location: 3, tone: 3 }
  for (const [dimension, ids] of Object.entries(seen)) {
    for (let index = 1; index < ids.length; index++) {
      const recent = ids.slice(Math.max(0, index - windows[dimension]), index)
      assert.ok(!recent.includes(ids[index]), `${dimension} repeated ${ids[index]} at chapter ${index + 1}`)
    }
    assert.ok(new Set(ids).size >= Math.min(5, VARIATION_POOLS[dimension].length), `${dimension} actually varies`)
  }
})

test('different stories rotate through the pools in different orders', () => {
  const history = [{ chapter: 1, implement: '戒尺' }]
  const targets = new Set()
  for (const seed of ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']) {
    targets.add(planDisciplineVariation({ history, sequence: 2, seed }).implement.targetId)
  }
  assert.ok(targets.size >= 3, `expected seeds to diversify targets, got ${[...targets]}`)
})

test('no directive targets are prescribed before any discipline history exists', () => {
  const plan = planDisciplineVariation({ history: [], sequence: 1, seed: 'x' })
  for (const dimension of ['implement', 'position', 'location', 'tone']) assert.equal(plan[dimension].targetId, undefined)
  const directive = formatVariationDirective(plan, false)
  assert.doesNotMatch(directive, /硬约束/)
  assert.match(directive, /turningPoint/)
  assert.match(directive, /location/)
})

test('author instructions pin a dimension: single option is never excluded, several options rotate among themselves', () => {
  const history = [{ chapter: 1, implement: '戒尺' }, { chapter: 2, implement: '戒尺' }]
  const pinned = planDisciplineVariation({ history, sequence: 3, seed: 's', authorFocus: '本章只用戒尺。' })
  assert.equal(pinned.implement.enforced, false)
  assert.deepEqual(pinned.implement.excludedIds, [])
  assert.equal(pinned.implement.targetId, undefined)
  assert.deepEqual(findSpecCollisions(baseSpec, pinned, history).filter(item => item.dimension === 'implement'), [])

  const pair = planDisciplineVariation({ history: [{ chapter: 1, implement: '戒尺' }], sequence: 2, seed: 's', authorFocus: '刑具在戒尺和藤条里选。' })
  assert.equal(pair.implement.enforced, true)
  assert.equal(pair.implement.targetId, 'cane')
  assert.deepEqual(pair.implement.excludedIds, ['ruler'])

  const fromPremise = planDisciplineVariation({ history, sequence: 3, seed: 's', settingText: '家规用戒尺，不用别的。' })
  assert.equal(fromPremise.implement.enforced, false, 'story settings pin the implement dimension')
  const premiseOnLocation = planDisciplineVariation({ history: [{ chapter: 1, location: '书房' }], sequence: 2, seed: 's', settingText: '故事发生在书房。' })
  assert.equal(premiseOnLocation.location.enforced, true, 'story settings do not pin other dimensions')
})

test('when every allowed option was used recently the plan relaxes to "not the previous scene" and picks the least recently used', () => {
  const history = [
    { chapter: 1, implement: '戒尺' },
    { chapter: 2, implement: '藤条' },
  ]
  const plan = planDisciplineVariation({ history, sequence: 3, seed: 's', authorFocus: '刑具只在戒尺和藤条之间选。' })
  assert.deepEqual(plan.implement.excludedIds, ['cane'])
  assert.equal(plan.implement.targetId, 'ruler')
})

test('collision check flags banned options and near-duplicate wording, and passes a genuinely different scene', () => {
  const history = [
    { chapter: 1, implement: '戒尺', position: '趴在书桌沿', location: '书房', tone: '暴怒', trigger: '隐瞒', aftermath: '红肿', lectureAngle: baseSpec.lectureAngle, intensityArc: baseSpec.intensityArc },
    { chapter: 2, implement: '藤条', position: '扶墙站着', location: '客厅', tone: '冷处理', trigger: '迟到' },
  ]
  const plan = planDisciplineVariation({ history, sequence: 3, seed: 's' })

  const repeated = findSpecCollisions(baseSpec, plan, history)
  const dimensions = repeated.map(item => item.dimension)
  assert.ok(dimensions.includes('implement'), 'banned implement is flagged')
  assert.ok(dimensions.includes('position'), 'banned posture is flagged')
  assert.ok(dimensions.includes('similarity'), 'copied lecture angle / intensity arc is flagged')

  const fresh = findSpecCollisions({
    trigger: '替同伴垫付款项后谎称是自己出的钱',
    implement: '一把旧木勺',
    exposureAndPosition: '被命令把裤子脱到脚踝，弯腰扶着膝盖站在厨房灶台边',
    intensityArc: '先在原地罚站两分钟，再被一下一下慢打，最后一记停在最疼的地方',
    lectureAngle: '拿她上次的保证原话逐句对质',
    aftermathState: '两人谁也不说话，她得把检讨写完才能睡',
    location: '厨房',
    tone: '讥讽挖苦',
  }, plan, history)
  assert.deepEqual(fresh, [])

  const note = formatCollisionRepairNote(repeated)
  assert.match(note, /变化冲突修复要求/)
  for (const item of repeated) assert.ok(note.includes(item.detail))
})

test('a spec that merely mentions a banned option next to a new one is not a collision', () => {
  const history = [{ chapter: 1, implement: '戒尺' }]
  const plan = planDisciplineVariation({ history, sequence: 2, seed: 's' })
  const spec = { ...baseSpec, implement: '这次不用上次的戒尺，改用藤条' }
  assert.deepEqual(findSpecCollisions(spec, plan, history).filter(item => item.dimension === 'implement'), [])
})

test('text similarity is symmetric, bounded, and low for unrelated text', () => {
  assert.equal(textSimilarity('同样的一句话', '同样的一句话'), 1)
  assert.equal(textSimilarity('', 'x'), 0)
  assert.ok(textSimilarity('拆解隐瞒背后的侥幸心理', '厨房里没有一盏灯亮着') < 0.1)
  assert.equal(textSimilarity('甲乙丙丁戊', '丙丁戊己庚'), textSimilarity('丙丁戊己庚', '甲乙丙丁戊'))
})

test('the variation directive names banned options and asks for the scene-card fields', () => {
  const history = [{ chapter: 1, implement: '戒尺', location: '书房', trigger: '说谎' }]
  const plan = planDisciplineVariation({ history, sequence: 2, seed: 's' })
  const directive = formatVariationDirective(plan, true)
  assert.match(directive, /本章变化硬约束/)
  assert.match(directive, /刑具：优先选用「[^」]+」；近期已用，本章禁止再选：「戒尺\/木尺」/)
  assert.match(directive, /场景地点：优先选用/)
  assert.match(directive, /诱因类型：近期已用，本章不得再是：「说谎隐瞒」/)
  assert.match(directive, /location.*tone.*turningPoint/)
})

test('scene-card extras survive schema parsing and are rendered in the chapter plan and checklist, legacy specs unchanged', () => {
  const extras = { location: '厨房', tone: '讥讽挖苦', turningPoint: '受罚者当众翻出对方也撒过的谎，施罚者停手半分钟' }
  const spec = { ...baseSpec, ...extras }
  const state = defaultSerialState('林晚低头站在桌前。', '主角：林晚。')
  state.chapterPlans = [{ chapter: 2, objective: '清算', beats: ['当面对质'], requiredPayoffs: [], disciplineBeat: 'scene', disciplineSpec: spec }]

  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const text = formatChapterPlanForWriting(state, 2, { locale })
    assert.ok(text.includes('厨房') && text.includes('讥讽挖苦') && text.includes('停手半分钟'), `${locale} plan block carries the extras`)
  }
  state.chapterPlans[0].disciplineSpec = baseSpec
  assert.doesNotMatch(formatChapterPlanForWriting(state, 2, { locale: 'zh' }), /场景地点|施罚者情绪基调|本场转折/)

  const checklist = buildFinalChecklist('zh', { chapterGoal: '清算', disciplineSpec: spec })
  assert.match(checklist, /本场设定：施罚者基调「讥讽挖苦」/)
  assert.match(checklist, /转折「受罚者当众翻出/)
  assert.match(checklist, /篇幅分配/)
  assert.match(checklist, /范文锚点/)
  assert.match(checklist, /哟，这就是你说的/, 'sarcastic tone selects the sarcastic exemplar')
})

test('exemplar anchors: tone selects the matching register, unknown tone falls back stably, other locales stay empty', () => {
  const pool = DISCIPLINE_EXEMPLARS.zh
  const toneOptionIds = new Set(VARIATION_POOLS.tone.map(option => option.id))
  assert.equal(new Set(pool.map(item => item.id)).size, pool.length)
  for (const exemplar of pool) {
    assert.ok(toneOptionIds.has(exemplar.tone), `${exemplar.id} maps to a real tone option`)
    assert.ok(exemplar.text.length >= 200 && exemplar.text.length <= 450, `${exemplar.id} length ${exemplar.text.length}`)
    assert.ok(exemplar.demonstrates.length > 0)
  }
  assert.equal(new Set(pool.map(item => item.tone)).size, toneOptionIds.size, 'one exemplar per tone option')

  assert.equal(selectDisciplineExemplar('zh', { tone: '冷暴力' }).id, 'zh-cold')
  assert.equal(selectDisciplineExemplar('zh', { lectureAngle: '失望地看着他' }).id, 'zh-disappointed')
  const a = selectDisciplineExemplar('zh', { trigger: '甲', implement: '乙' })
  assert.equal(selectDisciplineExemplar('zh', { trigger: '甲', implement: '乙' }).id, a.id, 'fallback is stable')
  for (const locale of ['zh-TW', 'en', 'ja']) assert.equal(selectDisciplineExemplar(locale, { tone: '暴怒' }), undefined)
})

test('exemplars follow the project’s own prose rules: no euphemisms, no count-the-strokes template', () => {
  const euphemismIds = new Set(['formal-buttocks', 'formal-undress', 'euphemism-exposed-skin'])
  const rules = PROSE_RULES.filter(rule => euphemismIds.has(rule.id))
  assert.ok(rules.length > 0)
  for (const exemplar of DISCIPLINE_EXEMPLARS.zh) {
    for (const rule of rules) {
      const pattern = rule.pattern instanceof RegExp ? new RegExp(rule.pattern.source, rule.pattern.flags.replace('g', '')) : null
      if (pattern) assert.doesNotMatch(exemplar.text, pattern, `${exemplar.id} trips ${rule.id}`)
    }
    assert.doesNotMatch(exemplar.text, /报数|数着|复述规矩|重复为什么挨打/, `${exemplar.id} must not model the counting template`)
    assert.match(exemplar.text, /光(着)?屁股/, `${exemplar.id} uses the direct wording`)
  }
})

test('the punishment brief is per-locale, optional, and silent without a spec', () => {
  assert.deepEqual(punishmentBriefLines(undefined, 'zh'), [])
  const spec = { ...baseSpec, tone: '暴怒', location: '书房', turningPoint: '被突然来电打断后继续' }
  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const lines = punishmentBriefLines(spec, locale)
    assert.ok(lines.length >= 2, `${locale} has scene + proportion lines`)
    assert.ok(lines.join('\n').includes('被突然来电打断后继续'), `${locale} carries the turning point`)
  }
  assert.equal(punishmentBriefLines(baseSpec, 'zh').filter(line => line.includes('本场设定')).length, 0, 'legacy spec has no scene card line')
  assert.equal(punishmentBriefLines(baseSpec, 'zh').filter(line => line.includes('范文锚点')).length, 1, 'but still gets an exemplar')
  assert.equal(punishmentBriefLines(baseSpec, 'en').filter(line => line.includes('Space')).length, 1)
})

// ---- ensureChapterPlan integration: directive in prompt, collision gate with one targeted retry ----

const freshSpec = {
  trigger: '替同伴垫付款项后谎称是自己出的钱',
  implement: '一把旧木勺',
  exposureAndPosition: '被命令把裤子脱到脚踝，弯腰扶着膝盖站在厨房灶台边',
  intensityArc: '先在原地罚站两分钟，再一下一下慢打，最后一记停在最疼的地方',
  lectureAngle: '拿她上次的保证原话逐句对质',
  aftermathState: '两人谁也不说话，她得把检讨写完才能睡',
  location: '厨房',
  tone: '讥讽挖苦',
  turningPoint: '她当众翻出对方也撒过的谎，施罚者停手半分钟',
}
const collidingSpec = { ...baseSpec, implement: '紫檀戒尺', exposureAndPosition: '自己脱了裤子光着屁股趴在书桌沿上' }

function planFixture(replies, { priorEntries } = {}) {
  const state = defaultSerialState('林晚低头站在桌前。', '主角：林晚。严格家法与规矩契约。')
  state.disciplineLog = priorEntries ?? [
    logEntry(1, { implement: '戒尺', position: '趴在书桌沿', location: '书房', lectureAngle: '暴怒之下的守时底线' }),
    logEntry(2, { implement: '藤条', position: '扶墙站着', location: '客厅', lectureAngle: '冷处理后的欺瞒后果' }),
  ]
  const prompts = []
  const admin = {
    rpc: async (_name, args) => ({
      data: [{ status: 'stored', serial_state: { ...state, chapterPlans: [...state.chapterPlans, args.p_plan] } }],
      error: null,
    }),
  }
  const { ensureChapterPlan } = loadTS('src/lib/chapter-planning.ts', {
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test-model' }) },
    ai: {
      generateText: async opts => {
        prompts.push(opts.prompt)
        const reply = replies[Math.min(prompts.length - 1, replies.length - 1)]
        if (reply instanceof Error) throw reply
        return { text: JSON.stringify({ objective: '当面清算并执行家法', beats: ['拆穿隐瞒', '按规格受罚并交代余波'], requiredPayoffs: [], disciplineBeat: 'scene', disciplineSpec: reply }), finishReason: 'stop', usage: {} }
      },
    },
  })
  const run = () => ensureChapterPlan({
    admin, storyId: '00000000-0000-4000-8000-000000000001', userId: 'owner', sequence: 3,
    directions: '本章按家法正式责罚林晚。', premise: '严格家法与规矩契约。',
    settings: { serialState: state, creationMode: 'tag', tagIds: ['sp'], language: 'zh' },
  })
  return { run, prompts, state }
}

test('chapter planning injects the hard-exclusion directive and keeps a non-colliding plan after one call', async () => {
  const { run, prompts } = planFixture([freshSpec])
  const result = await run()
  assert.equal(result.ok, true)
  assert.equal(prompts.length, 1)
  assert.match(prompts[0], /本章变化硬约束/)
  assert.match(prompts[0], /本章禁止再选：「戒尺\/木尺」「藤条\/竹条」/)
  assert.match(prompts[0], /场景地点：优先选用/)
  assert.deepEqual(result.state.chapterPlans.find(plan => plan.chapter === 3).disciplineSpec, freshSpec)
})

test('a colliding plan triggers exactly one targeted retry and the better spec is persisted', async () => {
  const { run, prompts } = planFixture([collidingSpec, freshSpec])
  const result = await run()
  assert.equal(result.ok, true)
  assert.equal(prompts.length, 2)
  assert.match(prompts[1], /变化冲突修复要求/)
  assert.match(prompts[1], /刑具「戒尺\/木尺」近期已用过/)
  assert.match(prompts[1], /\[上一次返回\]/)
  assert.deepEqual(result.state.chapterPlans.find(plan => plan.chapter === 3).disciplineSpec, freshSpec)
})

test('if the retry is no better, or fails, the first valid plan is kept and the chapter still plans', async () => {
  const stillColliding = planFixture([collidingSpec, collidingSpec])
  const kept = await stillColliding.run()
  assert.equal(kept.ok, true)
  assert.equal(stillColliding.prompts.length, 2)
  assert.deepEqual(kept.state.chapterPlans.find(plan => plan.chapter === 3).disciplineSpec, collidingSpec)

  const failing = planFixture([collidingSpec, new Error('provider exploded')])
  const survived = await failing.run()
  assert.equal(survived.ok, true)
  assert.equal(failing.prompts.length, 2)
  assert.deepEqual(survived.state.chapterPlans.find(plan => plan.chapter === 3).disciplineSpec, collidingSpec)
})

test('planning without discipline history has no exclusions to enforce and never retries', async () => {
  const { run, prompts } = planFixture([collidingSpec], { priorEntries: [] })
  const result = await run()
  assert.equal(result.ok, true)
  assert.equal(prompts.length, 1)
  assert.doesNotMatch(prompts[0], /本章变化硬约束/)
  assert.match(prompts[0], /turningPoint/)
})
