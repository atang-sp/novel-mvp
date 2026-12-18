const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { normalizeVernacularDisciplineText } = loadTS('src/lib/prose-rules.ts')
const { filterProse } = loadTS('src/lib/prose-filter.ts')
const { inspectSpChapterQuality } = loadTS('src/lib/eval-judge.ts')
const { initialSerialState } = loadTS('src/lib/serial-continuity.ts')
const {
  resolveSpPolishMode,
  shouldEvaluateSpChapterPolish,
  inspectSpPolishDefects,
  applyDeterministicSpPolish,
  polishSpChapterDraft,
} = loadTS('src/lib/sp-chapter-polish.ts')
const { chapterStreamResponse } = loadTS('src/lib/chapter-stream.ts')
const { requestChapter } = loadTS('src/lib/chapter-generation-client.ts')
const { chapterGenerationRun } = loadTS('src/lib/chapter-generation-run.ts')

const storyId = '00000000-0000-4000-8000-000000000001'
const draftId = '00000000-0000-4000-8000-000000000002'
const reqId = '00000000-0000-4000-8000-000000000010'

test('P2-C: normalizeVernacularDisciplineText handles multi-char buttocks phrases and zh-TW', () => {
  const sampleZh = '她颤抖着褪下长裤，露出裸露的皮肤，两片臀肉和半边臀尖很快被藤条抽红，连臀沟和左臀都火辣辣地疼。'
  const cleanZh = normalizeVernacularDisciplineText(sampleZh, 'zh')
  assert.match(cleanZh, /脱下长裤/)
  assert.match(cleanZh, /光着的皮肉/)
  assert.match(cleanZh, /两边屁股/)
  assert.match(cleanZh, /半边屁股/)
  assert.match(cleanZh, /屁股缝/)
  assert.match(cleanZh, /左半边屁股/)
  assert.doesNotMatch(cleanZh, /臀|褪下|裸露的皮肤|两片屁股/)

  const sampleTw = '她咬牙褪去長褲，露出光潔的肌膚，兩片臀肉和臀腿交界處瞬間紅腫。'
  const cleanTw = normalizeVernacularDisciplineText(sampleTw, 'zh-TW')
  assert.match(cleanTw, /脫下長褲/)
  assert.match(cleanTw, /光著的皮肉/)
  assert.match(cleanTw, /兩邊屁股/)
  assert.match(cleanTw, /屁股和大腿交界處/)
  assert.doesNotMatch(cleanTw, /臀|褪去|光潔的肌膚/)
})

test('P2-C: shouldEvaluateSpChapterPolish strictly gates scope to Ch2-N SP chapters', () => {
  const base = {
    mode: 'hybrid',
    sequence: 4,
    isAdvanced: false,
    hasContinuation: false,
    variant: undefined,
    suppressDisciplineGuidance: false,
    negatesPunishment: false,
    locale: 'zh',
    requireExecution: true,
    planBeat: 'scene',
    tagIds: ['sp', 'cane'],
    elementIds: [],
    disciplineLog: [{ id: 'd1' }],
  }
  assert.equal(shouldEvaluateSpChapterPolish(base), true)
  assert.equal(shouldEvaluateSpChapterPolish({ ...base, mode: 'off' }), false)
  assert.equal(shouldEvaluateSpChapterPolish({ ...base, sequence: 1 }), false)
  assert.equal(shouldEvaluateSpChapterPolish({ ...base, isAdvanced: true }), false)
  assert.equal(shouldEvaluateSpChapterPolish({ ...base, hasContinuation: true }), false)
  assert.equal(shouldEvaluateSpChapterPolish({ ...base, variant: 'action' }), false)
  assert.equal(shouldEvaluateSpChapterPolish({ ...base, suppressDisciplineGuidance: true }), false)
  assert.equal(shouldEvaluateSpChapterPolish({ ...base, negatesPunishment: true }), false)
  assert.equal(shouldEvaluateSpChapterPolish({ ...base, locale: 'en' }), false)
  assert.equal(shouldEvaluateSpChapterPolish({ ...base, locale: 'ja' }), false)
  assert.equal(shouldEvaluateSpChapterPolish({ ...base, locale: 'zh-TW' }), true)
  assert.equal(
    shouldEvaluateSpChapterPolish({
      ...base,
      requireExecution: false,
      planBeat: 'none',
      tagIds: ['daily'],
      elementIds: [],
      disciplineLog: [],
    }),
    false,
  )
  assert.equal(resolveSpPolishMode('off'), 'off')
  assert.equal(resolveSpPolishMode('deterministic'), 'deterministic')
  assert.equal(resolveSpPolishMode('llm'), 'llm')
})

