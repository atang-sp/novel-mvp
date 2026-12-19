const { generationRpc } = require('./fixtures/generation-rpc.cjs')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { getPromptProvider } = loadTS('src/lib/prompts/index.ts')
const { sameChapterContinuationTask } = loadTS('src/lib/chapter-boundary.ts')
const { buildTagStoryPrompt, tagCategories, tagStoryOpening } = loadTS('src/lib/tag-story-presets.ts')
const { buildQuickStory } = loadTS('src/lib/quick-story-presets.ts')
const {
  activeBreakpointDirections,
  chapterDirection,
  isChapterScopeStageRedirect,
  mergeChapterInstructionsText,
  requestsChapterPlanChange,
} = loadTS('src/lib/chapter-instructions.ts')
const {
  advancedWritingSystem,
  buildAdvancedWritingPrompt,
} = loadTS('src/lib/prompts/advanced.ts')
const { analyzeDisciplineContext, extractHardConstraintsAndExclusions } = loadTS('src/lib/prompts/shared.ts')
const {
  defaultSerialState,
  formatChapterPlanForWriting,
} = loadTS('src/lib/serial-continuity.ts')
const {
  activeLorePrompt,
  formatLoreEntityState,
  formatPinnedLorePrefix,
} = loadTS('src/lib/lore-activation.ts')
const { chapterContextWindow } = loadTS('src/lib/chapter-handoff.ts')
const { authorOutline, writingOutline } = loadTS('src/lib/memory-context.ts')
const { verifiedPlanOverrides } = loadTS('src/lib/author-requirements.ts')
const { DEFAULT_GENERATION_TEMPERATURE } = loadTS('src/lib/ai-config.ts')

const storyId = '00000000-0000-4000-8000-000000000001'
const draftId = '00000000-0000-4000-8000-000000000010'
const req1 = '00000000-0000-4000-8000-000000000021'
const req2 = '00000000-0000-4000-8000-000000000022'
const req3 = '00000000-0000-4000-8000-000000000023'

test('author outline survives recap growth and a chapter-numbered legacy outline stays visible', () => {
  const legacy = '第1章：开场只写灯塔。\n第2章：交代寄信人。'
  assert.equal(authorOutline({}, legacy), legacy)
  assert.match(writingOutline({}, legacy), /开场只写灯塔/)
  const outline = '钥匙来源直到最后一卷才公开。'
  const newerRecaps = Array.from({ length: 32 }, (_, index) => `第${index + 3}章：${'自动摘要。'.repeat(60)}`).join('\n')
  const context = writingOutline({ authorOutline: outline, authorOutlineSavedThrough: 2 }, legacy + '\n' + newerRecaps)
  assert.match(context, /钥匙来源直到最后一卷才公开/)
  assert.match(context, /第34章：/)
  assert.doesNotMatch(context, /开场只写灯塔/)
})

test('P0: new chapter uses persisted recaps and the last chapter handoff without saved prose', async () => {
  const captured = []
  const state = defaultSerialState('第三人称', '主角')
  state.lastReviewedChapter = 2
  state.facts = [{ key: '章末物品归属', value: '账本仍在林野手上', evidence: { chapter: 2, quote: '第二章末尾内容。' } }]
  state.chapterPlans = [{ chapter: 3, objective: '对质核账', beats: ['进书房', '亮出账本'], requiredPayoffs: [] }]
  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
    from: table => {
      if (table === 'stories') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    id: storyId,
                    premise: '这是全书世界观与长期前提设定。',
                    long_term_outline: '第一卷调查失窃案。\n第1章：林野开始查账。\n第2章：林野约好当面对质。',
                    review_preferences: '多写人物神态反应，避免说教。',
                    settings: { serialState: state, language: 'zh', storyLength: 'long' },
                    last_memory_sequence: 2,
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }
      }
      if (table === 'story_segments') {
        return {
          select: columns => {
            assert.equal(columns, 'sequence')
            return { eq: () => ({ order: () => ({ limit: async count => {
              assert.equal(count, 1)
              return { data: [{ sequence: 2 }], error: null }
            } }) }) }
          },
        }
      }
      return { select: () => ({ eq: async () => ({ data: [], error: null }) }) }
    },
    rpc: async () => ({ data: [{ request_status: 'reserved' }], error: null }),
  }
  const admin = {
    rpc: generationRpc,
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              in: async () => ({ data: [], error: null }),
            }),
          }),
        }),
      }),
    }),
  }
  const realPrompts = loadTS('src/lib/prompts/index.ts')
  const route = loadTS('src/app/api/generate/route.ts', {
    '@/utils/supabase/server': { createClient: async () => supabase },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test-model' }) },
    '@/lib/prompts': realPrompts,
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true }),
      ensureChapterPlan: async input => {
        assert.equal(input.refresh, false)
        assert.match(input.directions, /林野推开 archive 的木门/)
        return { ok: true, state }
      },
    },
    '@/lib/record-generation-prompt': {
      recordGenerationPrompt: async () => true,
      finalizeGenerationPromptScope: async () => true,
    },
    ai: {
      ...require('ai'),
      streamText: input => {
        captured.push(input)
        return { fullStream: (async function* () { yield { type: 'finish', finishReason: 'stop', totalUsage: {} } })() }
      },
    },
  })

  const response = await route.POST(new Request('http://localhost/api/generate', {
    method: 'POST',
    body: JSON.stringify({
      requestId: req1,
      storyId,
      draftId,
      instruction: '林野推开 archive 的木门',
      length: 'standard',
      sequence: 3,
    }),
  }))
  assert.equal(response.status, 200)
  await response.text()
  assert.equal(captured.length, 1)
  const { prompt, temperature } = captured[0]
  assert.equal(temperature, DEFAULT_GENERATION_TEMPERATURE)
  assert.match(prompt, /第1章：林野开始查账。\n第2章：林野约好当面对质。/)
  assert.match(prompt, /账本仍在林野手上/)
  assert.doesNotMatch(prompt, /第二章末尾内容/)
  assert.ok(prompt.includes('多写人物神态反应，避免说教'))
})

