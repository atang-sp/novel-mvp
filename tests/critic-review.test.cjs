const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

// Shrink the review clock so the mid-generation abort test finishes quickly.
process.env.REVIEW_BUDGET_MS = '1500'
process.env.MIN_GENERATION_MS = '200'

const { EDITORIAL_RULES } = loadTS('src/lib/eval-judge.ts')
const chapter = '我核对了原始凭证，确认报表里的金额与银行流水一致。'
const evaluations = () => EDITORIAL_RULES.map(rule => ({ rule, violated: false, detail: '符合要求', deduction: 0 }))

async function evaluate(modelResult, content = chapter, locale = 'zh', options = {}) {
  let released = 0
  const plan = { chapter: 1, objective: '核对凭证', beats: ['检查原始凭证'], requiredPayoffs: [] }
  const { initialSerialState } = loadTS('src/lib/serial-continuity.ts')
  const from = name => {
    const result = { data: name === 'stories'
      ? { premise: '', settings: { serialState: initialSerialState('first', '林晚', '完成核对', Array.from({length: 5}, (_, index) => ({...plan, chapter: index + 1, objective: index === 0 ? plan.objective : `核对第${index + 1}份材料`}))) }, last_memory_sequence: 0, review_context_version: 7 }
      : [], error: null }
    const query = { then: resolve => Promise.resolve(result).then(resolve) }
    for (const method of ['select', 'eq', 'lt', 'order', 'limit', 'single', 'maybeSingle']) query[method] = () => query
    return query
  }
  const route = loadTS('src/app/api/evaluate/route.ts', {
    ai: { Output: require('ai').Output, streamText: params => {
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
      return { text: Promise.resolve(options.raw ?? JSON.stringify(modelResult)), usage: Promise.resolve({}), finishReason: Promise.resolve(options.finishReason || 'stop') }
    } },
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) }, from }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({rpc: async (name, args) => {
      assert.equal(name, 'issue_story_review_receipt'); options.receipt?.(args); return {data: true, error: null}
    }}) },
    '@/lib/paragraph-summary': { hasEarlierParagraph: async () => false },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => { released++ } }) },
  })
  const response = await route.POST(new Request('http://localhost/api/evaluate', {
    method: 'POST', body: JSON.stringify({ text: content, locale, ...(options.storyContext ? {storyId: '11111111-1111-4111-8111-111111111111', sequence: 1} : {}) }),
  }))
  assert.equal(released, 1)
  return response.json()
}

test('body wording alone does not cause a fixed deduction', async () => {
  const content = `${chapter}\n\n她把“臀部”写进了报告。`
  const result = await evaluate({ base_score: 100, final_score: 100, evaluations: evaluations(), feedback: '已经通过。',
    literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] }, paragraphComments: [],
    requestAdherence: { followed: true, detail: '没有遗漏要求。' } }, content)
  assert.equal(result.final_score, 100)
  assert.equal(result.requestAdherence.followed, true)
})

test('direct everyday wording does not receive the formal diction deduction', async () => {
  const result = await evaluate({
    base_score: 100, final_score: 100, evaluations: evaluations(), feedback: '已经通过。',
    literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
    paragraphComments: [],
    requestAdherence: { followed: true, detail: '没有遗漏要求。' },
  }, `${chapter}他在对话里说了屁股。`)
  assert.equal(result.final_score, 100)
  assert.equal(result.evaluations.some(item => item.rule === '书面化身体用词'), false)
})

test('editorial review uses actual deductions instead of the model total', async () => {
  const rules = evaluations()
  rules[0] = { ...rules[0], violated: true, detail: '缺少必要铺垫', deduction: 20 }
  const result = await evaluate({
    base_score: 100, final_score: 100, evaluations: rules, feedback: '请补足铺垫。',
    literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
    paragraphComments: [{ paragraph: 1, quote: '我核对了原始凭证', issue: '缺少必要铺垫', suggestion: '补充核对前的具体原因', severity: 'major' }],
    requestAdherence: { followed: true, detail: '已按设定核对凭证。' },
  })
  assert.equal(result.final_score, 80)
  assert.equal(result.needsRevision, true)
})

