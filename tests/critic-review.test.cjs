const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { requirementCache, mockExtraction } = require('./requirement-fixture.cjs')
const draftId = '11111111-1111-4111-8111-111111111112'

// Shrink the review clock so the mid-generation abort test finishes quickly.
process.env.REVIEW_BUDGET_MS = '1500'
process.env.MIN_GENERATION_MS = '200'

const { CRITIC_RUBRIC_VERSION, EDITORIAL_RULES } = loadTS('src/lib/eval-judge.ts')
const chapter = '我核对了原始凭证，确认报表里的金额与银行流水一致。'
const evaluations = () => EDITORIAL_RULES.map(rule => ({ rule, violated: false, detail: '符合要求', deduction: 0 }))
const literaryEvidence = {
  prose: { quote: '确认报表里的金额与银行流水一致', detail: '把报表金额与银行流水并列，读者可以直接看出核验对象和结果。' },
  continuity: { quote: '我核对了原始凭证', detail: '用核对原始凭证交代了叙述者获得结论的确切途径。' },
  plotProgress: { quote: chapter, detail: '用实际核验解决了账目是否相符的疑问。' },
}

async function evaluate(modelResult, content = chapter, locale = 'zh', options = {}) {
  let released = 0
  const plan = { chapter: 1, objective: '核对凭证', beats: ['检查原始凭证'], requiredPayoffs: [] }
  const { initialSerialState } = loadTS('src/lib/serial-continuity.ts')
  const state = initialSerialState('first', '林晚', '完成核对', Array.from({length: 5}, (_, index) => (
    {...plan, chapter: index + 1, objective: index === 0 ? plan.objective : `核对第${index + 1}份材料`})))
  if (options.advanced) state.chapterPlans = []
  const cache = requirementCache()
  const from = name => {
    if (name === 'author_requirement_extractions') return cache
    const result = { data: name === 'stories'
      ? { premise: options.advanced ? '写一段静止的晨景，使用第三人称。' : '', settings: { serialState: state, creationMode: options.advanced ? 'advanced' : undefined },
        last_memory_sequence: 0, review_context_version: 7 }
      : [], error: null }
    const query = { then: resolve => Promise.resolve(result).then(resolve) }
    for (const method of ['select', 'eq', 'lt', 'order', 'limit', 'single', 'maybeSingle']) query[method] = () => query
    return query
  }
  const route = loadTS('src/app/api/evaluate/route.ts', {
    ai: { ...require('ai'), generateText: mockExtraction(), streamText: params => {
      options.capture?.(params)
      if (options.error && options.abortBeforeError) {
        // Simulate a mid-generation abort: the model stream dies when the
        // route's own deadline signal fires, exactly like production.
        return {
          text: new Promise((_, reject) => params.abortSignal.addEventListener('abort', () => reject(options.error))),
          usage: new Promise(() => {}), finishReason: new Promise(() => {}),
        }
      }
      if (options.error) throw options.error
      return { text: Promise.resolve(options.raw ?? JSON.stringify({ unlistedRequirements: [], ...modelResult })), usage: Promise.resolve({}), finishReason: Promise.resolve(options.finishReason || 'stop') }
    } },
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) }, from }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({rpc: async (name, args) => {
      if (name === 'record_latency_metric') return { data: true, error: null }
      assert.equal(name, 'issue_story_review_receipt'); options.receipt?.(args); return {data: true, error: null}
    }, from}) },
    '@/lib/paragraph-summary': { hasEarlierParagraph: async () => false },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => { released++ } }) },
  })
  const request = async () => (await route.POST(new Request('http://localhost/api/evaluate', {
    method: 'POST', body: JSON.stringify({ text: content, locale,
      ...(options.storyContext ? {storyId: '11111111-1111-4111-8111-111111111111', sequence: 1, draftId} : {}) }),
  }))).json()
  const result = await request()
  assert.equal(released, 1)
  return result
}

test('body wording alone does not cause a fixed deduction', async () => {
  const content = `${chapter}\n\n她把“臀部”写进了报告。`
  const result = await evaluate({ base_score: 100, final_score: 100, evaluations: evaluations(), feedback: '已经通过。',
    literaryScores: { prose: 100, continuity: 100, plotProgress: 100 }, literaryEvidence,
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] }, paragraphComments: [],
    requestAdherence: { followed: true, detail: '没有遗漏要求。' } }, content)
  assert.equal(result.final_score, 100)
  assert.equal(result.requestAdherence.followed, true)
})

test('direct everyday wording does not receive the formal diction deduction', async () => {
  const result = await evaluate({
    base_score: 100, final_score: 100, evaluations: evaluations(), feedback: '已经通过。',
    literaryScores: { prose: 100, continuity: 100, plotProgress: 100 }, literaryEvidence,
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
    paragraphComments: [],
    requestAdherence: { followed: true, detail: '没有遗漏要求。' },
  }, `${chapter}他在对话里说了屁股。`)
  assert.equal(result.final_score, 100)
  assert.equal(result.evaluations.some(item => item.rule === '书面化身体用词'), false)
})

test('chapter total is the rounded average of three dimensions and ignores extra deductions', async () => {
  const rules = evaluations()
  rules[0] = { ...rules[0], violated: true, detail: '缺少必要铺垫', deduction: -30 }
  const result = await evaluate({
    base_score: 1, final_score: 1, evaluations: rules, feedback: '铺垫略少。',
    literaryScores: { prose: 88, continuity: 85, plotProgress: 81 },
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
  })
  assert.equal(result.rubricVersion, CRITIC_RUBRIC_VERSION)
  assert.equal(result.base_score, 85)
  assert.equal(result.final_score, 85)
  assert.deepEqual(result.evaluations, [])
})

test('chapter scores at 90 or higher require a verified quote and explanation per dimension', async () => {
  const result = await evaluate({ ...validReview(),
    literaryScores: { prose: 90, continuity: 96, plotProgress: 94 },
    literaryEvidence: {
      prose: literaryEvidence.prose,
      continuity: { ...literaryEvidence.continuity, quote: '我核对了第二份凭证' },
      plotProgress: { ...literaryEvidence.plotProgress, detail: '   ' },
    },
    unverifiedHighScores: ['prose'],
  }, chapter, 'zh', { advanced: true, storyContext: true })
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, false)
  assert.deepEqual(result.literaryScores, { prose: 90, continuity: 0, plotProgress: 0 })
  assert.equal(result.scorePending, true)
  assert.deepEqual(result.pendingLiteraryDimensions, ['continuity', 'plotProgress'])
  assert.deepEqual(result.literaryEvidence, { prose: literaryEvidence.prose })
  assert.deepEqual(result.unverifiedHighScores, ['continuity', 'plotProgress'])
})

test('missing high-score evidence leaves only the unsupported dimensions pending', async () => {
  const result = await evaluate({ ...validReview(), literaryScores: { prose: 84, continuity: 93, plotProgress: 85 } })
  assert.deepEqual(result.literaryScores, { prose: 84, continuity: 0, plotProgress: 85 })
  assert.deepEqual(result.unverifiedHighScores, ['continuity'])
})

test('editorial review leaves missing, fractional, and out-of-range scores pending', async () => {
  for (const prose of [undefined, 100.5, 83.5, -1]) {
    const result = await evaluate({ ...validReview(), literaryScores: { prose, continuity: 85, plotProgress: 90 } })
    assert.equal(result.reviewStatus, 'incomplete')
    assert.equal(result.scorePending, true)
    assert.ok(result.pendingLiteraryDimensions.includes('prose'))
  }
})