test('P0: in-chapter continuation uses dedicated continuation prompt, strips finished ranges and raw UTF-16 JSON, and enables low reasoning', async () => {
  const captured = []
  const aiOptions = []
  const state = defaultSerialState('第三人称', '主角')
  state.lastReviewedChapter = 1
  state.chapterPlans = [{ chapter: 2, objective: '原计划查账', beats: ['核对凭证', '当面质问'], requiredPayoffs: [] }]
  const snapshots = [
    {
      request_id: req1,
      mode: 'chapter',
      author_instruction: '原章初衷：先调查书房',
      chapter_instruction: '原章初衷：先调查书房',
      supplemental_instruction: '',
      is_default: false,
      history_incomplete: false,
      scope_start: 0,
    },
    {
      request_id: req2,
      mode: 'continuation',
      author_instruction: '原章初衷：先调查书房',
      chapter_instruction: '原章初衷：先调查书房',
      supplemental_instruction: '已完成的历史指令：不要重复写入窗外下雪',
      is_default: false,
      history_incomplete: false,
      scope_start: 10,
    },
  ]
  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
    from: table => {
      if (table === 'stories') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    id: storyId,
                    premise: '世界观前提设定。',
                    long_term_outline: '主线大纲内容。',
                    review_preferences: '保持冷静压抑感。',
                    settings: { serialState: state, language: 'zh', storyLength: 'long' },
                    last_memory_sequence: 1,
                  },
                  error: null,
                }),
              }),
            }),
          }),
        }
      }
      if (table === 'story_segments') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: async () => ({ data: [{ sequence: 1, title: '第一章', content: '上一章结尾已上锁。' }], error: null }),
              }),
            }),
          }),
        }
      }
      return {
        select: () => ({
          eq: async () => ({
            data: [
              { name: '加密铁盒', aliases: ['铁盒'], category: 'item', content: '内藏密钥', entity_state: {}, pinned: false },
            ],
            error: null,
          }),
        }),
      }
    },
    rpc: async () => ({ data: [{ request_status: 'reserved' }], error: null }),
  }
  const admin = {
    rpc: generationRpc,
    from: table => table === 'generation_prompt_snapshots'
      ? {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  in: async () => ({ data: snapshots, error: null }),
                }),
              }),
            }),
          }),
        }
      : { select: () => ({ eq: async () => ({ data: [], error: null }) }) },
  }
  const realPrompts = loadTS('src/lib/prompts/index.ts')
  const route = loadTS('src/app/api/generate/route.ts', {
    '@/utils/supabase/server': { createClient: async () => supabase },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
    '@/lib/prompts': realPrompts,
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true }),
      ensureChapterPlan: async input => {
        assert.equal(input.scopedRefresh, true)
        return { ok: true, state }
      },
    },
    '@/lib/ai-provider': {
      getAiModel: async opts => {
        aiOptions.push(opts)
        return { model: {}, provider: 'test', modelName: 'test-model' }
      },
    },
    '@/lib/record-generation-prompt': {
      recordGenerationPrompt: async () => true,
      finalizeGenerationPromptScope: async () => true,
    },
    ai: {
      ...require('ai'),
      streamText: input => {
        captured.push(input)
        return { fullStream: (async function* () { yield { type: 'finish', finishReason: 'stop', totalUsage: {} } })() }
      },
    },
  })

  const existingProse = '主角已经推开了书房的门，窗外正在下雪。'
  const response = await route.POST(new Request('http://localhost/api/generate', {
    method: 'POST',
    body: JSON.stringify({
      requestId: req3,
      storyId,
      draftId,
      previousRequestId: req1,
      instruction: '改写去码头接头，打开加密铁盒，不要回书房',
      legacyInstruction: '原章初衷：先调查书房',
      supplementalInstruction: '改写去码头接头，打开加密铁盒，不要回书房',
      promptRequestIds: [req1, req2],
      instructionState: {
        ranges: {
          [req1]: { start: 0, end: 10 },
          [req2]: { start: 10, end: existingProse.length },
        },
        revisions: [{ id: '00000000-0000-4000-8000-000000000031', text: '全程维持夜晚暴雨氛围', range: 'chapter' }],
      },
      length: 'standard',
      sequence: 2,
      continuation: existingProse,
    }),
  }))
  assert.equal(response.status, 200)
  await response.text()
  assert.deepEqual(aiOptions[0], { purpose: 'generate', reasoning: 'low' })
  const { system, prompt, temperature } = captured[0]
  assert.equal(temperature, DEFAULT_GENERATION_TEMPERATURE)
  assert.ok(!system.includes('even if the author requests a different scene, time, or direction'))
  assert.ok(system.includes('包括场景切换、时间推进或剧情转向'))
  assert.ok(!prompt.includes('authorWritingDirections'))
  assert.ok(!prompt.includes('"start":0'))
  assert.ok(!prompt.includes('已完成的历史指令：不要重复写入窗外下雪'))
  assert.ok(prompt.includes('全程维持夜晚暴雨氛围'))
  assert.ok(prompt.includes('加密铁盒'))
  assert.ok(prompt.includes('保持冷静压抑感'))
  const proseIndex = prompt.indexOf('[本章已生成正文（作为续写基底）]')
  const goalIndex = prompt.indexOf('原章初衷：先调查书房')
  const latestIndex = prompt.indexOf('本次续写必须严格执行的核心指令')
  const constraintsIndex = prompt.indexOf('[本次续写篇幅与输出约束]')
  const checklistIndex = prompt.indexOf('【动笔前必须落实的指令复核】')
  assert.ok(proseIndex >= 0 && goalIndex > proseIndex)
  assert.ok(latestIndex > goalIndex && latestIndex < constraintsIndex && constraintsIndex < checklistIndex)
  assert.ok(prompt.slice(latestIndex, constraintsIndex).includes('改写去码头接头，打开加密铁盒，不要回书房'))
  assert.ok(prompt.includes('弱参考——作者已给出明确指令'))
})

test('P0/P1: sameChapterContinuationTask and activeBreakpointDirections behave cleanly across locales', () => {
  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const task = sameChapterContinuationTask(2, locale)
    assert.ok(!task.includes('even if the author requests a different scene'))
    assert.ok(task.includes('3'))
  }
  const active = activeBreakpointDirections([
    chapterDirection('premise', 'premise', '背景'),
    chapterDirection('opening', 'opening', '开场指导'),
    chapterDirection('finished-cont', 'continuation', '已写完', { start: 0, end: 50 }),
    chapterDirection('ongoing-rev', 'revision', '全章保留悬疑感', 'chapter'),
  ].filter(Boolean), {
    hasProse: true,
    existingLength: 50,
    currentRequestId: req3,
    keepOpening: false,
  })
  assert.deepEqual(active.map(s => s.key), ['ongoing-rev'])
})