test('P2-C: deterministic fast path cleans euphemisms and >=40 char duplicate paragraphs while preserving short dialogue and untouched paragraphs', async () => {
  const untouched = '书房里的台灯只亮着一盏，沈知秋翻过最后一页审计底稿，把钢笔稳稳扣回笔帽。'
  const dupPara = '林晚手心冒出一层冷汗，盯着桌沿不敢抬头，耳边只剩挂钟滴答走动的声音在空旷的屋子里回荡。'
  const shortEcho = '“站好。”'
  const dirtyPara = '她羞耻得无地自容，只能自己褪下长裤，光着两片臀肉伏在桌沿，连臀肉都在发抖。'
  const draft = [untouched, dupPara, shortEcho, dupPara, shortEcho, dirtyPara].join('\n\n')

  const result = await polishSpChapterDraft({
    draftText: draft,
    mode: 'hybrid',
    locale: 'zh',
    sequence: 4,
    getPolishModel: async () => {
      throw new Error('Must not call LLM for deterministic-only defects')
    },
    generateTextFn: async () => {
      throw new Error('Must not call generateText')
    },
  })

  assert.equal(result.changed, true)
  assert.equal(result.strategy, 'deterministic')
  assert.equal(result.llmCalled, false)
  assert.ok(result.text.startsWith(untouched))
  assert.equal(result.text.split(shortEcho).length - 1, 2)
  assert.equal(result.text.split(dupPara).length - 1, 1)
  assert.equal(result.defectsAfter.formalButtocksCount, 0)
  assert.equal(result.defectsAfter.euphemismCount, 0)
  assert.equal(result.defectsAfter.duplicateParagraphCount, 0)
  assert.equal(result.defectsAfter.spFindingsCount, 0)

  // Verify applyDeterministicSpPolish leaves clean prose byte-identical
  const clean = [untouched, shortEcho, '她咬紧嘴唇脱了裤子，光着屁股趴在桌沿挨打。'].join('\n\n')
  assert.equal(applyDeterministicSpPolish(clean, 'zh'), clean)
})