test('chapter review retains only unique valid scores for paragraphs with verified comments', async () => {
  const response = await evaluate({ ...validReview(),
    paragraphComments: [
      { paragraph: 1, quote: '原始凭证', issue: '缺少铺垫', suggestion: '补充由来', severity: 'major' },
      { paragraph: 2, quote: '不在原文', issue: '缺少时间', suggestion: '补充日期', severity: 'minor' },
      { paragraph: 3, quote: '放回抽屉', issue: '动作重复', suggestion: '合并描写', severity: 'minor' },
    ],
    paragraphScores: [1, 2, 3, 3, 4].map(paragraph => ({ paragraph, score: 99, literaryScores: { prose: 69, continuity: 80, plotProgress: 74 } })),
  }, `${chapter}\n\n她背过身。\n\n她把凭证放回抽屉。\n\n天晴了。`)
  assert.equal(response.paragraphComments.length, 2)
  assert.deepEqual(response.paragraphScores, [{ paragraph: 1, literaryScores: { prose: 69, continuity: 80, plotProgress: 74 }, score: 74 }])
})

const validReview = () => ({
  base_score: 100, final_score: 100, evaluations: evaluations(), feedback: '符合要求。',
  literaryScores: { prose: 90, continuity: 85, plotProgress: 90 },
  plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
  paragraphComments: [], requestAdherence: { followed: true, detail: '已核查全部要求。' },
})

test('an unfulfilled optional arc with an empty quote preserves the editorial report', async () => {
  const review = validReview()
  review.plotEvidence.localArcPayoffQuote = ''
  const result = await evaluate(review)
  assert.equal(result.errorCode, undefined)
  assert.deepEqual(result.evaluations, [])
  assert.equal(result.plotEvidence.localArcPayoffQuote, undefined)
  assert.equal(result.retryable, false) // Missing story context cannot be fixed by another model call.
})

test('advanced review accepts a quiet scene without a preset plan or mandatory plot movement', async () => {
  const review = validReview()
  review.plotEvidence.quote = ''
  let prompt
  const result = await evaluate(review, '晨光停在窗沿。屋里的茶杯还温着，没有人说话。', 'zh', {
    storyContext: true, advanced: true, capture: request => { prompt = request.prompt },
  })
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, false)
  assert.match(prompt, /写一段静止的晨景/)
  assert.doesNotMatch(prompt, /核对凭证|"pov"|"protagonist"|本章有计划/)
})

test('no plot progress is a negative editorial finding, not a failed AI call', async () => {
  const review = validReview()
  review.plotEvidence.quote = ''
  review.literaryScores.plotProgress = 0
  const result = await evaluate(review)
  assert.equal(result.errorCode, undefined)
  assert.equal(result.needsRevision, true)
  assert.ok(!result.continuityIssues.some(issue => issue.code === 'NO_PLOT_PROGRESS'))
  assert.deepEqual(result.evaluations, [])
})

test('unverifiable review evidence degrades to honest findings instead of failing the review', async () => {
  // A fabricated plot quote is removed before checking plan evidence.
  const review = validReview()
  review.plotEvidence.quote = '正文未出现的凭证已经送达'
  const result = await evaluate(review)
  assert.equal(result.errorCode, undefined)
  assert.equal(result.plotEvidence.quote, '')
  assert.ok(!result.continuityIssues.some(issue => issue.code === 'NO_PLOT_PROGRESS'))
  assert.equal(result.needsRevision, true)
})

test('resolved promise entries without verbatim quotes drop instead of failing the review', async () => {
  const review = validReview()
  review.plotEvidence.resolvedPromises = [
    { id: 'ch1-promise-chen-report', quote: '我核对了原始凭证' },
    { id: 'ch1-promise-shen-format', quote: '正文里没有这句承诺兑现' },
    { id: 'ch1-promise-zhouye-appeal', quote: '' },
  ]
  const result = await evaluate(review)
  assert.equal(result.errorCode, undefined)
  assert.deepEqual(result.plotEvidence.resolvedPromises, [{ id: 'ch1-promise-chen-report', quote: '我核对了原始凭证' }])
})

test('malformed adherence and paragraph sections degrade to neutral defaults', async () => {
  const review = validReview()
  review.requestAdherence = { followed: 'yes', detail: '' }
  review.paragraphComments = '不是数组'
  const result = await evaluate(review)
  assert.equal(result.errorCode, undefined)
  assert.equal(result.requestAdherence, undefined)
  assert.deepEqual(result.paragraphComments, [])
})

test('an unverifiable paragraph quote is dropped without failing the review', async () => {
  const review = validReview()
  review.paragraphComments = [
    { paragraph: 1, quote: '我核对了原始凭证', issue: '铺垫单薄', suggestion: '补充核对前的具体原因', severity: 'major' },
    { paragraph: 1, quote: '这段引文从未在正文出现', issue: '疑似改写引文', suggestion: '逐字复制原文再提交', severity: 'minor' },
  ]
  const result = await evaluate(review)
  assert.equal(result.errorCode, undefined)
  assert.equal(result.paragraphComments.length, 1)
  assert.equal(result.paragraphComments[0].quote, '我核对了原始凭证')
  assert.equal(result.needsRevision, true)
})

test('unverifiable paragraph quotes are dropped and verifiable ones survive', async () => {
  const review = validReview()
  review.paragraphComments = [
    { paragraph: 1, quote: '我核对了原始凭证', issue: '铺垫单薄', suggestion: '补充核对前的具体原因', severity: 'major' },
    { paragraph: 1, quote: '这段引文从未在正文出现', issue: '疑似改写引文', suggestion: '逐字复制原文再提交', severity: 'minor' },
    { paragraph: 1, quote: '另一条编造的引文', issue: '编造引文', suggestion: '逐字复制原文再提交', severity: 'minor' },
  ]
  const result = await evaluate(review)
  assert.equal(result.errorCode, undefined)
  assert.equal(result.paragraphComments.length, 1)
  assert.equal(result.paragraphComments[0].quote, '我核对了原始凭证')
  assert.equal(result.needsRevision, true)
})

test('review failures distinguish timeout, truncation, JSON, and empty output', async () => {
  for (const [options, expected] of [
    // The route's own deadline aborts a hanging model stream: a review timeout.
    [{ error: new DOMException('deadline exceeded', 'TimeoutError'), abortBeforeError: true }, 'REVIEW_TIMEOUT'],
    // A provider-side timeout is a provider failure, not a review timeout.
    [{ error: new Error('upstream request timed out') }, 'REVIEW_PROVIDER_ERROR'],
    [{ raw: '{"feedback":', finishReason: 'length' }, 'REVIEW_OUTPUT_TRUNCATED'],
    [{ raw: 'not JSON' }, 'REVIEW_INVALID_JSON'],
    [{ raw: '' }, 'REVIEW_EMPTY_OUTPUT'],
    [{ error: new Error('provider unavailable') }, 'REVIEW_PROVIDER_ERROR'],
  ]) {
    const result = await evaluate(validReview(), chapter, 'zh', options)
    assert.equal(result.reviewStatus, 'incomplete')
    assert.equal(result.errorCode, expected)
    assert.equal(result.needsRevision, true)
    assert.equal(result.retryable, true)
  }
})

test('JSON mode reviews the whole supported chapter, including text after character 20000', async () => {
  const ending = '她终于找到了丢失的原始文件。'
  const content = '开头的记录。'.repeat(3400) + '\n\n' + ending
  const review = validReview()
  review.plotEvidence.quote = ending
  let params
  const result = await evaluate(review, content, 'zh', {capture: value => { params = value }})
  assert.equal(result.errorCode, undefined)
  assert.ok(params.prompt.includes(ending))
  assert.equal((await params.output.responseFormat).type, 'json')
})