test('P1: prompts split global principles from overridable genre defaults and clean opening pollution from presets', () => {
  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const provider = getPromptProvider(locale)
    const defaultSystem = provider.getSystemPrompt({ suppressDefaultTrope: false })
    const customSystem = provider.getSystemPrompt({ suppressDefaultTrope: true })
    assert.ok(!defaultSystem.includes('沈见微') && !defaultSystem.includes('沈知秋'))
    assert.ok(!defaultSystem.includes('错愕、挣扎反抗、被迫妥协'))
    assert.ok(customSystem.length < defaultSystem.length)
  }

  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const tagPremise = buildTagStoryPrompt(['ancient', 'cold', 'forced_apology'], '家法', '', locale)
    assert.ok(!tagPremise.includes('为小说创作第一章'))
    assert.ok(!tagPremise.includes('write the first chapter'))
    assert.ok(!tagPremise.includes('第一章を執筆'))
    assert.ok(tagStoryOpening(locale).length > 5)

    const quick = buildQuickStory('M/M', 'action', ['expose'], locale)
    assert.ok(quick)
    assert.ok(!quick.background.includes('生成开场情节') && !quick.background.includes('generate the opening plot') && !quick.background.includes('オープニング'))
    assert.ok(quick.opening.length > 5)
    assert.ok(!quick.background.includes('回数を数え') && !quick.background.includes('count out loud'))
  }
})

test('P1: Stage route injects supplementalInstruction & review_preferences, and refine merges continuation instructions even when draft.prompt is empty', async () => {
  const stageCaptured = []
  const stageState = defaultSerialState('第三人称', '主角')
  stageState.chapterPlans = [{ chapter: 1, objective: '开篇建立张力', beats: ['会面', '施压'], requiredPayoffs: [] }]
  const realPrompts = loadTS('src/lib/prompts/index.ts')
  const stageRoute = loadTS('src/app/api/generate/stage/route.ts', {
    '@/lib/prompts': realPrompts,
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true }),
      ensureChapterPlan: async input => {
        if (input.refresh) assert.ok(input.existingProse)
        return { ok: true, state: stageState }
      },
    },
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
        from: table => {
          if (table === 'stories') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    single: async () => ({
                      data: {
                        id: storyId,
                        premise: '宗门严规背景。',
                        review_preferences: '第一阶段偏重对话交锋，不要提前惩罚。',
                        settings: { serialState: stageState, language: 'zh', storyLength: 'long', opening: '师徒夜间议事' },
                        last_memory_sequence: 0,
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            }
          }
          if (table === 'story_segments') {
            return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }
          }
          if (table === 'generation_prompt_snapshots') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    eq: () => ({
                      in: async () => ({
                        data: [
                          { request_id: req1, mode: 'stage', author_instruction: '旧指令', chapter_instruction: '旧指令', supplemental_instruction: '', is_default: false, history_incomplete: false, scope_start: 0 },
                          { request_id: req2, mode: 'stage_continuation', supplemental_instruction: '从现在直到本章结束都不要引入新角色。', history_incomplete: false },
                        ],
                        error: null,
                      }),
                    }),
                  }),
                }),
              }),
            }
          }
          return { select: () => ({ eq: async () => ({ data: [], error: null }) }) }
        },
        rpc: async () => ({ data: [{ request_status: 'reserved' }], error: null }),
      }),
    },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({ rpc: generationRpc }) },
    '@/lib/ai-provider': { getAiModel: async opts => { stageCaptured.push({ opts }); return { model: {}, provider: 'test', modelName: 'test-model' } } },
    '@/lib/record-generation-prompt': {
      recordGenerationPrompt: async () => true,
      finalizeGenerationPromptScope: async () => true,
    },
    ai: {
      ...require('ai'),
      streamText: input => {
        stageCaptured.push(input)
        return { fullStream: (async function* () { yield { type: 'text-delta', text: '续写输出。' }; yield { type: 'finish', finishReason: 'stop', totalUsage: {} } })() }
      },
    },
  })

  const stageRes = await stageRoute.POST(new Request('http://localhost/api/generate/stage', {
    method: 'POST',
    body: JSON.stringify({
      requestId: req2,
      previousRequestId: req1,
      storyId,
      draftId,
      stage: 2,
      context: '第一阶段正文。',
      partial: '第二阶段半段。',
      instruction: '旧指令',
      supplementalInstruction: '本阶段不要写脱裤挨打，改为正面谈判',
      promptRequestIds: [req1],
    }),
  }))
  assert.equal(stageRes.status, 200)
  await stageRes.text()
  assert.deepEqual(stageCaptured[0].opts, { purpose: 'generate', reasoning: 'low' })
  assert.ok(stageCaptured[1].prompt.includes('本阶段不要写脱裤挨打，改为正面谈判'))
  assert.ok(stageCaptured[1].prompt.includes('第一阶段偏重对话交锋，不要提前惩罚'))
  assert.ok(!stageCaptured[1].prompt.includes('强迫其在本阶段褪去下身衣物并露臀待罚'))


  const stageThreeContext = '第一阶段正文。第二阶段已经完成。'
  const nextStage = await stageRoute.POST(new Request('http://localhost/api/generate/stage', {
    method: 'POST',
    body: JSON.stringify({
      requestId: req3, previousRequestId: req1, storyId, draftId, stage: 3, context: stageThreeContext, length: 'short',
      instruction: '旧指令', promptRequestIds: [req1, req2],
      instructionState: {
        chapterGoalCleared: true, continuationThroughEnd: [req2],
        ranges: { [req2]: { start: 8, end: stageThreeContext.length } },
      },
    }),
  }))
  assert.equal(nextStage.status, 200)
  await nextStage.text()
  const nextPrompt = stageCaptured.at(-1)
  assert.match(nextPrompt.prompt, /从现在直到本章结束都不要引入新角色/)
  assert.doesNotMatch(nextPrompt.prompt, /旧指令/)
  assert.match(nextPrompt.prompt, /本阶段目标新增篇幅/)
  assert.ok(nextPrompt.maxOutputTokens <= 12288 + 4096)

  // Now check /api/refine receives review_preferences + merged chapter/continuation instructions when draft.prompt === ''
  const refineCaptured = []
  const refineRoute = loadTS('src/app/api/refine/route.ts', {
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
        from: table => {
          if (table === 'stories') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    single: async () => ({
                      data: {
                        premise: '故事前提。',
                        settings: { serialState: stageState },
                        review_preferences: '质检偏好：重人物心理。',
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            }
          }
          if (table === 'generation_prompt_snapshots') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    eq: () => ({
                      in: async () => ({
                        data: [
                          { request_id: req1, mode: 'chapter', author_instruction: '', chapter_instruction: null, supplemental_instruction: '开篇强调寒风', is_default: true, history_incomplete: false, scope_start: 0 },
                          { request_id: req2, mode: 'continuation', author_instruction: '', chapter_instruction: null, supplemental_instruction: '后半段增加争吵戏', is_default: true, history_incomplete: false, scope_start: 20 },
                        ],
                        error: null,
                      }),
                    }),
                  }),
                }),
              }),
            }
          }
          if (table === 'story_segments') {
            return { select: () => ({ eq: () => ({ lt: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }) }
          }
          return { select: () => ({ eq: async () => ({ data: [], error: null }) }) }
        },
      }),
    },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test-model' }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: () => {} }) },
    '@/lib/operation-diagnostics': { operationDiagnostics: () => null },
    '@/lib/latency-metrics': { recordLatencyMetric: async () => {} },
    '@/lib/ai-throttle': {
      throttledGenerateText: async input => {
        refineCaptured.push(input)
        return { text: '这是一段完整且经过修订的正文内容，保留了寒风与争吵细节，足够通过长度校验。', finishReason: 'stop', usage: {} }
      },
      AiThrottleTimeoutError: class extends Error {},
      recordCircuitSuccess: () => {},
      recordCircuitFailure: () => {},
      isProviderFailure: () => false,
      CircuitBreakerOpenError: class extends Error {},
    },
  })
  const refineRes = await refineRoute.POST(new Request('http://localhost/api/refine', {
    method: 'POST',
    body: JSON.stringify({
      scope: 'chapter',
      storyId,
      sequence: 1,
      draftId,
      originalText: '这是一段足够长的待修订小说正文内容，需要结合续写指令保持前后一致。',
      feedback: '增强紧张感。',
      chapterInstruction: '',
      promptRequestIds: [req1, req2],
      instructionState: { ranges: { [req1]: { start: 0, end: 20 }, [req2]: { start: 20, end: 38 } } },
    }),
  }))
  assert.equal(refineRes.status, 200)
  assert.ok(refineCaptured[0].prompt.includes('质检偏好：重人物心理。'))
  assert.ok(refineCaptured[0].prompt.includes('1. 【续写指令】开篇强调寒风'))
  assert.ok(refineCaptured[0].prompt.includes('2. 【续写指令】后半段增加争吵戏'))
})

