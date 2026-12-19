const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { generationRpc } = require('./fixtures/generation-rpc.cjs')

const {
  ChapterPlanSchema,
  GeneratedChapterPlanSchema,
  defaultSerialState,
  formatChapterPlanForWriting,
  initialSerialState,
} = loadTS('src/lib/serial-continuity.ts')
const { buildFinalChecklist } = loadTS('src/lib/prompts/shared.ts')
const { chapterLengths, effectiveProseTarget } = loadTS('src/lib/chapter-lengths.ts')
const { inspectSpChapterQuality } = loadTS('src/lib/eval-judge.ts')

const storyId = '00000000-0000-4000-8000-000000000001'
const draftId = '00000000-0000-4000-8000-000000000010'
const req1 = '00000000-0000-4000-8000-000000000021'

const sampleSpec = {
  trigger: '复核单据时发现林晚私改签字日期并隐瞒不报',
  implement: '紫檀戒尺',
  exposureAndPosition: '自己脱了裤子光着屁股趴在书桌沿上',
  intensityArc: '前三记立规慢打，中段针对隐瞒原因加重力度至哭出声，最后两记定格余痛',
  lectureAngle: '拆解她宁可担责也要替副手遮掩的侥幸心理',
  aftermathState: '屁股上留下清晰红肿尺印，当晚只能侧躺或扶桌站立',
}

test('P1: ChapterPlanSchema & GeneratedChapterPlanSchema support optional disciplineSpec and preserve backward compatibility', () => {
  const withoutSpec = { chapter: 3, objective: '正面核账并立规', beats: ['拆穿签字漏洞', '交代后续要求'], requiredPayoffs: [] }
  assert.equal(ChapterPlanSchema.parse(withoutSpec).disciplineSpec, undefined)
  assert.equal(GeneratedChapterPlanSchema.parse(withoutSpec).disciplineSpec, undefined)

  const withSpec = { ...withoutSpec, disciplineBeat: 'scene', disciplineSpec: sampleSpec }
  assert.deepEqual(ChapterPlanSchema.parse(withSpec).disciplineSpec, sampleSpec)
  assert.deepEqual(GeneratedChapterPlanSchema.parse(withSpec).disciplineSpec, sampleSpec)
})