test('P2-C: conditional LLM patch fixes semantic defects only on target paragraphs and gracefully falls back on errors', async () => {
  const p1 = '走廊尽头的窗帘拉得很严实，沈知秋把一份加急复核单按在红木桌面，声音冷得没有半点回旋余地。'
  const p2Bad = '“把手背过去，脱了裤子光着屁股伏在桌沿，从一数到十，数错重来。”林晚羞耻地咬紧下唇，硬着头皮照做。'
  const p3 = '门外忽然传来值班员经过的脚步声，林晚猛地屏住呼吸，整个人绷得像一张拉满的弓。'
  const draft = [p1, p2Bad, p3].join('\n\n')

  let capturedPrompt = ''
  const okResult = await polishSpChapterDraft({
    draftText: draft,
    mode: 'hybrid',
    locale: 'zh',
    sequence: 4,
    getPolishModel: async () => ({ model: {}, provider: 'test', modelName: 'test-model' }),
    generateTextFn: async input => {
      capturedPrompt = input.prompt
      assert.match(input.system, /\[SP-CHAPTER-POLISH\]/)
      return {
        text: JSON.stringify({
          patches: [
            {
              paragraph: 2,
              old: '“把手背过去，脱了裤子光着屁股伏在桌沿，从一数到十，数错重来。”',
              replacement: '“把手背过去，脱了裤子光着屁股伏在桌沿。每挨一下，自己说清楚那笔单据为什么压着不报。”',
            },
            {
              // Out-of-scope paragraph must be ignored by validator
              paragraph: 1,
              old: p1,
              replacement: '已被篡改的段落',
            },
          ],
        }),
        finishReason: 'stop',
        usage: { inputTokens: 120, outputTokens: 60 },
      }
    },
  })

  assert.equal(okResult.changed, true)
  assert.equal(okResult.strategy, 'hybrid_patch')
  assert.equal(okResult.llmCalled, true)
  assert.equal(okResult.patchesApplied, 1)
  assert.ok(okResult.text.startsWith(p1))
  assert.ok(okResult.text.endsWith(p3))
  assert.equal(okResult.defectsAfter.spFindingsCount, 0)
  assert.match(capturedPrompt, /\[P2 待修原文\]/)
  assert.doesNotMatch(capturedPrompt, /\[P1 待修原文\]/)

  // Fallback check: when LLM throws or fails validation, deterministic cleanup is still preserved without throwing
  const mixedDraft = [p1, p2Bad.replace('光着屁股', '光着臀肉'), p3].join('\n\n')
  const fallbackResult = await polishSpChapterDraft({
    draftText: mixedDraft,
    mode: 'hybrid',
    locale: 'zh',
    sequence: 4,
    getPolishModel: async () => ({ model: {}, provider: 'test', modelName: 'test-model' }),
    generateTextFn: async () => {
      throw new Error('simulated timeout')
    },
  })
  assert.equal(fallbackResult.changed, true)
  assert.equal(fallbackResult.strategy, 'deterministic')
  assert.equal(fallbackResult.llmCalled, true)
  assert.ok(fallbackResult.polishMs >= 0)
  assert.match(fallbackResult.fallbackReason, /llm_error/)
  assert.equal(fallbackResult.defectsAfter.formalButtocksCount, 0)

  // Perfunctory summary expansion on shorter draft must be accepted (up to +800 chars) and post-cleaned
  const shortDraft = [p1, '一阵教训很快过去，林晚扶着桌沿缓气。', p3].join('\n\n')
  const expandedResult = await polishSpChapterDraft({
    draftText: shortDraft,
    mode: 'hybrid',
    locale: 'zh',
    sequence: 4,
    expectExecution: true,
    getPolishModel: async () => ({ model: {}, provider: 'test', modelName: 'test-model' }),
    generateTextFn: async () => ({
      text: JSON.stringify({
        patches: [{
          paragraph: 2,
          old: '一阵教训很快过去，林晚扶着桌沿缓气。',
          replacement: '沈知秋勒令她自己脱了裤子伏在长案上，光着两边臀肉挨了十五记藤条。每记破空落下都在皮肉上炸开一道灼热红棱，林晚咬紧下唇全身发抖，冷汗顺着额角滑下来，喉咙里忍不住漏出压抑的哭腔，直到最后一记落下才勉强扶着桌沿缓气。',
        }],
      }),
      finishReason: 'stop',
      usage: { inputTokens: 160, outputTokens: 120 },
    }),
  })
  assert.equal(expandedResult.changed, true)
  assert.equal(expandedResult.strategy, 'hybrid_patch')
  assert.equal(expandedResult.defectsAfter.spFindingsCount, 0)
  assert.equal(expandedResult.defectsAfter.formalButtocksCount, 0)
  assert.match(expandedResult.text, /光着两边屁股/)
})