test('negative model deductions still reduce the score', async () => {
  const rules = evaluations()
  rules[0] = { ...rules[0], violated: true, detail: '缺少必要铺垫', deduction: -20 }
  const result = await evaluate({
    final_score: 100, evaluations: rules, feedback: '请补足铺垫。',
    literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
    paragraphComments: [{ paragraph: 1, quote: '我核对了原始凭证', issue: '缺少铺垫', suggestion: '补充原因', severity: 'major' }],
    requestAdherence: { followed: true, detail: '已核对设定。' },
  })
  assert.equal(result.final_score, 80)
  assert.equal(result.evaluations[0].deduction, 20)
})

test('editorial review rejects a missing or malformed rule instead of reporting a pass', async () => {
  for (const rules of [evaluations().slice(1), [{ ...evaluations()[0], detail: '' }, ...evaluations().slice(1)]]) {
    const result = await evaluate({
      base_score: 100, final_score: 100, evaluations: rules, feedback: '已经通过。',
      literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
      plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
      paragraphComments: [],
      requestAdherence: { followed: true, detail: '没有遗漏要求。' },
    })
    assert.equal(result.reviewStatus, 'incomplete')
    assert.equal(result.needsRevision, true)
  }
})

test('final_score reflects the average of literaryScores when sub-scores are not 100', async () => {
  const result = await evaluate({
    base_score: 100, final_score: 100, evaluations: evaluations(), feedback: '文笔良好。',
    literaryScores: { prose: 88, continuity: 85, plotProgress: 82 },
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
    paragraphComments: [],
    requestAdherence: { followed: true, detail: '符合全部设定。' },
  })
  // (88 + 85 + 82) / 3 = 85, 0 deductions => base_score: 85, final_score: 85
  assert.equal(result.base_score, 85)
  assert.equal(result.final_score, 85)

  const rules = evaluations()
  rules[0] = { ...rules[0], violated: true, detail: '缺少必要铺垫', deduction: 10 }
  const deducted = await evaluate({
    base_score: 100, final_score: 100, evaluations: rules, feedback: '需要修改。',
    literaryScores: { prose: 88, continuity: 85, plotProgress: 82 },
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
    paragraphComments: [{ paragraph: 1, quote: '我核对了原始凭证', issue: '缺少必要铺垫', suggestion: '补充核对前的具体原因', severity: 'minor' }],
    requestAdherence: { followed: true, detail: '符合全部设定。' },
  })
  assert.equal(deducted.base_score, 85)
  assert.equal(deducted.final_score, 75)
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
  assert.equal(result.evaluations.length, EDITORIAL_RULES.length)
  assert.equal(result.plotEvidence.localArcPayoffQuote, undefined)
  assert.equal(result.retryable, false) // Missing story context cannot be fixed by another model call.
})

test('no plot progress is a negative editorial finding, not a failed AI call', async () => {
  const review = validReview()
  review.plotEvidence.quote = ''
  review.literaryScores.plotProgress = 0
  const result = await evaluate(review)
  assert.equal(result.errorCode, undefined)
  assert.equal(result.needsRevision, true)
  assert.ok(result.continuityIssues.some(issue => issue.code === 'NO_PLOT_PROGRESS'))
  assert.equal(result.evaluations.length, EDITORIAL_RULES.length)
})