test('P1/P2: defaultSerialState omits detective plan, formatChapterPlanForWriting marks weak ref, and verifiedPlanOverrides supports continuation overrides', () => {
  const fresh = defaultSerialState('第三人称', '程野')
  assert.deepEqual(fresh.chapterPlans, [])

  const weakState = {
    ...fresh,
    chapterPlans: [{ chapter: 2, objective: '查找账目漏洞', beats: ['潜入档案室', '核对签名'], requiredPayoffs: [] }],
  }
  const renderedWeak = formatChapterPlanForWriting(weakState, 2, { isWeakReference: true })
  assert.match(renderedWeak, /弱参考——作者已给出明确指令/)

  const content = '前十个字的铺垫。程野转身收好车票，顶着夜雨直接离开了老旧的车站站台。'
  const contReq = {
    id: 'req-cont-1',
    source: { key: req2, kind: 'continuation', text: '本章不要去档案室，改为直接离开车站', range: { start: content.indexOf('程野'), end: content.length } },
    quote: '不要去档案室',
    check: { kind: 'exclude', values: ['档案室'] },
  }
  const findings = [{ id: 'req-cont-1', source: 'continuation', quote: '不要去档案室', range: contReq.source.range, status: 'met', detail: 'ok' }]
  const overrides = verifiedPlanOverrides(
    [{
      item: '潜入档案室',
      requirementId: 'req-cont-1',
      quote: '不要去档案室',
      replacementQuote: '程野转身收好车票，顶着夜雨直接离开了老旧的车站站台',
      detail: '续写明确改向离开车站，不再前往档案室',
    }],
    [contReq],
    findings,
    ['潜入档案室', '核对签名'],
    content,
  )
  assert.equal(overrides.length, 1)
  assert.equal(overrides[0].item, '潜入档案室')
})

test('P1/P2: chapter-plan GET/DELETE and settings GET/PATCH premise & outline routes enforce contracts', async () => {
  const state = defaultSerialState('第三人称', '主角')
  state.chapterPlans = [{ chapter: 3, objective: '第3章计划', beats: ['节拍一'], requiredPayoffs: [] }]
  const clearedCalls = []
  const chapterPlanRoute = loadTS('src/app/api/stories/[id]/chapter-plan/route.ts', {
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: async () => ({
                  data: { settings: { serialState: state }, last_memory_sequence: 2 },
                  error: null,
                }),
              }),
            }),
          }),
        }),
        rpc: async (name, args) => {
          clearedCalls.push({ name, args })
          return { data: [{ status: 'cleared', serial_state: { ...state, chapterPlans: [] } }], error: null }
        },
      }),
    },
  })

  const getRes = await chapterPlanRoute.GET(new Request(`http://localhost/api/stories/${storyId}/chapter-plan?sequence=3`), {
    params: Promise.resolve({ id: storyId }),
  })
  assert.equal(getRes.status, 200)
  assert.equal((await getRes.json()).chapterPlan.objective, '第3章计划')

  const delSaved = await chapterPlanRoute.DELETE(new Request(`http://localhost/api/stories/${storyId}/chapter-plan?sequence=2`, { method: 'DELETE' }), {
    params: Promise.resolve({ id: storyId }),
  })
  assert.equal(delSaved.status, 409)

  const delCurrent = await chapterPlanRoute.DELETE(new Request(`http://localhost/api/stories/${storyId}/chapter-plan?sequence=3`, { method: 'DELETE' }), {
    params: Promise.resolve({ id: storyId }),
  })
  assert.equal(delCurrent.status, 200)
  assert.equal(clearedCalls[0].name, 'clear_story_chapter_plan')

  const rpcUpdates = []
  const settingsRoute = loadTS('src/app/api/stories/[id]/settings/route.ts', {
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
        from: () => ({
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: async () => ({
                  data: { premise: '原始设定', long_term_outline: '旧大纲', review_preferences: '偏好', review_preferences_version: 2 },
                  error: null,
                }),
                maybeSingle: async () => ({
                  data: { premise: '原始设定', long_term_outline: '旧大纲', review_preferences: '偏好', review_preferences_version: 2 },
                  error: null,
                }),
              }),
            }),
          }),
        }),
        rpc: async (name, args) => {
          rpcUpdates.push({ name, args })
          return {
            data: [{ status: 'updated', premise: '新版设定', author_outline: '新版大纲', review_preferences: '偏好', review_preferences_version: 2 }],
            error: null,
          }
        },
      }),
    },
  })

  const getSettings = await settingsRoute.GET(new Request(`http://localhost/api/stories/${storyId}/settings`), {
    params: Promise.resolve({ id: storyId }),
  })
  assert.deepEqual(Object.keys(await getSettings.json()).sort(), ['outline', 'premise', 'reviewPreferences', 'reviewPreferencesVersion'])

  const patchMeta = await settingsRoute.PATCH(new Request(`http://localhost/api/stories/${storyId}/settings`, {
    method: 'PATCH',
    body: JSON.stringify({ premise: '新版设定', outline: '新版大纲' }),
  }), { params: Promise.resolve({ id: storyId }) })
  assert.equal(patchMeta.status, 200)
  assert.equal(rpcUpdates[0].name, 'update_story_author_outline')
  assert.equal((await patchMeta.json()).premise, '新版设定')
})