test('complete story review retains advisory plan findings and issues a receipt', async () => {
  const review = validReview()
  review.plotEvidence = {quote: '', resolvedPromises: [], localArcPayoffQuote: ''}
  review.planEvidence = {objectiveQuote: '', beats: [{beat: '检查原始凭证', quote: ''}], requiredPayoffs: []}
  let receipts = 0
  const result = await evaluate(review, chapter, 'zh', {storyContext: true, receipt: () => { receipts++ }})
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, false)
  assert.equal(result.errorCode, undefined)
  assert.ok(!result.continuityIssues.some(issue => issue.code === 'NO_PLOT_PROGRESS'))
  assert.ok(result.continuityIssues.some(issue => issue.code === 'PLAN_NOT_FULFILLED'))
  assert.equal(receipts, 1)
})

test('a valid full review still issues a receipt for the exact reviewed content', async () => {
  const review = validReview()
  review.planEvidence = {objectiveQuote: '我核对了原始凭证', beats: [{beat: '检查原始凭证', quote: '我核对了原始凭证'}], requiredPayoffs: []}
  let receipt
  const result = await evaluate(review, chapter, 'zh', {storyContext: true, receipt: value => { receipt = value }})
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, false)
  assert.equal(receipt.p_content_hash, require('node:crypto').createHash('sha256').update(chapter).digest('hex'))
})

test('a blocking paragraph comment prevents approval even with a perfect score and no rule deductions', async () => {
  const conflict = '当天的原始凭证始终没有开封。'
  const result = await evaluate({
    final_score: 100, evaluations: evaluations(), feedback: '必须先修复此处。',
    literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
    paragraphComments: [{ paragraph: 1, quote: '我核对了原始凭证', issue: '凭证查验与当天未开封的事实冲突', suggestion: '说明如何查验', severity: 'blocking',
      basis: { kind: 'conflict', source: 'chapter', quote: conflict } }],
    requestAdherence: { followed: true, detail: '符合设定。' },
  }, `${chapter}\n\n${conflict}`)
  assert.equal(result.needsRevision, true)
  const { checkNeedsRevision } = loadTS('src/lib/eval-judge.ts')
  assert.equal(checkNeedsRevision({ ...result, reviewStatus: 'complete' }), true)
  assert.equal(checkNeedsRevision({ ...result, reviewStatus: 'complete', continuityIssues: [], paragraphComments: [{ ...result.paragraphComments[0], severity: 'minor' }] }), false)
})

function contextualReview({ replacement = false, issueReceipt = true, blocking = false,
  original = chapter, text = chapter, revisionSuggestion, modelReview, requestInput, requirements,
  promptSnapshots = [], promises = [],
  premise = blocking ? '核查数据，必须确认凭证来源。' : '故事围绕核查数据和凭证展开。', preferences = '', preferencesVersion = 0,
  latestPreferencesVersion = preferencesVersion,
  sequence = 1, purpose, priorEnding = '', planOnlyInLiveState = false, missingPlan = false,
  objective = '核对原始凭证', beats = ['核对原始凭证'], requiredPayoffs = [] } = {}) {
  const storyId = '00000000-0000-4000-8000-000000000001'
  const segmentId = '00000000-0000-4000-8000-000000000002'
  const { initialSerialState } = loadTS('src/lib/serial-continuity.ts')
  const state = initialSerialState('first', '林晚', '完成调查', Array.from({ length: 5 }, (_, i) => ({ chapter: i + 1, objective, beats, requiredPayoffs })))
  state.lastReviewedChapter = sequence - 1
  state.promises = promises
  const snapshot = planOnlyInLiveState || missingPlan ? { ...state, chapterPlans: [] } : state
  if (missingPlan) state.chapterPlans = []
  state.facts.push({ key: '凭证', value: '前章保留的封存记录', evidence: { chapter: 1, quote: '封存记录' } })
  let prompt = '', system = '', receipt = null, contextVersion = 7
  const cache = requirementCache()
  const extracted = requirements ?? [
    ...(blocking ? [{ quote: '必须确认凭证来源', status: 'unmet' }] : []),
    ...(requestInput?.instruction && requestInput?.purpose === 'save' && modelReview?.requestAdherence?.followed === false
      ? [{ quote: requestInput.instruction, status: 'unmet' }] : []),
  ]
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    from(table) {
      if (table === 'author_requirement_extractions') return cache
      const data = table === 'stories' ? { premise, settings: { serialState: state }, last_memory_sequence: sequence - 1, review_context_version: contextVersion,
        review_preferences: preferences, review_preferences_version: preferencesVersion }
        : table === 'lore_cards' ? [
          { name: '凭证', aliases: [], category: 'rule', content: '未来第五章的结案结论', entity_state: { source: 'memory-worker' }, pinned: true },
          { name: '核对', aliases: [], category: 'rule', content: '用户手写核验要求', entity_state: {}, pinned: true },
        ] : table === 'serial_state_snapshots' ? { state: snapshot } : table === 'generation_prompt_snapshots' ? promptSnapshots
          : { id: segmentId, content: original, prompt_used: '核对账本，保留事实' }
      let versionOnly = false
      const q = { select(columns) { versionOnly = columns === 'review_preferences_version'; return this }, eq() { return this }, lt() { return this }, order() { return this }, limit() { return this }, in() { return this },
        single: async () => ({ data, error: null }),
        maybeSingle: async () => ({ data: versionOnly ? { review_preferences_version: latestPreferencesVersion } : data, error: null }),
        then(resolve, reject) { return Promise.resolve({ data: table === 'story_segments' ? (priorEnding ? [{ sequence: sequence - 1, content: priorEnding }] : []) : data, error: null }).then(resolve, reject) },
      }
      return q
    },
    rpc: async (name, args) => {
      if (name === 'record_latency_metric') return { data: true, error: null }
      assert.equal(name, 'issue_story_review_receipt')
      receipt = args
      return { data: issueReceipt, error: null }
    },
  }
  const { POST } = loadTS('src/app/api/evaluate/route.ts', {
    ai: { ...require('ai'), generateText: mockExtraction(extracted), streamText: input => {
      prompt = input.prompt
      system = input.system
      const listed = /\[逐条核查清单\]\n([^\n]*)/.exec(prompt)
      const requirementFindings = listed ? JSON.parse(listed[1]).flatMap(row => {
        const found = extracted.find(item => item.quote === row.quote)
        return found && found.status ? [{ id: row.id, status: found.status, evidence: found.evidence ?? '我核对了原始凭证',
          detail: found.detail || '正文核对了凭证。' }] : []
      }) : []
      return { text: JSON.stringify({
        final_score: 100, evaluations: evaluations(), feedback: '核验完成。',
        literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
        plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
        planEvidence: { objectiveQuote: '我核对了原始凭证', beats: [{ beat: '核对原始凭证', quote: '我核对了原始凭证' }], requiredPayoffs: [] },
        paragraphComments: blocking ? [{ paragraph: 1, quote: '我核对了原始凭证', issue: '尚未核验来源', suggestion: '核验来源', severity: 'blocking',
          basis: { kind: 'requirement', source: 'premise', quote: '必须确认凭证来源' } }] : [],
        requestAdherence: { followed: true, detail: '符合设定。' },
        requirementFindings, unlistedRequirements: [],
        ...(typeof modelReview === 'function' ? modelReview({ requirementFindings, prompt }) : modelReview),
      }), finishReason: 'stop' }
    } },
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/paragraph-summary': { hasEarlierParagraph: async () => false },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => client },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => {} }) },
  })
  const request = async overrides => (await POST(new Request('http://localhost/api/evaluate', { method: 'POST', body: JSON.stringify({ storyId, sequence, purpose, text, revisionSuggestion, ...(replacement ? { replacementSegmentId: segmentId } : { draftId }), ...requestInput, ...overrides }) }))).json()
  return { run: request, changeContext: () => { contextVersion++ },
    get prompt() { return prompt }, get system() { return system }, get receipt() { return receipt } }
}