test('fabricated evidence remains a failed review with a precise reason', async () => {
  const review = validReview()
  review.plotEvidence.quote = '正文未出现的凭证已经送达'
  const result = await evaluate(review)
  assert.equal(result.errorCode, 'REVIEW_INVALID_EVIDENCE')
  assert.equal(result.needsRevision, true)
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

test('complete story review keeps unmet plot findings and never writes a passing receipt', async () => {
  const review = validReview()
  review.plotEvidence = {quote: '', resolvedPromises: [], localArcPayoffQuote: ''}
  review.planEvidence = {objectiveQuote: '', beats: [{beat: '检查原始凭证', quote: ''}], requiredPayoffs: []}
  let receipts = 0
  const result = await evaluate(review, chapter, 'zh', {storyContext: true, receipt: () => { receipts++ }})
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, true)
  assert.equal(result.errorCode, undefined)
  assert.ok(result.continuityIssues.some(issue => issue.code === 'NO_PLOT_PROGRESS'))
  assert.ok(result.continuityIssues.some(issue => issue.code === 'PLAN_NOT_FULFILLED'))
  assert.equal(receipts, 0)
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
  const result = await evaluate({
    final_score: 100, evaluations: evaluations(), feedback: '必须先修复此处。',
    literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
    paragraphComments: [{ paragraph: 1, quote: '我核对了原始凭证', issue: '证据使用前缺少必要核验', suggestion: '补充核验来源', severity: 'blocking' }],
    requestAdherence: { followed: true, detail: '符合设定。' },
  })
  assert.equal(result.needsRevision, true)
  const { checkNeedsRevision } = loadTS('src/lib/eval-judge.ts')
  assert.equal(checkNeedsRevision({ ...result, reviewStatus: 'complete' }), true)
  assert.equal(checkNeedsRevision({ ...result, reviewStatus: 'complete', continuityIssues: [], paragraphComments: [{ ...result.paragraphComments[0], severity: 'minor' }] }), false)
})

function contextualReview({ replacement = false, issueReceipt = true, blocking = false, repeated = false, originalRepeated = false,
  original = chapter, text = chapter, revisionSuggestion, suggestionAssessment, modelReview } = {}) {
  const storyId = '00000000-0000-4000-8000-000000000001'
  const segmentId = '00000000-0000-4000-8000-000000000002'
  const { initialSerialState } = loadTS('src/lib/serial-continuity.ts')
  const state = initialSerialState('first', '林晚', '完成调查', Array.from({ length: 5 }, (_, i) => ({ chapter: i + 1, objective: '核对原始凭证', beats: ['核对原始凭证'], requiredPayoffs: [] })))
  state.facts.push({ key: '凭证', value: '前章保留的封存记录', evidence: { chapter: 1, quote: '封存记录' } })
  let prompt = '', receipt = null
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
    from(table) {
      const data = table === 'stories' ? { premise: '核查数据', settings: { serialState: state }, last_memory_sequence: 0, review_context_version: 7 }
        : table === 'lore_cards' ? [
          { name: '凭证', aliases: [], category: 'rule', content: '未来第五章的结案结论', entity_state: { source: 'memory-worker' }, pinned: true },
          { name: '核对', aliases: [], category: 'rule', content: '用户手写核验要求', entity_state: {}, pinned: true },
        ] : table === 'serial_state_snapshots' ? { state } : { id: segmentId, content: original }
      const q = { select() { return this }, eq() { return this }, lt() { return this }, order() { return this }, limit() { return this },
        single: async () => ({ data, error: null }), maybeSingle: async () => ({ data, error: null }),
        then(resolve, reject) { return Promise.resolve({ data: table === 'story_segments' ? [] : data, error: null }).then(resolve, reject) },
      }
      return q
    },
    rpc: async (name, args) => { assert.equal(name, 'issue_story_review_receipt'); receipt = args; return { data: issueReceipt, error: null } },
  }
  const { POST } = loadTS('src/app/api/evaluate/route.ts', {
    ai: { Output: require('ai').Output, streamText: input => {
      prompt = input.prompt
      return { text: JSON.stringify({
        final_score: 100, evaluations: evaluations(), feedback: '核验完成。',
        literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
        plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
        planEvidence: { objectiveQuote: '我核对了原始凭证', beats: [{ beat: '核对原始凭证', quote: '我核对了原始凭证' }], requiredPayoffs: [] },
        paragraphComments: blocking ? [{ paragraph: 1, quote: '我核对了原始凭证', issue: '尚未核验来源', suggestion: '核验来源', severity: 'blocking' }] : [],
        requestAdherence: { followed: true, detail: '符合设定。' },
        suggestionAssessment,
        ...modelReview,
      }) }
    } },
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/paragraph-summary': { hasEarlierParagraph: async (_admin, _storyId, _sequence, content) =>
      content === text ? repeated : content === original ? originalRepeated : false },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => client },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => {} }) },
  })
  return { run: async () => (await POST(new Request('http://localhost/api/evaluate', { method: 'POST', body: JSON.stringify({ storyId, sequence: 1, text, revisionSuggestion, ...(replacement ? { replacementSegmentId: segmentId } : {}) }) }))).json(),
    get prompt() { return prompt }, get receipt() { return receipt } }
}