test('P2: lore prefixes match categories, entity_state strips internal metadata, and chapterContextWindow preserves prefix summary + 3000-4000 tail', () => {
  assert.match(formatPinnedLorePrefix('rule', '家规三条', 'zh'), /全局常驻规则：家规三条/)
  assert.doesNotMatch(formatPinnedLorePrefix('rule', '家规三条', 'zh'), /全局常驻角色/)
  assert.match(formatPinnedLorePrefix('location', '北站月台', 'zh'), /全局常驻地点：北站月台/)
  assert.match(formatPinnedLorePrefix('item', '黄铜钥匙', 'zh'), /全局常驻道具：黄铜钥匙/)

  const cleanState = formatLoreEntityState({
    physicalState: '右腕扭伤',
    mentalState: '戒备',
    evidence: { chapter: 1, quote: '不应输出' },
    stateEvidence: { chapter: 1, quote: '不应输出' },
    aliasEvidence: { 阿野: { chapter: 1, quote: '不应输出' } },
    source: 'memory-worker',
    identityId: 'char-1',
  }, 'zh')
  assert.ok(cleanState.includes('身体状态：右腕扭伤'))
  assert.ok(cleanState.includes('心理状态：戒备'))
  assert.ok(!cleanState.includes('不应输出') && !cleanState.includes('memory-worker') && !cleanState.includes('identityId'))

  const loreText = activeLorePrompt([
    { name: '旧档案室', aliases: [], category: 'location', content: '位于地下二层', entity_state: {}, pinned: false },
  ], '续写指令提到旧档案室', card => `${card.name}:${card.content}`)
  assert.ok(loreText.includes('旧档案室:位于地下二层'))

  const longChapter = Array.from({ length: 160 }, (_, idx) => `第${idx + 1}段：这是主角早年在北方仓库工作时记录的重要线索与约定。`).join('\n\n')
  assert.ok(longChapter.length > 4000)
  const windowed = chapterContextWindow(longChapter, { locale: 'zh' })
  assert.ok(windowed.includes('[前段脉络摘要]'))
  assert.ok(windowed.includes('[末段原文]'))
  assert.ok(windowed.includes('第1段：这是主角早年在北方仓库工作时记录的重要线索与约定。'))
  const [, tail] = windowed.split('[末段原文]\n')
  assert.ok(tail.length >= 3000 && tail.length <= 4000)

  assert.equal(mergeChapterInstructionsText([
    chapterDirection('a', 'chapter', '先谈判'),
    chapterDirection('b', 'continuation', '改用冷幽默回应'),
  ].filter(Boolean)), '1. 【本章创作要求】先谈判\n2. 【续写指令】改用冷幽默回应')
})

test('P2: ai-provider keeps reasoning disabled by default and enables low thinking when opted in', async () => {
  const bodies = []
  const { getAiModel } = loadTS('src/lib/ai-provider.ts', {
    'server-only': {},
    '@/lib/config-db': { getSystemConfig: async () => 'opencode' },
    '@ai-sdk/openai-compatible': {
      createOpenAICompatible: config => modelName => ({ config, modelName }),
    },
  })
  const prev = process.env.OPENCODE_GO_API_KEY
  process.env.OPENCODE_GO_API_KEY = 'test-key'
  try {
    const offModel = await getAiModel()
    bodies.push(offModel.model.config.transformRequestBody({ model: offModel.modelName }))
    const lowModel = await getAiModel({ reasoning: 'low' })
    bodies.push(lowModel.model.config.transformRequestBody({ model: lowModel.modelName }))
  } finally {
    if (prev === undefined) delete process.env.OPENCODE_GO_API_KEY
    else process.env.OPENCODE_GO_API_KEY = prev
  }
  assert.deepEqual(bodies[0].thinking, { type: 'disabled' })
  assert.equal(bodies[0].reasoning_effort, 'none')
  assert.deepEqual(bodies[1].thinking, { type: 'enabled' })
  assert.equal(bodies[1].reasoning_effort, 'low')
})

test('P0: layered system prompts, multilingual advanced prompts, GachaPanel variants, and cleaned tag presets stay consistent', () => {
  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const provider = getPromptProvider(locale)
    const defaultSystem = provider.getSystemPrompt({ suppressDefaultTrope: false })
    const suppressedSystem = provider.getSystemPrompt({ suppressDefaultTrope: true })
    assert.ok(!defaultSystem.includes('keep depictions of harm non-instructional'))
    assert.ok(!suppressedSystem.includes('keep depictions of harm non-instructional'))

    const advDefault = advancedWritingSystem(locale, { suppressDefaultTrope: false })
    const advSuppressed = advancedWritingSystem(locale, { suppressDefaultTrope: true })
    assert.ok(!advDefault.includes('keep depictions of harm non-instructional'))
    assert.ok(advSuppressed.length < advDefault.length)

    // GachaPanel variants match psychology (shame/breakdown), action (rules/pain), and plot (warmth/reassurance)
    const psy = provider.getVariantInstruction('psychology')
    const act = provider.getVariantInstruction('action')
    const plt = provider.getVariantInstruction('plot')
    if (locale === 'zh') {
      assert.match(defaultSystem, /光屁股挨打/)
      assert.match(defaultSystem, /成年人.*非性化/)
      assert.match(defaultSystem, /严禁.*自我审查/)
      assert.match(advDefault, /简体中文/)
      assert.match(psy, /羞耻与破防/)
      assert.match(act, /规矩与痛感/)
      assert.match(plt, /温存与安抚/)
      assert.match(plt, /不硬塞体罚/)
    } else if (locale === 'zh-TW') {
      assert.match(defaultSystem, /光屁股挨打/)
      assert.match(advDefault, /繁體中文/)
      assert.match(psy, /羞恥與情緒崩潰/)
      assert.match(act, /規矩與痛感/)
      assert.match(plt, /溫存與安撫/)
      const stage3 = provider.buildMultiStagePrompt({ stage: 3, premise: '背景', instruction: '目標', writingMemory: '記憶', hasExplicitPunishmentIntent: true })
      assert.match(stage3, /脫褲|光著屁股|光屁股/)
    } else if (locale === 'en') {
      assert.match(defaultSystem, /Consensual Adult Fiction/)
      assert.match(defaultSystem, /bare bottom/)
      assert.match(advDefault, /Default to English/)
      assert.match(psy, /shame and emotional breakdown/i)
      assert.match(act, /rules and physical sensation/i)
      assert.match(plt, /warmth and reassurance/i)
    } else if (locale === 'ja') {
      assert.match(defaultSystem, /非性的訓戒/)
      assert.match(defaultSystem, /お尻を叩かれる/)
      assert.match(advDefault, /日本語/)
      assert.match(psy, /羞恥と心が折れる瞬間/)
      assert.match(act, /お仕置きと痛み/)
      assert.match(plt, /温もりと癒やし/)
    }

    const builtAdv = buildAdvancedWritingPrompt({
      locale,
      authorInstruction: 'Author brief text',
      continuity: 'Memory line',
      existingProse: 'Previous paragraph.',
      chapterInstruction: 'Chapter goal',
      continuationInstruction: 'Do not write physical punishment.',
      task: 'Write next section',
    })
    assert.ok(
      builtAdv.endsWith('以完整段落收束。') ||
      builtAdv.endsWith('complete paragraph.') ||
      builtAdv.endsWith('完結した段落で終えること。'),
      `Checklist should anchor tail for ${locale}`,
    )
    assert.ok(builtAdv.includes('Do not write physical punishment.'))
  }

  // Verify no dangling protocol references or rule-reciting instructions in tag presets
  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const prompt = buildTagStoryPrompt(['modern_corp', 'cold', 'verbal_shame'], '家法', '', locale)
    assert.doesNotMatch(prompt, /《专属规范》|《專屬規範》|専用規範|discipline protocol|复述规矩|複述規矩|recite the rules|復唱/)
  }
  const shameCat = tagCategories.find(c => c.id === 'shame')
  assert.ok(shameCat)
  assert.doesNotMatch(JSON.stringify(shameCat), /《专属规范》|复述规矩|recite the rules|復唱/)
})