test('P1: ensureChapterPlan requests disciplineSpec on SP scene chapters, strips malformed partial specs, and overlays fields after 4-key RPC persist', async () => {
  const state = defaultSerialState('林晚低头站在桌前。', '主角：林晚。严格家法与规矩契约。')
  state.chapterPlans = [
    { chapter: 1, objective: '立规', beats: ['确立家法', '明确代价'], requiredPayoffs: [], disciplineBeat: 'tension' },
    { chapter: 2, objective: '试探', beats: ['隐瞒漏洞', '暗中观察'], requiredPayoffs: [], disciplineBeat: 'tension' },
  ]
  const promptsSeen = []
  const admin = {
    rpc: async (_name, args) => {
      // Simulate an older 4-key DB RPC response that omits disciplineBeat/disciplineSpec
      const fourKeyPlan = {
        chapter: args.p_plan.chapter,
        objective: args.p_plan.objective,
        beats: args.p_plan.beats,
        requiredPayoffs: args.p_plan.requiredPayoffs,
      }
      return {
        data: [{ status: 'stored', serial_state: { ...state, chapterPlans: [...state.chapterPlans, fourKeyPlan] } }],
        error: null,
      }
    },
  }

  let callCount = 0
  const { ensureChapterPlan } = loadTS('src/lib/chapter-planning.ts', {
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test-model' }) },
    ai: {
      generateText: async opts => {
        callCount++
        promptsSeen.push(opts.prompt)
        if (callCount === 1) {
          return {
            text: JSON.stringify({
              objective: '当面拆穿隐瞒并严格执行家法',
              beats: ['查出私改签字的凭证', '脱裤光屁股按规格受罚并交代余波'],
              requiredPayoffs: ['确立后续汇报底线'],
              disciplineBeat: 'scene',
              disciplineSpec: sampleSpec,
            }),
            finishReason: 'stop',
            usage: {},
          }
        }
        return {
          text: JSON.stringify({
            objective: '当面拆穿隐瞒并执行后续处理',
            beats: ['查出凭证漏洞', '当面敲定整改期限'],
            requiredPayoffs: [],
            disciplineBeat: 'scene',
            disciplineSpec: { trigger: 'x' }, // malformed partial spec should be stripped cleanly
          }),
          finishReason: 'stop',
          usage: {},
        }
      },
    },
  })

  const res1 = await ensureChapterPlan({
    admin,
    storyId,
    userId: 'owner',
    sequence: 3,
    directions: '本章按家法正式责罚林晚。',
    premise: '严格家法与规矩契约。',
    settings: { serialState: state, creationMode: 'tag', tagIds: ['sp', 'ruler'], language: 'zh' },
  })
  assert.equal(res1.ok, true)
  assert.match(promptsSeen[0], /\[惩戒执行规格规划\]/)
  assert.doesNotMatch(promptsSeen[0], /每章须包含训诫情节/)
  const savedPlan3 = res1.state.chapterPlans.find(p => p.chapter === 3)
  assert.equal(savedPlan3.disciplineBeat, 'scene')
  assert.deepEqual(savedPlan3.disciplineSpec, sampleSpec)

  const res2 = await ensureChapterPlan({
    admin,
    storyId,
    userId: 'owner',
    sequence: 4,
    directions: '本章按家法正式责罚林晚。',
    premise: '严格家法与规矩契约。',
    settings: { serialState: state, creationMode: 'tag', tagIds: ['sp', 'ruler'], language: 'zh' },
  })
  assert.equal(res2.ok, true)
  const savedPlan4 = res2.state.chapterPlans.find(p => p.chapter === 4)
  assert.equal(savedPlan4.disciplineBeat, 'scene')
  assert.equal(savedPlan4.disciplineSpec, undefined)
})