test('saved chapter review uses prior snapshot lore and preserves manual cards without future memory', async () => {
  const fixture = contextualReview({ replacement: true })
  const result = await fixture.run()
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, false)
  assert.match(fixture.prompt, /前章保留的封存记录/)
  assert.match(fixture.prompt, /用户手写核验要求/)
  assert.doesNotMatch(fixture.prompt, /未来第五章的结案结论/)
  assert.equal(fixture.receipt.p_context_version, 7)
})

test('a context change during review cannot issue a passing receipt', async () => {
  const fixture = contextualReview({ issueReceipt: false })
  const result = await fixture.run()
  assert.equal(result.reviewStatus, 'incomplete')
  assert.equal(result.needsRevision, true)
})

test('blocking paragraph feedback never receives a save receipt', async () => {
  const fixture = contextualReview({ blocking: true })
  const result = await fixture.run()
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, true)
  assert.equal(fixture.receipt, null)
})

const suggestion = { paragraph: 2, quote: '找到了文件。', issue: '遗漏文件来源', suggestion: '说明在档案室找到文件' }
const original = `${chapter}\n\n找到了文件。`
const revised = `${chapter}\n\n在档案室找到了文件。`
const approved = { applied: true, noNewBlockingIssues: true, detail: '改后交代了文件来源。' }

test('a saved chapter suggestion can receive a receipt with unrelated issues still in the report', async () => {
  const fixture = contextualReview({ replacement: true, blocking: true, original, text: revised,
    revisionSuggestion: suggestion, suggestionAssessment: approved })
  const result = await fixture.run()
  assert.equal(result.reviewStatus, 'complete')
  assert.equal(result.needsRevision, true)
  assert.equal(result.paragraphComments[0].paragraph, 1)
  assert.deepEqual(result.suggestionReview, { canSave: true, detail: approved.detail })
  assert.match(fixture.prompt, /"before":"找到了文件。","after":"在档案室找到了文件。"/)
  assert.equal(fixture.receipt.p_content_hash, require('node:crypto').createHash('sha256').update(revised).digest('hex'))
  assert.equal(fixture.receipt.p_context_version, 7)
})

test('suggestion review withholds receipts if it fails, lacks an assessment, or the patch breaks a chapter gate', async () => {
  for (const overrides of [
    { suggestionAssessment: { ...approved, applied: false } },
    { suggestionAssessment: { ...approved, noNewBlockingIssues: false } },
    { suggestionAssessment: undefined },
    { repeated: true },
  ]) {
    const fixture = contextualReview({ replacement: true, original, text: revised,
      revisionSuggestion: suggestion, suggestionAssessment: approved, ...overrides })
    const result = await fixture.run()
    assert.notEqual(result.suggestionReview?.canSave, true)
    assert.equal(fixture.receipt, null)
  }
})

test('a chapter flaw the original already had does not veto suggestion adoption', async () => {
  // The repeated paragraph exists in the original text too: the annotation is
  // still adoptable even though the whole-chapter report keeps the finding.
  const repeatedParagraph = '走廊尽头传来一阵脚步声，由远及近，又慢慢远了下去。'
  const fixture = contextualReview({ replacement: true, repeated: true, originalRepeated: true,
    original: `${original}\n\n${repeatedParagraph}`, text: `${revised}\n\n${repeatedParagraph}`,
    revisionSuggestion: suggestion, suggestionAssessment: approved })
  const result = await fixture.run()
  assert.deepEqual(result.suggestionReview, { canSave: true, detail: approved.detail })
  assert.equal(fixture.receipt.p_content_hash, require('node:crypto').createHash('sha256').update(`${revised}\n\n${repeatedParagraph}`).digest('hex'))
})

test('an introduced blocking finding vetoes adoption with an actionable reason', async () => {
  const rejected = { applied: true, noNewBlockingIssues: true, detail: '改后段落已落实建议。' }
  const fixture = contextualReview({ replacement: true, repeated: true, original, text: revised,
    revisionSuggestion: suggestion, suggestionAssessment: rejected })
  const result = await fixture.run()
  assert.equal(result.suggestionReview.canSave, false)
  assert.equal(result.suggestionReview.detail, '整段正文与前章重复')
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
      revisionSuggestion: suggestion, suggestionAssessment: approved, ...overrides })
    assert.equal((await fixture.run()).error, code)
    assert.equal(fixture.prompt, '')
    assert.equal(fixture.receipt, null)
  }
})