test('P2-C: stream protocol emits text-delta first, then data-polish-candidate, without changing editor text or recovery output', async () => {
  async function* source() {
    yield { type: 'text-delta', text: '第一段。\n\n' }
    yield { type: 'text-delta', text: '第二段光着臀肉挨打。' }
    yield { type: 'polish-candidate', text: '第一段。\n\n第二段光着屁股挨打。' }
    yield { type: 'finish', finishReason: 'stop' }
  }
  const response = chapterStreamResponse(source())
  const raw = await response.text()
  const events = raw.split('\n').filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)))
  const firstDeltaIdx = events.findIndex(e => e.type === 'text-delta')
  const candidateIdx = events.findIndex(e => e.type === 'data-polish-candidate')
  const finishIdx = events.findIndex(e => e.type === 'finish')
  assert.ok(firstDeltaIdx >= 0)
  assert.ok(candidateIdx > firstDeltaIdx)
  assert.ok(finishIdx > candidateIdx)
  assert.equal(events[candidateIdx].data.text, '第一段。\n\n第二段光着屁股挨打。')

  // Verify requestChapter processes data-polish-candidate via fetch mock
  const originalFetch = global.fetch
  global.fetch = async () => chapterStreamResponse(source())
  try {
    const snapshots = []
    const controller = new AbortController()
    const candidate = await requestChapter({ requestId: reqId }, controller.signal, text => snapshots.push(text))
    assert.equal(snapshots.length, 2)
    assert.equal(snapshots.at(-1), '第一段。\n\n第二段光着臀肉挨打。')
    assert.deepEqual(candidate, { original: snapshots.at(-1), replacement: events[candidateIdx].data.text })
  } finally {
    global.fetch = originalFetch
  }

  // Recovery data must remain the draft.
  let settledOutput = ''
  const admin = {
    rpc: (name, args) => {
      const p = (async () => {
        if (name === 'confirm_generation_prose') return { data: { confirmed: true }, error: null }
        if (name === 'settle_cancellable_generation') {
          settledOutput = args.p_output
          return { data: { ledgerStatus: 'succeeded' }, error: null }
        }
        return { data: true, error: null }
      })()
      return Object.assign(p, { abortSignal: () => p })
    },
  }
  const diagnostics = {
    cancelObserved: () => {},
    firstProse: () => {},
    modelEnd: () => {},
    recordUsage: () => {},
    settleCancellable: async (_admin, reason, output) => {
      const { data } = await admin.rpc('settle_cancellable_generation', { p_request_id: reqId, p_error_code: reason, p_output: output })
      return data?.cancelRequestedAt
    },
    flush: async () => {},
  }
  const run = chapterGenerationRun({
    admin,
    requestId: reqId,
    baseSignal: new AbortController().signal,
    diagnostics,
    cancellable: true,
    existingLength: 0,
  })
  await run.acceptProse('旧正文光着臀肉')
  assert.equal(run.characters, '旧正文光着臀肉'.length)
  await run.settle('finish:stop')
  assert.equal(settledOutput, '旧正文光着臀肉')
})