test('P0/P1: analyzeDisciplineContext preserves SP guidance on world tags and respects non-punishment notes', () => {
  // Choosing ancient/xianxia tags or ordinary directions must NOT strip Layer 2 SP craft guidance
  const xianxiaTag = analyzeDisciplineContext({
    creationMode: 'tag',
    tagIds: ['ancient', 'xianxia'],
    elementIds: ['mirror'],
    background: '【纯训诫声明】本作品内容严格限定为成年人虚构创作。\n仙侠宗门背景。',
    chapterGoal: '弟子领受宗门惩戒',
    latestDirection: '让他稳住呼吸',
  })
  assert.equal(xianxiaTag.negatesPunishment, false)
  assert.equal(xianxiaTag.suppressDisciplineGuidance, false)

  // Notes with "先铺垫日常，首章暂不惩罚" must override tag preset boilerplate on chapter 1
  const ch1Deferral = analyzeDisciplineContext({
    creationMode: 'tag',
    tagIds: ['modern_corp', 'naked'],
    background: '【纯训诫声明】所有涉及管教与惩戒的情节均为虚构成年人之间的纯粹契约训诫，不含任何色情描写。\n现代职场背景。\n【用户补充说明】\n先铺垫日常，首章暂不惩罚',
    notes: '先铺垫日常，首章暂不惩罚',
    chapterGoal: '按照标签设定开篇',
    sequence: 1,
  })
  assert.equal(ch1Deferral.negatesPunishment, true)
  assert.equal(ch1Deferral.hasExplicitPunishmentIntent, false)
  assert.equal(ch1Deferral.suppressDisciplineGuidance, true)

  // Chapter 2 forgets first-chapter-only deferral when no chapter-2 negation is given
  const ch2 = analyzeDisciplineContext({
    creationMode: 'tag',
    tagIds: ['modern_corp', 'naked'],
    notes: '先铺垫日常，首章暂不惩罚',
    sequence: 2,
  })
  assert.equal(ch2.negatesPunishment, false)
  assert.equal(ch2.suppressDisciplineGuidance, false)

  // Advanced mode: enables SP guidance only when SP intent exists and is not negated
  const advPlain = analyzeDisciplineContext({ creationMode: 'advanced', authorInstruction: '写一对老友修灯塔的日常。' })
  assert.equal(advPlain.suppressDisciplineGuidance, true)
  const advSp = analyzeDisciplineContext({ creationMode: 'advanced', authorInstruction: '成年契约合意前提下的纯训诫长篇，重点写光屁股挨打与心理压迫。' })
  assert.equal(advSp.hasExplicitPunishmentIntent, true)
  assert.equal(advSp.suppressDisciplineGuidance, false)
})

test('P1: empty continuation keeps chapter goal active, anchors checklist at tail, and localized advanced en/zh-TW stay clean', () => {
  for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
    const provider = getPromptProvider(locale)
    const emptyBoxCont = provider.buildContinuationPrompt({
      premise: '背景',
      longTermOutline: '',
      loreText: '',
      priorText: '',
      existingProse: '上一段已完成。',
      originalChapterGoal: '完成林晚的检讨并不要写第三方闯入',
      continuationInstruction: '',
      variantInstruction: '',
      sequence: 2,
      lengthRange: '500-800',
    })
    assert.doesNotMatch(emptyBoxCont, /仅作背景参考|僅作背景參考|for background reference only|背景参考としてのみ/)
    assert.ok(emptyBoxCont.includes('完成林晚的检讨并不要写第三方闯入'))
    const lastIdx = emptyBoxCont.lastIndexOf('完成林晚的检讨并不要写第三方闯入')
    const proseIdx = emptyBoxCont.indexOf('上一段已完成。')
    assert.ok(lastIdx > proseIdx, `Goal checklist should appear after prose for ${locale}`)
  }

  const advEmptyCont = buildAdvancedWritingPrompt({
    locale: 'en',
    authorInstruction: 'Maintain quiet tension.',
    continuity: '',
    existingProse: 'She waited by the window.',
    chapterInstruction: 'Wait for the letter without speaking aloud.',
    continuationInstruction: '',
    task: 'Continue seamlessly.',
  })
  assert.ok(advEmptyCont.includes('[Active Chapter Goal to Continue Fulfilling'))
  assert.ok(advEmptyCont.includes('[Final Checklist Before Writing]'))
  assert.ok(advEmptyCont.lastIndexOf('Wait for the letter without speaking aloud.') > advEmptyCont.indexOf('She waited by the window.'))
  assert.doesNotMatch(advEmptyCont, /【本次续写/)
})