test('identical save reviews reuse only passed model output and reissue the receipt', async () => {
  for (const blocking of [false, true]) {
    let calls = 0
    const fixture = contextualReview({ purpose: 'save', blocking, modelReview: () => { calls++; return {} } })
    const first = await fixture.run()
    const receipt = fixture.receipt
    const second = await fixture.run()
    assert.equal(calls, blocking ? 2 : 1)
    assert.notEqual(first.requestId, second.requestId)
    assert.equal(second.saveReviewReady, blocking ? undefined : true)
    if (!blocking) assert.notEqual(fixture.receipt, receipt)
    await fixture.run({ text: chapter + '又核对了一遍。' })
    assert.equal(calls, blocking ? 3 : 2)
    await fixture.run({ instruction: '检查合同。' })
    assert.equal(calls, blocking ? 4 : 3)
    fixture.changeContext()
    await fixture.run()
    assert.equal(calls, blocking ? 5 : 4)
  }
})

test('save review treats omitted plan evidence as advisory while enforcing author requirements', async () => {
  for (const blocking of [false, true]) {
    let calls = 0
    const fixture = contextualReview({ purpose: 'save', blocking, modelReview: () => {
      calls++
      return { planEvidence: undefined }
    } })
    const result = await fixture.run()
    assert.match(fixture.system, /planEvidence/)
    assert.equal(calls, 1)
    assert.equal(result.reviewStatus, 'complete')
    assert.ok(result.continuityIssues.some(issue => issue.code === 'PLAN_NOT_FULFILLED' && !issue.blocking))
    assert.equal(result.needsRevision, blocking)
    assert.equal(fixture.receipt === null, blocking)
  }
})

test('saved chapter review uses prior snapshot lore and preserves manual cards without future memory', async () => {
  const fixture = contextualReview({ replacement: true })
  const result = await fixture.run()
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, false)
  assert.match(fixture.prompt, /前章保留的封存记录/)
  assert.match(fixture.prompt, /用户手写核验要求/)
  assert.doesNotMatch(fixture.prompt, /未来第五章的结案结论/)
  assert.equal(fixture.receipt, null)
  assert.doesNotMatch(fixture.prompt, /修订前正文/)
})

test('saved chapter critiques retain verified comments when the rubric is malformed', async () => {
  const note = { paragraph: 1, quote: '我核对了原始凭证', issue: '缺少核对动机', suggestion: '交代核对原因', severity: 'major' }
  const modelReview = { literaryScores: { prose: 95 }, paragraphComments: [note] }
  const saved = contextualReview({ replacement: true, modelReview })
  const critique = await saved.run()
  assert.equal(critique.reviewStatus, 'complete')
  assert.equal(critique.scorePending, true)
  assert.deepEqual(critique.evaluations, [])
  assert.equal(critique.pendingLiteraryDimensions.length, 3)
  assert.deepEqual(critique.paragraphComments, [note])
  assert.equal(saved.receipt, null)

  const revision = contextualReview({ replacement: true, text: chapter + '凭证已封存。', modelReview })
  const revisionResult = await revision.run()
  assert.equal(revisionResult.reviewStatus, 'complete')
  assert.equal(revisionResult.scorePending, true)
  assert.equal(revision.receipt.p_decision, 'passed')
})

test('a context change during review cannot issue a passing receipt', async () => {
  const fixture = contextualReview({ issueReceipt: false })
  const result = await fixture.run()
  assert.equal(result.reviewStatus, 'incomplete')
  assert.equal(result.needsRevision, true)
})

test('a preference edit while chapter or paragraph review is running invalidates the response', async () => {
  const chapterReview = contextualReview({ preferencesVersion: 4, latestPreferencesVersion: 5, issueReceipt: false,
    requestInput: { purpose: 'save' } })
  const chapterResult = await chapterReview.run()
  assert.equal(chapterResult.errorCode, 'REVIEW_PREFERENCES_CHANGED')
  assert.equal(chapterResult.reviewPreferencesVersion, 5)
  assert.equal(chapterResult.saveReviewReady, undefined)

  const paragraphReview = contextualReview({ preferencesVersion: 4, latestPreferencesVersion: 5,
    requestInput: { purpose: 'paragraph', paragraph: { number: 1 } },
    modelReview: { before: { literaryScores: { prose: 80, continuity: 80, plotProgress: 80 }, feedback: '核验完成。', blocking: [] } },
  })
  assert.deepEqual(await paragraphReview.run(), { error: 'REVIEW_PREFERENCES_CHANGED', reviewPreferencesVersion: 5 })
  assert.equal(paragraphReview.receipt, null)
})

test('blocking paragraph feedback never receives a save receipt', async () => {
  const fixture = contextualReview({ blocking: true })
  const result = await fixture.run()
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, true)
  assert.equal(fixture.receipt, null)
})

test('a saved revision can use a chapter plan created after its prior snapshot', async () => {
  const fixture = contextualReview({ replacement: true, text: chapter + '她将凭证封存。', sequence: 2,
    priorEnding: '前一晚她确认了封条。', planOnlyInLiveState: true })
  const result = await fixture.run()
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, false)
  assert.equal(fixture.receipt.p_context_version, 7)
  assert.equal(fixture.receipt.p_reviewed_memory_sequence, 1)
})

test('an explicit revision requires a verified verdict before a save receipt is issued', async () => {
  const instruction = '只写大便排泄，排除小便。'
  const before = chapter + '\n\n医生分别记录了两种排泄情况。'
  const excluded = '医生还问她一天解几次小手。'
  const kept = chapter + '\n\n医生只记录了她的排便情况。'
  const missed = { followed: false, detail: excluded, basis: { kind: 'requirement', source: 'instruction', quote: instruction } }
  for (const requestAdherence of [undefined, { ...missed, basis: { ...missed.basis, quote: '禁止使用卫生间' } }, missed]) {
    const fixture = contextualReview({
      replacement: true, original: before, text: kept + excluded, requestInput: { revisionScope: 'chapter', instruction },
      modelReview: { requestAdherence },
    })
    const result = await fixture.run()
    assert.equal(result.needsRevision, true)
    assert.equal(fixture.receipt, null)
    assert.match(fixture.prompt, /同义词、间接描写/)
    // Instruction is previewed before the chapter body and verified after it.
    assert.ok(fixture.prompt.lastIndexOf(instruction) > fixture.prompt.indexOf(excluded))
    if (requestAdherence === missed) {
      assert.equal(result.reviewStatus, 'complete')
      assert.deepEqual(result.requestAdherence, missed)
    } else {
      assert.equal(result.errorCode, 'REVIEW_INVALID_EVIDENCE')
    }
  }
  for (const replacement of [true, false]) {
    const fixture = contextualReview({
      replacement, original: before, text: kept, requestInput: { revisionScope: 'chapter', instruction, revisionId: '00000000-0000-4000-8000-000000000010',
        ...(!replacement ? { revisionOriginal: before } : {}) },
      requirements: [{ quote: instruction, status: 'met', evidence: '医生只记录了她的排便情况。' }],
      modelReview: { requestAdherence: { followed: true, detail: '保留排便记录，已删去排尿情节。' } },
    })
    const result = await fixture.run()
    assert.equal(result.requestAdherence.followed, true)
    assert.ok(fixture.prompt.includes(`[修订前正文]\n${before}`))
    assert.equal(Boolean(fixture.receipt), replacement)
  }
})

test('reviewing the saved text does not require a missing historical plan or issue a receipt', async () => {
  const fixture = contextualReview({ replacement: true, sequence: 2,
    priorEnding: '前一晚她确认了封条。', missingPlan: true })
  assert.equal((await fixture.run()).reviewStatus, 'complete')
  assert.equal(fixture.receipt, null)
})