test('P2-C: /api/generate streams Ch4 draft immediately then emits data-polish-candidate removing euphemisms and duplicates', async () => {
  const prevEnv = process.env.SP_TWO_STAGE_POLISH
  process.env.SP_TWO_STAGE_POLISH = 'hybrid'
  try {
    const state = initialSerialState('third', '林晚', '严格规矩契约。', [
      { chapter: 1, objective: '立规', beats: ['签约'], requiredPayoffs: [] },
      { chapter: 2, objective: '初罚', beats: ['破规', '落刑'], requiredPayoffs: [] },
      { chapter: 3, objective: '过渡', beats: ['养伤', '调查'], requiredPayoffs: [] },
      {
        chapter: 4,
        objective: '累犯加罚',
        beats: ['核对证据', '从重落刑'],
        requiredPayoffs: [],
        disciplineBeat: 'scene',
      },
      { chapter: 5, objective: '余波', beats: ['复盘'], requiredPayoffs: [] },
    ])
    state.lastReviewedChapter = 3
    state.disciplineLog = [{
      id: 'd2',
      chapter: 2,
      reason: '隐瞒单据',
      by: '沈知秋',
      to: '林晚',
      implement: '木尺',
      position: '趴在桌沿',
      location: '书房',
      severity: 'medium',
      witnesses: [],
      structure: 'punish-then-question',
      evidence: { chapter: 2, quote: '脱了裤子光着屁股趴在桌沿挨了十下木尺' },
    }]

    const p1 = '偏厅的窗帘遮得密不透风，沈知秋将那份撕碎后粘起来的出库单摊在长案正中，目光冷得像结了冰。'
    const dup = '林晚垂在身侧的手指攥得发白，只觉得胸口闷得发慌，窗外雨点敲打铁皮雨棚的声音一声紧过一声。'
    const p3 = '沈知秋拿过藤条站到她身后：“这次你自己脱了裤子伏上条凳，光着臀肉把规矩背清楚，再自己数着这二十下藤条，数错重来。”'
    const p4 = '藤条破空抽落时带起刺耳锐响，瞬间在两片臀肉上炸开一道火辣辣的红痕，林晚浑身颤抖着咬紧牙关，冷汗顺着额角滑落。'

    const wrapRpc = fn => (name, args) => {
      const p = fn(name, args)
      return Object.assign(p, { abortSignal: () => p })
    }
    const supabase = {
      auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) },
      from: table => {
        if (table === 'stories') {
          const storyRow = {
            id: storyId,
            premise: '严格规矩契约，成年合意训诫。',
            long_term_outline: '第1章立规，第4章累犯。',
            review_preferences: '',
            settings: { serialState: state, language: 'zh', storyLength: 'long', creationMode: 'tag', tagIds: ['sp', 'cane'] },
            last_memory_sequence: 3,
            last_allocated_sequence: 3,
            chapter_visibility_revision: 0,
          }
          const chain = { eq: () => chain, single: async () => ({ data: storyRow, error: null }) }
          return { select: () => chain }
        }
        if (table === 'story_segments') {
          return { select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [{ sequence: 3 }], error: null }) }) }) }) }
        }
        return { select: () => ({ eq: async () => ({ data: [], error: null }) }) }
      },
      rpc: wrapRpc(async () => ({ data: true, error: null })),
    }
    const settledOutputs = []
    const admin = {
      rpc: wrapRpc(async (name, args) => {
        if (name === 'ai_account_activated' || name === 'ai_terms_accepted' || name === 'check_rate_limit') {
          return { data: true, error: null }
        }
        if (name === 'reserve_cancellable_generation') return { data: 'claimed', error: null }
        if (name === 'read_generation_cancellation') return { data: null, error: null }
        if (name === 'confirm_generation_prose') return { data: { confirmed: true }, error: null }
        if (name === 'settle_cancellable_generation') {
          settledOutputs.push(args.p_output)
          return { data: { ledgerStatus: 'succeeded' }, error: null }
        }
        return { data: true, error: null }
      }),
      from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ in: async () => ({ data: [], error: null }) }) }) }) }) }),
    }
    const aiModelCalls = []
    const route = loadTS('src/app/api/generate/route.ts', {
      '@/utils/supabase/server': { createClient: async () => supabase },
      '@/lib/supabase-admin': { getSupabaseAdmin: () => admin },
      '@/lib/prompts': loadTS('src/lib/prompts/index.ts'),
      '@/lib/ai-provider': {
        getAiModel: async opts => {
          aiModelCalls.push(opts)
          return { model: {}, provider: 'test', modelName: 'test-model', attempts: 1 }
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
        streamText: () => ({
          fullStream: (async function* () {
            yield { type: 'text-delta', text: `${p1}\n\n${dup}\n\n` }
            yield { type: 'text-delta', text: `${dup}\n\n${p3}\n\n${p4}` }
            yield { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 1000, outputTokens: 500 } }
          })(),
        }),
        generateText: async () => ({
          text: JSON.stringify({
            patches: [{
              paragraph: 3,
              old: '光着屁股把规矩背清楚，再自己数着这二十下藤条，数错重来。',
              replacement: '光着屁股趴稳，这二十下藤条一记都不会少，先想清楚你瞒报单据到底在替谁兜底。',
            }],
          }),
          finishReason: 'stop',
          usage: { inputTokens: 300, outputTokens: 80 },
        }),
      },
    })

    const res = await route.POST(new Request('http://localhost/api/generate', {
      method: 'POST',
      body: JSON.stringify({
        requestId: reqId,
        storyId,
        draftId,
        instruction: '落实第4章累犯加罚',
        length: 'serial',
        sequence: 4,
      }),
    }))
    assert.equal(res.status, 200)
    const raw = await res.text()
    const events = raw.split('\n').filter(line => line.startsWith('data: {')).map(line => JSON.parse(line.slice(6)))
    assert.ok(events.some(e => e.type === 'text-delta'))
    const candidateEvent = events.find(e => e.type === 'data-polish-candidate')
    assert.ok(candidateEvent, 'must emit data-polish-candidate event')
    const finalText = candidateEvent.data.text
    const streamed = events.filter(e => e.type === 'text-delta').map(e => e.delta).join('')
    assert.equal(streamed, [p1, dup, dup, p3, p4].join('\n\n'))
    assert.equal(settledOutputs.at(-1), streamed)
    assert.notEqual(finalText, streamed)
    assert.ok(!events.some(e => e.type === 'data-prose-replace'))
    assert.equal(inspectSpChapterQuality(finalText, state, 4, { expectExecution: true }).length, 0)
    assert.equal(
      filterProse(finalText, 'zh').matches.filter(m => m.patch.ruleId === 'formal-buttocks' || m.patch.ruleId === 'duplicate-paragraph').length,
      0,
    )
    assert.equal(inspectSpPolishDefects(finalText, state, 4, 'zh', '', true).totalDefects, 0)
    assert.equal(aiModelCalls.some(c => c.reasoning === 'off'), true)
  } finally {
    if (prevEnv === undefined) delete process.env.SP_TWO_STAGE_POLISH
    else process.env.SP_TWO_STAGE_POLISH = prevEnv
  }
})