test('P1: natural plot redirects expand plan change detection, stale unfinishedContinuation clears on new instruction, and stage respects notes + Stage 2->3 resume', async () => {
  assert.equal(requestsChapterPlanChange('突然有人推门闯入打断了问话'), true)
  assert.equal(requestsChapterPlanChange('这章先跳过惩罚，直接温和安抚'), true)
  assert.equal(requestsChapterPlanChange('临时取消惩罚，改成在客厅聊日常'), true)
  assert.equal(requestsChapterPlanChange('提前结束本章'), true)
  assert.equal(requestsChapterPlanChange('换到阳台上说话，不回卧室了'), true)
  assert.equal(requestsChapterPlanChange('保持冷静克制的文风，注意心理描写'), false)

  assert.equal(isChapterScopeStageRedirect('本段转向：改为核对潮汐表。'), false)
  assert.equal(isChapterScopeStageRedirect('改为温和谈判，取消体罚'), true)

  // Stale unfinishedContinuation must NOT leak when user supplies a fresh supplementalInstruction in /api/generate
  const genCaptured = []
  const staleReqId = '00000000-0000-4000-8000-000000000091'
  const genState = defaultSerialState('第三人称', '林晚')
  genState.lastReviewedChapter = 1
  genState.chapterPlans = [{ chapter: 2, objective: '原定惩罚', beats: ['进书房', '挨打'], requiredPayoffs: [] }]
  const genRoute = loadTS('src/app/api/generate/route.ts', {
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
        from: table => table === 'stories'
          ? { select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: { id: storyId, premise: '背景', long_term_outline: '', review_preferences: '', settings: { serialState: genState, language: 'zh', creationMode: 'tag', tagIds: ['modern_corp'] }, last_memory_sequence: 1 }, error: null }) }) }) }) }
          : table === 'story_segments'
            ? { select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [{ sequence: 1 }], error: null }) }) }) }) }
            : { select: () => ({ eq: async () => ({ data: [], error: null }) }) },
        rpc: async () => ({ data: [{ request_status: 'reserved' }], error: null }),
      }),
    },
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc: generationRpc,
        from: table => table === 'generation_prompt_snapshots'
          ? { select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ in: async () => ({ data: [
              { request_id: staleReqId, mode: 'continuation', author_instruction: '原目标', chapter_instruction: '原目标', supplemental_instruction: '作废的旧暂停指令：回书房取戒尺', is_default: false, history_incomplete: false, scope_start: 0 },
            ], error: null }) }) }) }) }) }
          : { select: () => ({ eq: async () => ({ data: [], error: null }) }) },
      }),
    },
    '@/lib/prompts': loadTS('src/lib/prompts/index.ts'),
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true }),
      ensureChapterPlan: async () => ({ ok: true, state: genState }),
    },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test-model' }) },
    '@/lib/record-generation-prompt': { recordGenerationPrompt: async () => true, finalizeGenerationPromptScope: async () => true },
    ai: {
      ...require('ai'),
      streamText: input => {
        genCaptured.push(input)
        return { fullStream: (async function* () { yield { type: 'finish', finishReason: 'stop', totalUsage: {} } })() }
      },
    },
  })
  const staleRes = await genRoute.POST(new Request('http://localhost/api/generate', {
    method: 'POST',
    body: JSON.stringify({
      requestId: req3,
      storyId,
      draftId,
      instruction: '全新转向：直接去客厅喝茶和解，跳过一切责罚',
      supplementalInstruction: '全新转向：直接去客厅喝茶和解，跳过一切责罚',
      promptRequestIds: [staleReqId],
      instructionState: { unfinishedContinuation: staleReqId, ranges: { [staleReqId]: { start: 0, end: 15 } } },
      length: 'standard',
      sequence: 2,
      continuation: '她推开房门站在客厅门口。',
    }),
  }))
  assert.equal(staleRes.status, 200)
  await staleRes.text()
  assert.ok(!genCaptured[0].prompt.includes('作废的旧暂停指令'))
  assert.ok(genCaptured[0].prompt.includes('原章节奏计划（弱参考——作者已给出明确指令；已被最新续写指示覆盖'))
  assert.ok(!genCaptured[0].system.includes('SP / 训诫题材专项技法指引'))

  // Stage route: tag mode + notes deferral + Stage 2->3 resume with throughEnd redirect
  const stageCaptured = []
  const sState = defaultSerialState('第三人称', '林晚')
  const stageRoute = loadTS('src/app/api/generate/stage/route.ts', {
    '@/lib/prompts': loadTS('src/lib/prompts/index.ts'),
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true }),
      ensureChapterPlan: async () => ({ ok: true, state: sState }),
    },
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
        from: table => table === 'stories'
          ? { select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: {
              id: storyId,
              premise: '【纯训诫声明】虚构成年人纯训诫。\n【用户补充说明】\n先铺垫日常，首章暂不惩罚',
              review_preferences: '',
              settings: {
                creationMode: 'tag',
                tagIds: ['modern_corp', 'naked'],
                notes: '先铺垫日常，首章暂不惩罚',
                serialState: sState,
                language: 'zh',
                storyLength: 'long',
              },
              last_memory_sequence: 0,
            }, error: null }) }) }) }) }
          : table === 'story_segments'
            ? { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }
            : table === 'generation_prompt_snapshots'
              ? { select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ in: async () => ({ data: [
                  { request_id: req1, mode: 'stage', author_instruction: '开篇见面', chapter_instruction: '开篇见面', supplemental_instruction: '', is_default: false, history_incomplete: false, scope_start: 0 },
                  { request_id: req2, mode: 'stage_continuation', supplemental_instruction: '改为温和谈判，取消体罚', history_incomplete: false, scope_start: 8 },
                ], error: null }) }) }) }) }) }
              : { select: () => ({ eq: async () => ({ data: [], error: null }) }) },
        rpc: async () => ({ data: [{ request_status: 'reserved' }], error: null }),
      }),
    },
    '@/lib/supabase-admin': {
      getSupabaseAdmin: () => ({
        rpc: generationRpc,
        from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }),
      }),
    },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test-model' }) },
    '@/lib/record-generation-prompt': { recordGenerationPrompt: async () => true, finalizeGenerationPromptScope: async () => true },
    ai: {
      ...require('ai'),
      streamText: input => {
        stageCaptured.push(input)
        return { fullStream: (async function* () { yield { type: 'text-delta', text: '平静谈判收尾。' }; yield { type: 'finish', finishReason: 'stop', totalUsage: {} } })() }
      },
    },
  })
  const st3 = await stageRoute.POST(new Request('http://localhost/api/generate/stage', {
    method: 'POST',
    body: JSON.stringify({
      requestId: req3,
      storyId,
      draftId,
      stage: 3,
      context: '第一阶段正文。第二阶段温和谈判前半。',
      instruction: '开篇见面',
      promptRequestIds: [req1, req2],
      instructionState: {
        continuationThroughEnd: [req2],
        ranges: { [req2]: { start: 8, end: 18 } },
      },
    }),
  }))
  assert.equal(st3.status, 200)
  await st3.text()
  assert.ok(!stageCaptured[0].system.includes('SP / 训诫题材专项技法指引'))
  assert.ok(stageCaptured[0].prompt.includes('改为温和谈判，取消体罚'))
  assert.ok(!stageCaptured[0].prompt.includes('强迫其在本阶段褪去下身衣物并露臀待罚'))
  assert.ok(stageCaptured[0].prompt.includes('【阶段三核心要求：承接非惩罚方向并完成本章收束】'))
  assert.ok(stageCaptured[0].prompt.includes('绝不退回硬编码的爆发或体罚模板'))
})