test('cross-chapter continuity feedback blocks saving only with quotes from both chapters', async () => {
  const priorEnding = '陈恪把木尺收进抽屉。'
  const quote = '木尺还搁在桌上。'
  const text = `${chapter}\n\n${quote}`
  const comment = { paragraph: 2, quote, priorQuote: priorEnding, issue: '木尺的位置变化缺少交代。', suggestion: '先写陈恪从抽屉里取出木尺。', severity: 'blocking' }
  for (const [notes, blocks] of [
    [[comment], true],
    [[{ ...comment, priorQuote: '陈恪把木尺锁进柜子。' }], false],
    [[{ ...comment, quote: '木尺还搁在，桌上' }], false],
    [[], false],
  ]) {
    const candidate = notes.length ? text : text.replace(quote, '陈恪从抽屉里取出木尺，把它搁在桌上。')
    const fixture = contextualReview({ sequence: 2, purpose: 'save', priorEnding, text: candidate, modelReview: { paragraphComments: notes } })
    const result = await fixture.run()
    assert.equal(result.reviewStatus, 'complete')
    assert.equal(result.needsRevision, blocks)
    assert.equal(result.paragraphComments.length, Number(blocks))
    assert.match(fixture.prompt, /陈恪把木尺收进抽屉/)
    assert.match(fixture.prompt, /priorQuote/)
    assert.equal(fixture.receipt === null, notes.length > 0)
    if (notes.length && !blocks) assert.equal(result.errorCode, "REQUIREMENTS_UNVERIFIED")
    assert.equal(result.saveReviewReady, notes.length ? undefined : true)
  }
})

const suggestion = { paragraph: 2, quote: '找到了文件。', issue: '遗漏文件来源', suggestion: '说明在档案室找到文件' }
const original = `${chapter}\n\n找到了文件。`
const revised = `${chapter}\n\n在档案室找到了文件。`

test('an annotation adoption always receives a receipt for its reviewed bytes', async () => {
  // The adoption is user-approved: even when the whole-chapter review keeps
  // blocking findings (a blocking paragraph comment here), the patched bytes
  // are stamped so the fenced write can proceed and the next iteration works
  // from the fresh report.
  const fixture = contextualReview({ replacement: true, blocking: true, original, text: revised,
    revisionSuggestion: suggestion })
  const result = await fixture.run()
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, true)
  assert.equal(result.paragraphComments[0].paragraph, 1)
  assert.equal(result.suggestionReview, undefined)
  assert.match(fixture.prompt, /"before":"找到了文件。","after":"在档案室找到了文件。"/)
  assert.equal(fixture.receipt.p_content_hash, require('node:crypto').createHash('sha256').update(revised).digest('hex'))
  assert.equal(fixture.receipt.p_context_version, 7)
})

test('adoption still refuses to write when the review context changed mid-flight', async () => {
  const fixture = contextualReview({ replacement: true, original, text: revised,
    revisionSuggestion: suggestion, issueReceipt: false })
  const result = await fixture.run()
  assert.equal(result.reviewStatus, 'incomplete')
  assert.equal(result.errorCode, 'REVIEW_RECEIPT_FAILED')
})

test('plain saved-chapter reviews without adoption still require a passing verdict for a receipt', async () => {
  const fixture = contextualReview({ replacement: true, blocking: true })
  const result = await fixture.run()
  assert.equal(result.needsRevision, true)
  assert.equal(fixture.receipt, null)
})

test('plan evidence demonstrates plot progress when the general quote is missing', async () => {
  const fixture = contextualReview({ replacement: true, modelReview: {
    plotEvidence: { quote: '', resolvedPromises: [] },
    planEvidence: { objectiveQuote: '我核对了原始凭证', beats: [{ beat: '核对原始凭证', quote: '我核对了原始凭证' }], requiredPayoffs: [] },
  } })
  const result = await fixture.run()
  assert.ok(!result.continuityIssues?.some(issue => issue.code === 'NO_PLOT_PROGRESS'))
  assert.equal(result.plotEvidence.quote, '我核对了原始凭证')
  assert.equal(result.needsRevision, false)
})

test('suggestion review rejects edits outside the cited paragraph and stale quotes before calling the model', async () => {
  for (const [overrides, code] of [
    [{ text: revised.replace('银行流水', '收据') }, 'INVALID_SUGGESTION_PATCH'],
    [{ revisionSuggestion: { ...suggestion, quote: '旧稿已不同' } }, 'SOURCE_CHANGED'],
    [{ replacement: false }, 'INVALID_REQUEST'],
  ]) {
    const fixture = contextualReview({ replacement: true, original, text: revised,
      revisionSuggestion: suggestion, ...overrides })
    assert.equal((await fixture.run()).error, code)
    assert.equal(fixture.prompt, '')
    assert.equal(fixture.receipt, null)
  }
})

test('paired paragraph review scores both versions in one call without issuing a save receipt', async () => {
  const before = { literaryScores: { prose: 70, continuity: 80, plotProgress: 69 }, feedback: '交代文件来源。', blocking: [] }
  const after = { literaryScores: { prose: 88, continuity: 84, plotProgress: 88 }, feedback: '来源明确。', blocking: [] }
  const fixture = contextualReview({ replacement: true, original, text: original, preferences: '看心理变化和叙事张力', preferencesVersion: 4,
    requestInput: { purpose: 'paragraph', paragraph: { number: 2, replacement: '在档案室找到了文件。', revisionInstruction: '交代文件来源' } },
    modelReview: { before, after, comparison: '明确地点。', instructionMet: true, introducedBlocking: false } })
  const result = await fixture.run()
  const prompt = JSON.parse(fixture.prompt)
  assert.equal(result.before.score, 73)
  assert.equal(result.after.score, 87)
  assert.equal(prompt.before, '找到了文件。')
  assert.equal(prompt.after, '在档案室找到了文件。')
  assert.equal(prompt.chapterInstruction, '核对账本，保留事实')
  assert.equal(prompt.reviewPreferences, '看心理变化和叙事张力')
  assert.match(fixture.system, /心理深度看因果和变化/)
  assert.equal(result.reviewPreferencesVersion, 4)
  assert.equal(prompt.revisionInstruction, '交代文件来源')
  assert.match(prompt.lore, /用户手写核验要求/)
  assert.equal(fixture.receipt, null)
})

test('saved preferences and equivalent narrative outcomes apply to save preflight', async () => {
  const preferences = '核对方式可以随情境变化。重点看人物在压力下如何作出选择。'
  const premise = '必须当面查验去年的账本。'
  const proofA = '我当面对去年账本逐页查验，发现签名不符。'
  const proofB = '我通过档案室的电子原件核对了签名，决定先保全凭证。'
  for (const proof of [proofA, proofB]) {
    const allowance = '核对方式可以随情境变化。'
    const fixture = contextualReview({ text: proof, premise, preferences, preferencesVersion: 3, requestInput: { purpose: 'save' },
      requirements: [{ quote: premise, status: 'met', evidence: proof }, { quote: allowance, status: 'met', evidence: proof }],
      modelReview: ({ requirementFindings }) => ({
        plotEvidence: { quote: proof, resolvedPromises: [] },
        planEvidence: { objectiveQuote: proof, beats: [{ beat: '核对原始凭证', quote: proof }], requiredPayoffs: [] },
        requirementFindings: requirementFindings.map((item, index) => index === 0 && proof === proofB
          ? { ...item, overrideId: requirementFindings[1].id, overrideQuote: allowance } : item),
      }),
    })
    const result = await fixture.run()
    assert.equal(result.saveReviewReady, true)
    assert.equal(result.reviewPreferencesVersion, 3)
    assert.equal(result.planEvidence.beats[0].quote, proof)
    assert.match(fixture.prompt, /以不同方式实现了同等叙事效果/)
    assert.ok(fixture.prompt.includes(premise) && fixture.prompt.includes(preferences))
    assert.match(fixture.system, /偏好.*可以明确放宽原始设定里的写法要求/)
    assert.match(fixture.system, /不做文学评分/)
    assert.ok(fixture.receipt)
  }
})