test('polish preview requires the exact completed draft and guards even equal-length edits', () => {
  const { polishPreview, applyDraftPatches } = loadTS('src/lib/refine-patch.ts')
  const source = { id: draftId, version: 2, content: '旧稿' }
  const candidate = { original: source.content, replacement: '新稿' }
  for (const bad of [undefined, { ...candidate, original: '前稿' }, ...['旧稿', ' ', '字'.repeat(50001)].map(replacement => ({ ...candidate, replacement }))]) {
    assert.equal(polishPreview(source, bad), null)
  }
  const preview = polishPreview(source, candidate)
  const apply = current => applyDraftPatches(current, preview.source, [preview.patch])
  assert.equal(apply(source), '新稿')
  for (const stale of [{ version: 3 }, { content: '手改' }, { id: 'other' }]) {
    assert.throws(() => apply({ ...source, ...stale }), /STALE_DRAFT_PATCH/)
  }
})

test('a candidate cannot rescue an empty or interrupted stream or survive later prose', async () => {
  const originalFetch = global.fetch
  try {
    for (const mode of ['empty', 'interrupted', 'tail']) {
      async function* source() {
        if (mode !== 'empty') yield { type: 'text-delta', text: '初稿' }
        yield { type: 'polish-candidate', text: '润色' }
        if (mode === 'tail') yield { type: 'text-delta', text: '结尾' }
        yield { type: 'finish', finishReason: mode === 'interrupted' ? 'length' : 'stop' }
      }
      global.fetch = async () => chapterStreamResponse(source())
      const request = requestChapter({ requestId: reqId }, new AbortController().signal, text => assert.ok(!text.includes('润色')))
      if (mode === 'tail') assert.equal(await request, undefined)
      else await assert.rejects(request, mode === 'empty' ? /GENERATION_NO_PROSE/ : /GENERATION_OUTPUT_LIMIT/)
    }
  } finally {
    global.fetch = originalFetch
  }
})