test('P1: formatChapterPlanForWriting and buildFinalChecklist render disciplineSpec across locales and hide it on negation/override', () => {
  const state = initialSerialState('third', '林晚', '核查账目', [
    { chapter: 1, objective: '立规', beats: ['立规', '试探'], requiredPayoffs: [] },
    { chapter: 2, objective: '试探', beats: ['试探', '隐瞒'], requiredPayoffs: [] },
    { chapter: 3, objective: '正面惩戒', beats: ['拆穿漏洞', '正式落刑'], requiredPayoffs: [], disciplineBeat: 'scene', disciplineSpec: sampleSpec },
    { chapter: 4, objective: '余波', beats: ['带伤相处', '立新约'], requiredPayoffs: [] },
    { chapter: 5, objective: '清算', beats: ['清算', '收束'], requiredPayoffs: [] },
  ])

  const localeHeaders = [
    { locale: 'zh', planHeader: /\[本章惩戒执行规格/, checklistAnchor: /惩罚执行锚点：/ },
    { locale: 'zh-TW', planHeader: /\[本章懲戒執行規格/, checklistAnchor: /懲罰執行錨點：/ },
    { locale: 'en', planHeader: /\[Chapter Discipline Execution Spec/, checklistAnchor: /Discipline Execution Anchor:/ },
    { locale: 'ja', planHeader: /【本章の処罰実行スペック/, checklistAnchor: /処罰実行アンカー：/ },
  ]

  for (const item of localeHeaders) {
    const renderedPlan = formatChapterPlanForWriting(state, 3, { locale: item.locale })
    assert.match(renderedPlan, item.planHeader)
    assert.ok(renderedPlan.includes(sampleSpec.implement))
    assert.ok(renderedPlan.includes(sampleSpec.exposureAndPosition))

    const checklist = buildFinalChecklist(item.locale, {
      chapterGoal: '落实第3章惩罚',
      disciplineSpec: sampleSpec,
      isContinuation: false,
    })
    assert.match(checklist, item.checklistAnchor)
    assert.ok(checklist.includes(sampleSpec.aftermathState))
  }

  assert.doesNotMatch(formatChapterPlanForWriting(state, 3, { locale: 'zh', negatesPunishment: true }), /本章惩戒执行规格/)
  assert.doesNotMatch(formatChapterPlanForWriting(state, 3, { locale: 'zh', overriddenByLatest: true }), /本章惩戒执行规格/)
})

test('P1: effectiveProseTarget scales with beat count and disciplineSpec inside tier bounds', () => {
  const twoBeatsSerial = effectiveProseTarget('serial', { beatCount: 2, hasDisciplineSpec: false })
  const twoBeatsSerialWithSpec = effectiveProseTarget('serial', { beatCount: 2, hasDisciplineSpec: true })
  const threeBeatsInitial = effectiveProseTarget('initial', { beatCount: 3, hasDisciplineSpec: false })
  const threeBeatsInitialWithSpec = effectiveProseTarget('initial', { beatCount: 3, hasDisciplineSpec: true })
  const fiveBeatsWithSpec = effectiveProseTarget('initial', { beatCount: 5, hasDisciplineSpec: true })
  const noBeatFallback = effectiveProseTarget('initial')

  assert.equal(noBeatFallback, Math.round(chapterLengths.initial.max * 0.9))
  assert.ok(threeBeatsInitial < noBeatFallback, '3 beats without spec should scale below 4500 to avoid padding')
  assert.ok(threeBeatsInitial >= Math.round(chapterLengths.initial.min * 0.8))
  assert.ok(twoBeatsSerialWithSpec > twoBeatsSerial, 'disciplineSpec adds concrete execution budget in serial tier')
  assert.ok(threeBeatsInitialWithSpec > threeBeatsInitial, 'disciplineSpec adds concrete execution budget in initial tier')
  assert.equal(fiveBeatsWithSpec, noBeatFallback)
})

test('P1: /api/generate enables low reasoning for sequence >= 3 and Ch 2 explicit punishment, injects disciplineSpec, and drops padding magnet', async () => {
  const makeHarness = (sequence, instruction, plan) => {
    const aiCalls = []
    const streamCalls = []
    const state = initialSerialState('third', '林晚', '在高压规训下查清账目', [
      { chapter: 1, objective: '立规', beats: ['确立家法', '约定底线'], requiredPayoffs: [] },
      sequence === 2 ? plan : { chapter: 2, objective: '试探', beats: ['隐瞒', '观察'], requiredPayoffs: [] },
      sequence === 3 ? plan : { chapter: 3, objective: '对质', beats: ['对质', '交锋'], requiredPayoffs: [] },
      { chapter: 4, objective: '余波', beats: ['余波', '沟通'], requiredPayoffs: [] },
      { chapter: 5, objective: '转折', beats: ['清算', '收尾'], requiredPayoffs: [] },
    ])
    state.lastReviewedChapter = sequence - 1

    const supabase = {
      auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
      from: table => {
        if (table === 'stories') {
          const storyRow = {
            id: storyId,
            premise: '严格家法与规矩契约。',
            long_term_outline: '第1章：立规。',
            review_preferences: '',
            settings: { serialState: state, language: 'zh', storyLength: 'long', creationMode: 'tag', tagIds: ['sp', 'ruler'] },
            last_memory_sequence: sequence - 1,
            last_allocated_sequence: sequence - 1,
            chapter_visibility_revision: 0,
          }
          const chain = { eq: () => chain, single: async () => ({ data: storyRow, error: null }) }
          return { select: () => chain }
        }
        if (table === 'story_segments') {
          return { select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [{ sequence: sequence - 1 }], error: null }) }) }) }) }
        }
        return { select: () => ({ eq: async () => ({ data: [], error: null }) }) }
      },
      rpc: async () => ({ data: [{ request_status: 'reserved' }], error: null }),
    }
    const admin = {
      rpc: generationRpc,
      from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ in: async () => ({ data: [], error: null }) }) }) }) }) }),
    }
    const route = loadTS('src/app/api/generate/route.ts', {
      '@/utils/supabase/server': { createClient: async () => supabase },
      '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
      '@/lib/prompts': loadTS('src/lib/prompts/index.ts'),
      '@/lib/ai-provider': {
        getAiModel: async opts => {
          aiCalls.push(opts)
          return { model: {}, provider: 'test', modelName: 'test-model' }
        },
      },
      '@/lib/chapter-planning': {
        checkChapterPlanLimit: async () => ({ ok: true }),
        ensureChapterPlan: async () => ({ ok: true, state }),
      },
      '@/lib/record-generation-prompt': {
        recordGenerationPrompt: async () => true,
        finalizeGenerationPromptScope: async () => true,
      },
      ai: {
        ...require('ai'),
        streamText: input => {
          streamCalls.push(input)
          return { fullStream: (async function* () { yield { type: 'finish', finishReason: 'stop', totalUsage: {} } })() }
        },
      },
    })
    return { route, aiCalls, streamCalls }
  }

  // Case A: sequence 3 ordinary short instruction -> reasoning off (fast path)
  const ch3 = makeHarness(3, '继续推进调查', {
    chapter: 3,
    objective: '按计划推进',
    beats: ['询问证人', '核对签名'],
    requiredPayoffs: [],
  })
  const res3 = await ch3.route.POST(new Request('http://localhost/api/generate', {
    method: 'POST',
    body: JSON.stringify({ requestId: req1, storyId, draftId, instruction: '继续推进调查', length: 'initial', sequence: 3 }),
  }))
  assert.equal(res3.status, 200)
  await res3.text()
  assert.deepEqual(ch3.aiCalls[0], { purpose: 'generate' })
  assert.doesNotMatch(ch3.streamCalls[0].system, /慢场景可以留在原地/)
  assert.match(ch3.streamCalls[0].system, /按新增约3200字/)

  // Case B: sequence 2 explicit punishment instruction + disciplineSpec -> reasoning off (fast path)
  const ch2 = makeHarness(2, '今夜用戒尺责罚', {
    chapter: 2,
    objective: '正式执行家法',
    beats: ['摊开证据对质', '按规格执行惩戒'],
    requiredPayoffs: [],
    disciplineBeat: 'scene',
    disciplineSpec: sampleSpec,
  })
  const res2 = await ch2.route.POST(new Request('http://localhost/api/generate', {
    method: 'POST',
    body: JSON.stringify({ requestId: req1, storyId, draftId, instruction: '今夜用戒尺责罚', length: 'initial', sequence: 2 }),
  }))
  assert.equal(res2.status, 200)
  await res2.text()
  assert.deepEqual(ch2.aiCalls[0], { purpose: 'generate' })
  assert.match(ch2.streamCalls[0].prompt, /\[本章惩戒执行规格/)
  assert.match(ch2.streamCalls[0].prompt, /惩罚执行锚点：/)
  assert.match(ch2.streamCalls[0].system, /按新增约3200字/)

  // Case C: explicit negation/redirection -> reasoning: 'low'
  const chRedirect = makeHarness(2, '今夜不要落刑，改写去码头核对账本', {
    chapter: 2,
    objective: '正式执行家法',
    beats: ['摊开证据对质', '按规格执行惩戒'],
    requiredPayoffs: [],
    disciplineBeat: 'scene',
    disciplineSpec: sampleSpec,
  })
  const resRedirect = await chRedirect.route.POST(new Request('http://localhost/api/generate', {
    method: 'POST',
    body: JSON.stringify({ requestId: req1, storyId, draftId, instruction: '今夜不要落刑，改写去码头核对账本', length: 'initial', sequence: 2 }),
  }))
  assert.equal(resRedirect.status, 200)
  await resRedirect.text()
  assert.deepEqual(chRedirect.aiCalls[0], { purpose: 'generate', reasoning: 'low' })
})