test('repetition with a cited narrative cost stays advisory', async () => {
  const repeated = '我第二次核对同一份凭证，确认了同一个金额。'
  const fixture = contextualReview({ text: `${chapter}\n\n${repeated}`, requestInput: { purpose: 'save' },
    modelReview: { literaryScores: { prose: 73, continuity: 93, plotProgress: 90 },
      paragraphComments: [{ paragraph: 2, quote: repeated, issue: 'P1 已核对金额，这次核对没有改变结论或风险。', suggestion: '合并两次核对。', severity: 'major' }] },
  })
  const result = await fixture.run()
  assert.equal(result.paragraphComments[0].severity, 'major')
  assert.equal(result.literaryScores.prose, 73)
  assert.equal(result.saveReviewReady, true)
  assert.equal(result.coreReview, true)
})

test('style preferences and unverified citations do not create blocking findings', async () => {
  const fixture = contextualReview({
    preferences: '喜欢当面查验。', requestInput: { purpose: 'save' },
    modelReview: {
      requestAdherence: { followed: false, detail: '没有用偏好的写法。', basis: { kind: 'requirement', source: 'reviewPreferences', quote: '喜欢当面查验' } },
      paragraphComments: [
        { paragraph: 1, quote: '我核对了原始凭证', issue: '核对口径冲突', suggestion: '核对', severity: 'blocking',
          basis: { kind: 'conflict', source: 'chapter', quote: '正文里不存在的冲突证据' } },
        { paragraph: 1, quote: '我核对了原始凭证', issue: '核对口径冲突', suggestion: '核对', severity: 'blocking',
          basis: { kind: 'conflict', source: 'chapter', quote: '核对了原始凭证' } },
      ],
    },
  })
  const result = await fixture.run()
  assert.equal(result.requestAdherence, undefined)
  assert.deepEqual(result.paragraphComments, [])
  assert.equal(result.errorCode, 'REQUIREMENTS_UNVERIFIED')
  assert.equal(fixture.receipt, null)
})

test('an unmet explicit chapter requirement blocks even with story preferences', async () => {
  const requirement = '本章必须交代凭证的来源。'
  const fixture = contextualReview({ preferences: '调查过程可以省略。', requestInput: { purpose: 'save', instruction: requirement },
    modelReview: { requestAdherence: { followed: false, detail: '只核对金额，未交代来源。',
      basis: { kind: 'requirement', source: 'instruction', quote: requirement } } },
  })
  const result = await fixture.run()
  assert.equal(result.requestAdherence.basis.quote, requirement)
  assert.equal(result.needsRevision, true)
  assert.equal(fixture.receipt, null)
})

test('a change of direction proves plot progress while a missing generated goal remains advisory', async () => {
  const direction = '我怕打草惊蛇，决定撤回原来的调查申请。'
  const fixture = contextualReview({ text: `${chapter}\n\n${direction}`, objective: '建立明确的短期目标',
    modelReview: {
      plotEvidence: { quote: direction, resolvedPromises: [] },
      planEvidence: { objectiveQuote: '', beats: [{ beat: '核对原始凭证', quote: '我核对了原始凭证' }], requiredPayoffs: [] },
    },
  })
  const result = await fixture.run()
  assert.equal(result.plotEvidence.quote, direction)
  assert.deepEqual(result.continuityIssues.map(issue => issue.code), ['PLAN_NOT_FULFILLED'])
  assert.equal(result.needsRevision, false)
  assert.equal(fixture.receipt.p_decision, 'passed')
})

test('the continuity rubric distinguishes a rule change and a finding corrected by new evidence', async () => {
  const oldRule = '去年，所有凭证都要交原件。'
  const newRule = '本周起，带签章的电子副本也能存档。'
  const initialCount = '我先按登记表算成三十二份。'
  const correctedCount = '看到撤回通知，我剔除了十二份作废材料，带着剩余二十份去找负责人。'
  const fixture = contextualReview({ text: [oldRule, newRule, initialCount, correctedCount].join('\n\n'),
    requestInput: { purpose: 'save' },
    modelReview: {
      plotEvidence: { quote: correctedCount, resolvedPromises: [] },
      planEvidence: { objectiveQuote: correctedCount, beats: [{ beat: '核对原始凭证', quote: correctedCount }], requiredPayoffs: [] },
    },
  })
  const result = await fixture.run()
  assert.match(fixture.system, /同一事件、时间、适用对象和信息状态/)
  assert.match(fixture.system, /获得新证据后的更正/)
  assert.deepEqual(result.paragraphComments, [])
  assert.equal(result.saveReviewReady, true)
})

test('paragraph review refuses stale saved text, out-of-range targets, and split paragraphs before a model call', async () => {
  for (const [text, paragraph, error] of [
    [revised, { number: 2 }, 'SOURCE_CHANGED'],
    [original, { number: 3 }, 'INVALID_SUGGESTION_PATCH'],
    [original, { number: 2, replacement: '第一段。\n\n第二段。' }, 'INVALID_SUGGESTION_PATCH'],
  ]) {
    const fixture = contextualReview({ replacement: true, original, text, requestInput: { purpose: 'paragraph', paragraph } })
    assert.equal((await fixture.run()).error, error)
    assert.equal(fixture.prompt, '')
    assert.equal(fixture.receipt, null)
  }
})

test('save preflight requires a verdict and verbatim prose evidence for every semantic requirement', async () => {
  const requirement = '说明她为什么坚持核查旧账。'
  for (const finding of [{}, { status: 'met', evidence: '她答应替母亲讨回欠款。' }, { status: 'unmet' }]) {
    const fixture = contextualReview({ requestInput: { purpose: 'save', instruction: requirement },
      requirements: [{ quote: requirement, ...finding }],
      modelReview: { literaryScores: { prose: 97, continuity: 99, plotProgress: 98 }, literaryEvidence },
    })
    const result = await fixture.run()
    assert.deepEqual(result.requirementFindings.map(item => item.status), [finding.status === 'unmet' ? 'unmet' : 'unverified'])
    assert.equal(result.saveReviewReady, undefined)
    assert.equal(fixture.receipt, null)
    if (finding.status === 'unmet') assert.equal(result.literaryScores.continuity, 79)
  }
})

test('only drafts without the prohibited closing line receive a passing receipt', async () => {
  for (const [suffix, passes] of [['全剧终。她关上门。', true], ['她关上门。全剧终。', false]]) {
    const fixture = contextualReview({ text: `${chapter}${suffix}`,
      requestInput: { purpose: 'save', instruction: '不要以『全剧终。』结尾' } })
    await fixture.run()
    assert.equal(fixture.receipt?.p_decision === 'passed', passes)
  }
})

test('save reviews the original directions when automatic extraction misses a requirement', async () => {
  const direction = '请在最后一幕交代为何退信。'
  const fixture = contextualReview({ premise: '', requestInput: { purpose: 'save', instruction: direction }, requirements: [],
    modelReview: { unlistedRequirements: [{ sourceKey: 'chapter', quote: direction, status: 'unmet',
      evidence: '我核对了原始凭证', detail: '没有交代退信原因。' }] },
  })
  const result = await fixture.run()
  assert.equal(result.requirementChecklist, undefined)
  assert.deepEqual(result.requirementFindings.map(item => [item.quote, item.status]), [[direction, 'unmet']])
  assert.equal(result.saveReviewReady, undefined)
  assert.equal(fixture.receipt, null)
})

test('a soft instruction is reviewed and can pass without a manual confirmation', async () => {
  const soft = contextualReview({ premise: '', requestInput: { purpose: 'save', instruction: '语气可以自然些。' } })
  const reviewed = await soft.run()
  assert.equal(reviewed.reviewStatus, 'complete')
  assert.deepEqual(reviewed.requirementFindings, [])
  assert.equal(reviewed.saveReviewReady, true)
  assert.equal(soft.receipt?.p_decision, 'passed')
})