test('Review fixes: non-SP 打* phrases, quick non-discipline styles, ja bracket headers, and normal Stage 1 opening do not mis-fire', async () => {
  // 1. Everyday phrases containing 打断/打开/打扰/打招呼 must NOT trigger punishment negation
  const nonNeg = analyzeDisciplineContext({
    creationMode: 'tag',
    tagIds: ['modern_corp'],
    latestDirection: '立刻脱裤子光屁股挨打，不要打开窗户，也别打断他的话。',
  })
  assert.equal(nonNeg.negatesPunishment, false)
  assert.equal(nonNeg.hasExplicitPunishmentIntent, true)
  assert.equal(nonNeg.suppressDisciplineGuidance, false)

  const actualNeg = analyzeDisciplineContext({
    creationMode: 'tag',
    latestDirection: '今晚先别打了，明天再算总账。',
  })
  assert.equal(actualNeg.negatesPunishment, true)

  // 2. Quick non-discipline style (dialogue/mystery/healing) suppresses SP guidance despite pairing template text
  const quickDialogue = buildQuickStory('F/F', 'dialogue', [], 'zh')
  assert.ok(quickDialogue)
  const quickRes = analyzeDisciplineContext({
    creationMode: 'quick',
    styleId: 'dialogue',
    elementIds: [],
    background: quickDialogue.background,
    chapterGoal: '两人在咖啡馆平静沟通。',
  })
  assert.equal(quickRes.suppressDisciplineGuidance, true)

  // 3. Japanese advanced prompt does not double-wrap pre-headed 【...】 outline / active directions
  const jaAdv = buildAdvancedWritingPrompt({
    locale: 'ja',
    authorInstruction: '静かな海辺の物語。',
    continuity: '',
    outline: '【既存の構成・章ごとの要約】\n第1章：修繕。',
    activeDirections: '【有効な執筆指示】\n- 【書き継ぎ指示】灯台の明かりを保つこと。',
    continuationInstruction: '決して罰則を入れない。',
    task: '自然に続けること。',
  })
  assert.equal(jaAdv.includes('[直近のアウトライン]'), false)
  assert.equal(jaAdv.includes('[現在も有効な章全体の制約]'), false)
  assert.match(jaAdv, /【執筆前に必ず実行・確認すべき指示チェックリスト】/)
  assert.deepEqual(extractHardConstraintsAndExclusions(['【書き継ぎ指示】決して罰則を入れない。']), ['決して罰則を入れない'])

  // 4. Single-beat adverb 突然 alone does not trigger chapter plan change, while 余下阶段 triggers Stage 2+ redirect
  assert.equal(requestsChapterPlanChange('突然窗外一声雷响，她手抖了一下，继续挨打。'), false)
  assert.equal(isChapterScopeStageRedirect('余下阶段都写两人散步聊天'), true)

  // 5. Stage 1 & 3 with chapterGoal + preset opening (no continuation override) keep normal non-override routing
  const stageCaptured = []
  const stState = defaultSerialState('第三人称', '林晚')
  stState.chapterPlans = [{ chapter: 1, objective: '对峙与落责', beats: ['对峙', '惩戒'], requiredPayoffs: [] }]
  const stageRoute = loadTS('src/app/api/generate/stage/route.ts', {
    '@/lib/prompts': loadTS('src/lib/prompts/index.ts'),
    '@/lib/chapter-planning': {
      checkChapterPlanLimit: async () => ({ ok: true }),
      ensureChapterPlan: async () => ({ ok: true, state: stState }),
    },
    '@/utils/supabase/server': {
      createClient: async () => ({
        auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
        from: table => table === 'stories'
          ? { select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: {
              id: storyId,
              premise: '【纯训诫声明】成年合意。\n[开场要求]\n深夜书房开篇。',
              review_preferences: '',
              settings: { creationMode: 'tag', tagIds: ['modern_corp'], opening: '深夜书房开篇。', serialState: stState, language: 'zh', storyLength: 'long' },
              last_memory_sequence: 0,
            }, error: null }) }) }) }) }
          : table === 'story_segments'
            ? { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }
            : { select: () => ({ eq: async () => ({ data: [], error: null }) }) },
        rpc: async () => ({ data: [{ request_status: 'reserved' }], error: null }),
      }),
    },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({ rpc: generationRpc }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {}, provider: 'test', modelName: 'test-model' }) },
    '@/lib/record-generation-prompt': { recordGenerationPrompt: async () => true, finalizeGenerationPromptScope: async () => true },
    ai: {
      ...require('ai'),
      streamText: input => {
        stageCaptured.push(input)
        return { fullStream: (async function* () { yield { type: 'text-delta', text: '正文。' }; yield { type: 'finish', finishReason: 'stop', totalUsage: {} } })() }
      },
    },
  })
  const st1 = await stageRoute.POST(new Request('http://localhost/api/generate/stage', {
    method: 'POST',
    body: JSON.stringify({ requestId: req1, storyId, draftId, stage: 1, context: '', instruction: '按计划写出书房惩罚过程' }),
  }))
  assert.equal(st1.status, 200)
  await st1.text()
  assert.doesNotMatch(stageCaptured[0].system, /在同章续写中，作者最新的续写指令高于/)
  assert.ok(stageCaptured[0].prompt.includes('深夜书房开篇。'))

  const st3Normal = await stageRoute.POST(new Request('http://localhost/api/generate/stage', {
    method: 'POST',
    body: JSON.stringify({ requestId: req2, storyId, draftId, stage: 3, context: '第一阶段。\n\n第二阶段。', instruction: '按计划写出书房惩罚过程' }),
  }))
  assert.equal(st3Normal.status, 200)
  await st3Normal.text()
  assert.ok(stageCaptured[1].prompt.includes('【阶段三核心要求：首章收束与伏笔/爆发】'))
})