test('P1: inspectSpChapterQuality detects mechanical counting, intra-chapter duplicate padding, and missing execution when planned', () => {
  const countingProse = [
    '沈知秋把戒尺横在桌上，冷声命令道：“手扶桌沿，报数。”',
    '第一下落下时林晚咬牙喊出：“一。”',
    '第二下紧随而至：“二。”',
    '第三下落在红肿处：“三。”',
  ].join('\n')
  const countingFindings = inspectSpChapterQuality(countingProse, null, 2)
  assert.ok(countingFindings.some(f => f.dimension === 'lectureFit' && f.severity === 'major'))
  for (const f of countingFindings) assert.ok(countingProse.includes(f.quote))

  const seqOnlyProse = [
    '林晚脱了裤子光着屁股趴在桌沿，紫檀戒尺破空落下。',
    '她浑身发抖，“一。”',
    '第二记火辣辣地叠上来，“二。”',
    '第三记逼出哭腔，“三。”',
  ].join('\n')
  const seqOnlyFindings = inspectSpChapterQuality(seqOnlyProse, null, 2)
  assert.ok(seqOnlyFindings.some(f => f.dimension === 'lectureFit' && f.quote === '“一。”'))

  const repeatPaddingProse = [
    '沈知秋盯着报表一直没有开口，办公室里安静得只能听见自己压抑的呼吸声。',
    '林晚站在一旁攥紧了手指，掌心渗出一层细密的冷汗。',
    '桌面上的台灯投下一片昏黄光影，把两人的影子拉得极长。',
    '沈知秋盯着报表一直没有开口，办公室里安静得只能听见自己压抑的心跳声。',
  ].join('\n')
  const repeatFindings = inspectSpChapterQuality(repeatPaddingProse, null, 2)
  assert.ok(repeatFindings.some(f => f.dimension === 'crossChapterRepetition' && f.severity === 'minor'))
  for (const f of repeatFindings) assert.ok(repeatPaddingProse.includes(f.quote))

  const missingExecutionProse = [
    '书房里的空气有些沉闷，沈知秋把那份重做的报表轻轻推到桌面边缘，修长的手指在红木桌面上敲了两下。',
    '林晚低着头站在距离书桌两步远的地方，心里盘算着明天上午汇报会该如何圆场，脑子里把几个数字翻来覆去核对了好几遍。',
    '两人就这么围绕着项目进度与制度规范谈了将近半个小时，窗外的雨势渐渐小了下去，墙上的挂钟敲响十下。',
    '最后沈知秋合上文件夹，示意她先把今晚的工作清单整理出来，等明天例会结束后再把最终定稿送到办公室。',
  ].join('\n')
  const missingState = initialSerialState('third', '林晚', '建立规矩', [
    { chapter: 1, objective: '立规', beats: ['立规', '试探'], requiredPayoffs: [] },
    { chapter: 2, objective: '执行惩戒', beats: ['对质', '落刑'], requiredPayoffs: [], disciplineBeat: 'scene' },
    { chapter: 3, objective: '余波', beats: ['余波', '沟通'], requiredPayoffs: [] },
    { chapter: 4, objective: '调查', beats: ['调查', '取证'], requiredPayoffs: [] },
    { chapter: 5, objective: '清算', beats: ['清算', '收束'], requiredPayoffs: [] },
  ])
  const missingFindings = inspectSpChapterQuality(missingExecutionProse, missingState, 2)
  assert.ok(missingFindings.some(f => f.dimension === 'perfunctoryProcess' && f.severity === 'major'))
  for (const f of missingFindings) assert.ok(missingExecutionProse.includes(f.quote))
})