test('save requires verified coverage of source text and rejects invented requirements', async () => {
  for (const output of [undefined, [{ sourceKey: 'chapter', quote: '原文没有这句', status: 'met',
    evidence: chapter, detail: '已经落实。' }]]) {
    const fixture = contextualReview({ premise: '', requestInput: { purpose: 'save', instruction: '语气可以自然些。' },
      modelReview: { unlistedRequirements: output } })
    const result = await fixture.run()
    assert.equal(result.errorCode, 'REQUIREMENTS_UNVERIFIED')
    assert.equal(result.reviewStatus, 'complete')
    assert.equal(result.saveReviewReady, undefined)
    assert.equal(fixture.receipt, null)
  }
})

test('an unresolved conflict quotes both original directions and holds the receipt', async () => {
  const first = '请让林晚当场拆开信。'
  const second = '请把拆信的场景留到下一章。'
  const question = '林晚是这章拆信，还是下一章再拆？'
  const fixture = contextualReview({ premise: '', requestInput: { purpose: 'save', instruction: first + second },
    modelReview: { requirementConflict: { first: { sourceKey: 'chapter', quote: first },
      second: { sourceKey: 'chapter', quote: second }, question } } })
  const result = await fixture.run()
  assert.deepEqual(result.requirementConflict, { quotes: [first, second], question })
  assert.equal(result.retryable, false)
  assert.equal(result.saveReviewReady, undefined)
  assert.equal(fixture.receipt, null)
})

test('an explicit choice of one closing line accepts either alternative in the required position', async () => {
  const instruction = '以「全剧终。」或「剧终。」结尾，二选一。'
  for (const [ending, passes] of [['全剧终。', true], ['剧终。', true], ['全剧终。我回头看了一眼。', false]]) {
    const fixture = contextualReview({ text: `${chapter}${ending}`, requestInput: { purpose: 'save', instruction } })
    await fixture.run()
    assert.equal(fixture.receipt?.p_decision === 'passed', passes)
  }
})

test('a required last sentence must begin at a sentence boundary', async () => {
  const instruction = '最后一句保留原句“她关上门。”'
  for (const [ending, passes] of [['她关上门。', true], ['火光落在她脸上，最后她关上门。', false]]) {
    const fixture = contextualReview({ text: `${chapter}${ending}`, requestInput: { purpose: 'save', instruction } })
    await fixture.run()
    assert.equal(fixture.receipt?.p_decision === 'passed', passes)
  }
})

test('a conditional closing constraint keeps both branches in one semantic review', async () => {
  const instruction = '要是信已寄出，\n不要以「全剧终。」结尾；否则以「退回。」结尾。'
  for (const [ending, passes] of [['她寄出了信。门关上了。', true], ['她寄出了信。全剧终。', false], ['她没有寄信。退回。', true]]) {
    const fixture = contextualReview({ text: `${chapter}${ending}`, requestInput: { purpose: 'save', instruction },
      requirements: [{ quote: '不要以「全剧终。」结尾' }],
      modelReview: ({ prompt }) => {
        const [item] = JSON.parse(/\[逐条核查清单\]\n([^\n]*)/.exec(prompt)[1])
        assert.equal(item.quote, instruction)
        return { requirementFindings: [{ id: item.id, status: passes ? 'met' : 'unmet', evidence: ending, detail: '按正文中的寄信结果判断结尾。' }] }
      },
    })
    await fixture.run()
    assert.equal(fixture.receipt?.p_decision === 'passed', passes)
  }
})

test('a closing restriction split across lines keeps its condition or exception', async () => {
  const ban = '不要以『全剧终。』结尾'
  for (const instruction of [`如果她还没有醒\n${ban}`, `${ban}\r\n除非她已经醒了。`]) {
    const ending = '她从梦里惊醒。全剧终。'
    const fixture = contextualReview({ text: `${chapter}${ending}`, requestInput: { purpose: 'save', instruction },
      requirements: [{ quote: ban }], modelReview: ({ prompt }) => {
        const [item] = JSON.parse(/\[逐条核查清单\]\n([^\n]*)/.exec(prompt)[1])
        assert.equal(item.quote, instruction)
        return { requirementFindings: [{ id: item.id, status: 'met', evidence: ending, detail: '正文已经写明她醒来。' }] }
      },
    })
    await fixture.run()
    assert.equal(fixture.receipt?.p_decision, 'passed')
  }
})

test('an author supplement uses the exact source quote without expanding an unrelated condition', async () => {
  const direction = '请在最后一幕交代为何退信。'
  const instruction = `她想，如果下雨就带伞。\n${direction}\n风格尽量轻快。`
  const fixture = contextualReview({ premise: '', requestInput: { purpose: 'save', instruction }, requirements: [] })
  const initial = await fixture.run()
  const version = initial.requirementSources.version
  const result = await fixture.run({ requirementConfirmation: { version, items: [{ sourceKey: 'chapter', quote: direction }] } })
  assert.deepEqual(result.requirementFindings.map(item => [item.quote, item.status]), [[direction, 'unverified']])
  assert.equal(result.saveReviewReady, undefined)
  assert.equal(fixture.receipt?.p_decision, 'passed', 'only the initial review issued a receipt')
  const invalid = await fixture.run({ requirementConfirmation: { version, items: [{ sourceKey: 'chapter', quote: '不在原文中' }] } })
  assert.equal(invalid.error, 'INVALID_REQUIREMENT_CONFIRMATION')
})

test('empty or stale supplements cannot remove a programmatic requirement', async () => {
  const instruction = '不要以『全剧终。』结尾'
  const fixture = contextualReview({ premise: '', text: `${chapter}全剧终。`,
    requestInput: { purpose: 'save', instruction: '语气可以自然些。' } })
  const first = await fixture.run()
  const priorReceipt = fixture.receipt
  const stale = await fixture.run({ instruction, requirementConfirmation: { version: first.requirementSources.version, items: [] } })
  assert.notEqual(stale.requirementSources.version, first.requirementSources.version)
  const empty = await fixture.run({ instruction, requirementConfirmation: { version: stale.requirementSources.version, items: [] } })
  for (const result of [stale, empty]) {
    assert.equal(result.saveReviewReady, undefined)
    assert.deepEqual(result.requirementFindings.map(item => [item.quote, item.status]), [[instruction, 'unmet']])
  }
  assert.equal(fixture.receipt, priorReceipt)
})

test('one character and generic praise cannot receive a verified high score', async () => {
  const fixture = contextualReview({ requestInput: { purpose: 'save' },
    modelReview: { literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
      literaryEvidence: Object.fromEntries(['prose', 'continuity', 'plotProgress'].map(key => [key, { quote: '我', detail: '写得很好' }])) },
  })
  const result = await fixture.run()
  assert.equal(result.scorePending, true)
  assert.equal(result.pendingLiteraryDimensions.length, 3)
  assert.equal(result.saveReviewReady, true)
})

test('a verified author change can cover an old plan item and records its basis', async () => {
  const direction = '本章必须写她决定停止核账。'
  const quote = '我决定今天到此为止，把旧账留到明天。'
  for (const forged of [true, false]) {
    const fixture = contextualReview({ objective: '完成当晚核账', text: `${chapter}\n\n${quote}`,
      requestInput: { purpose: 'save', instruction: direction },
      requirements: [{ quote: direction, status: 'met', evidence: quote }],
      modelReview: ({ requirementFindings }) => ({
        planEvidence: { objectiveQuote: '', beats: [{ beat: '核对原始凭证', quote: '我核对了原始凭证' }], requiredPayoffs: [] },
        planOverrides: [{ item: '完成当晚核账', requirementId: requirementFindings[0].id,
          quote: forged ? '作者没有说过这一句。' : direction, replacementQuote: quote, detail: '停止核账的决定覆盖当晚完成的计划。' }],
      }),
    })
    const result = await fixture.run()
    assert.equal(result.planOverrides.length, forged ? 0 : 1)
    assert.equal(result.saveReviewReady, true)
    assert.equal(result.continuityIssues.some(item => item.code === 'PLAN_NOT_FULFILLED'), forged)
  }
})

test('omission by extraction cannot hide the semantic part of a mixed instruction', async () => {
  const instruction = '全文恰好两段，并且必须交代她为何退信。'
  const fixture = contextualReview({ text: `${chapter}\n\n她把信放在桌边，最后决定将它退回。`,
    requestInput: { purpose: 'save', instruction },
    requirements: [{ quote: instruction }],
  })
  const result = await fixture.run()
  assert.deepEqual(result.requirementFindings.map(item => [item.quote, item.status]), [
    ['全文恰好两段', 'met'], ['必须交代她为何退信。', 'unverified'],
  ])
  assert.equal(fixture.receipt, null)
})

test('a real length or format constraint cannot cover an unrelated chapter plan item', async () => {
  const direction = '全文恰好两段。'
  const quote = '我决定今天到此为止，把旧账留到明天。'
  const fixture = contextualReview({ objective: '完成当晚核账', text: `${chapter}\n\n${quote}`,
    requestInput: { purpose: 'save', instruction: direction },
    requirements: [{ quote: direction, status: 'met' }],
    modelReview: ({ requirementFindings }) => ({
      planEvidence: { objectiveQuote: '', beats: [{ beat: '核对原始凭证', quote: '我核对了原始凭证' }], requiredPayoffs: [] },
      planOverrides: [{ item: '完成当晚核账', requirementId: requirementFindings[0].id, quote: direction,
        replacementQuote: quote, detail: '作者要求优先。' }],
    }),
  })
  const result = await fixture.run()
  assert.deepEqual(result.planOverrides, [])
  assert.equal(fixture.receipt.p_decision, 'passed')
  assert.ok(result.continuityIssues.some(issue => !issue.blocking && issue.code === 'PLAN_NOT_FULFILLED'))
})

test('a continuation can supersede a future plan item with proof inside its range, while due promises still block', async () => {
  const id = '00000000-0000-4000-8000-000000000065'
  const proof = '我放下算盘，决定先把散落的账册全部封存。'
  const plan = '完成当晚核账'
  for (const variant of ['valid', 'outside', 'fulfilled', 'due', 'style']) {
    const direction = variant === 'style' ? '接下来尽量用更自然的语气。' : '接下来不要再核账，先把账册封存。'
    const scoped = variant === 'outside' ? '我把最后一份原始凭证留在桌上。' : proof
    const prefix = variant === 'outside' ? chapter + proof : chapter
    const text = prefix + '\n\n' + scoped
    const fixture = contextualReview({ text, objective: plan, requirements: [{ quote: direction, status: 'met', evidence: scoped }],
      requestInput: { purpose: 'save', promptRequestIds: [id], instructionState: { ranges: { [id]: { start: prefix.length + 2, end: text.length } } } },
      promptSnapshots: [{ request_id: id, mode: 'continuation', supplemental_instruction: direction, is_default: true }],
      promises: variant === 'due' ? [{ id: 'due', description: '当晚查明旧账去向', dueChapter: 1,
        evidence: { chapter: 1, quote: '把旧账查清楚。' } }] : [],
      modelReview: ({ requirementFindings }) => ({
        planEvidence: { objectiveQuote: variant === 'fulfilled' ? chapter : '', beats: [{ beat: '核对原始凭证', quote: chapter }], requiredPayoffs: [] },
        planOverrides: [{ item: plan, requirementId: requirementFindings[0].id, quote: direction,
          replacementQuote: proof, detail: '作者要求把停止核账写成当前方向。' }],
      }),
    })
    const review = await fixture.run()
    assert.equal(review.planOverrides?.length, variant === 'valid' || variant === 'due' ? 1 : 0, variant)
    assert.equal(fixture.receipt?.p_decision === 'passed', variant !== 'due', variant)
    if (variant === 'due') assert.ok(review.continuityIssues.some(issue => issue.code === 'OVERDUE_PROMISE'))
  }
})

test('a soft whole-chapter goal has its own adoption verdict and a saved edit still requires continuity', async () => {
  const goal = '让语气更自然一点'
  const proof = '对完凭证，我才发现报表和流水其实是一致的。'
  const text = chapter + proof
  const revisionGoal = { status: 'met', evidence: proof, detail: '把核账结果改成更口语的第一人称叙述。' }
  for (const { replacement, result, passes } of [
    { replacement: false, result: revisionGoal, passes: true },
    { replacement: true, result: revisionGoal, passes: true },
    { replacement: true, result: { ...revisionGoal, evidence: '这句正文不存在。' }, passes: false },
    { replacement: true, result: { ...revisionGoal, status: 'unmet' }, passes: false },
  ]) {
    const fixture = contextualReview({ replacement, text, requirements: [],
      requestInput: { revisionScope: 'chapter', revisionId: draftId, instruction: goal, ...(replacement ? {} : { revisionOriginal: chapter }) },
      modelReview: { revisionGoal: result },
    })
    const review = await fixture.run()
    assert.equal(review.revisionGoal?.status === 'met', passes)
    assert.equal(review.revisionAdoptionReady, passes)
    assert.equal(fixture.receipt?.p_decision === 'passed', replacement && passes)
  }
  const blocked = contextualReview({ replacement: true, text, promises:[{id:'due',dueChapter:1,description:'保全账本原件',evidence:{chapter:1,quote:'把账本收好。'}}], objective: '保全账本原件', requirements: [],
    requestInput: { revisionScope: 'chapter', revisionId: draftId, instruction: goal },
    modelReview: { revisionGoal, planEvidence: { objectiveQuote: '', beats: [{ beat: '核对原始凭证', quote: chapter }], requiredPayoffs: [] } },
  })
  const review = await blocked.run()
  assert.equal(review.revisionGoal?.status, 'met')
  assert.equal(review.revisionAdoptionReady, false)
  assert.equal(blocked.receipt, null)
})

test('save issues a receipt for a static scene when only generated beats are missing', async () => {
  const fixture = contextualReview({requestInput:{purpose:'save'}, modelReview:{
    plotEvidence:{quote:'',resolvedPromises:[]},
    planEvidence:{objectiveQuote:'',beats:[],requiredPayoffs:[]},
  }})
  const result = await fixture.run()
  assert.equal(result.needsRevision,false)
  assert.equal(result.saveReviewReady,true)
  assert.equal(fixture.receipt.p_decision,'passed')
  assert.ok(result.continuityIssues.some(row=>row.code==='PLAN_NOT_FULFILLED' && !row.blocking))
})

test('a completed report alone or contradictory evidence cannot certify a save', () => {
  const {hasSaveReceipt} = loadTS('src/lib/eval-judge.ts')
  const ok = {reviewStatus:'complete',needsRevision:false,saveReviewReady:true}
  assert.equal(hasSaveReceipt(ok),true)
  for(const fields of [{saveReviewReady:undefined},{errorCode:'REQUIREMENTS_UNVERIFIED'},
    {requirementConflict:{}},{requirementFindings:[{status:'unverified'}]},{needsRevision:true},
    {continuityIssues:[{blocking:true}]},{reviewStatus:'incomplete'}]) assert.equal(hasSaveReceipt({...ok,...fields}),false)
})

test('an explicit literary critique does not create a normal save receipt even when all findings are positive', async () => {
  const fixture = contextualReview({ purpose: 'critique' })
  const report = await fixture.run()
  assert.equal(report.reviewStatus, 'complete')
  assert.equal(report.needsRevision, false)
  assert.equal(report.saveReviewReady, undefined)
  assert.equal(fixture.receipt, null)
})
