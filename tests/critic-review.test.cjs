const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { EDITORIAL_RULES } = loadTS('src/lib/eval-judge.ts')
const chapter = '我核对了原始凭证，确认报表里的金额与银行流水一致。'
const evaluations = () => EDITORIAL_RULES.map(rule => ({ rule, violated: false, detail: '符合要求', deduction: 0 }))

async function evaluate(modelResult, content = chapter, locale = 'zh', options = {}) {
  let released = 0
  const plan = { chapter: 1, objective: '核对凭证', beats: ['检查原始凭证'], requiredPayoffs: [] }
  const { initialSerialState } = loadTS('src/lib/serial-continuity.ts')
  const from = name => {
    const result = { data: name === 'stories'
      ? { premise: '', settings: { serialState: initialSerialState('first', '林晚', '完成核对', Array.from({length: 5}, (_, index) => ({...plan, chapter: index + 1, objective: index === 0 ? plan.objective : `核对第${index + 1}份材料`}))) }, last_memory_sequence: 0 }
      : [], error: null }
    const query = { then: resolve => Promise.resolve(result).then(resolve) }
    for (const method of ['select', 'eq', 'lt', 'order', 'limit', 'single']) query[method] = () => query
    return query
  }
  const route = loadTS('src/app/api/evaluate/route.ts', {
    ai: { Output: require('ai').Output, streamText: params => {
      options.capture?.(params)
      if (options.error) throw options.error
      return { text: Promise.resolve(options.raw ?? JSON.stringify(modelResult)), usage: Promise.resolve({}), finishReason: Promise.resolve(options.finishReason || 'stop') }
    } },
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) }, from }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({from: name => {
      assert.equal(name, 'story_review_receipts')
      return {upsert: async receipt => { options.receipt?.(receipt); return {error: null} }}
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

test('formal body diction incurs one deterministic 50 point deduction and blocks approval', async () => {
  const content = `${chapter}\n\n她把“臀部”写进了报告，正文又用了臀这个字。`
  const result = await evaluate({
    base_score: 100, final_score: 100, evaluations: evaluations(), feedback: '已经通过。',
    literaryScores: { prose: 100, continuity: 100, plotProgress: 100 },
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
    paragraphComments: [],
    requestAdherence: { followed: true, detail: '没有遗漏要求。' },
  }, content)
  assert.equal(result.final_score, 50)
  assert.equal(result.needsRevision, true)
  assert.equal(result.requestAdherence.followed, false)
  const rule = result.evaluations.find(item => item.rule === '书面化身体用词')
  assert.equal(rule.deduction, 50)
  assert.equal(result.paragraphComments.at(-1).paragraph, 2)
  assert.equal(result.paragraphComments.at(-1).quote, '臀部')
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

test('review failures distinguish timeout, truncation, JSON, and empty output', async () => {
  for (const [options, expected] of [
    [{ error: new DOMException('deadline exceeded', 'TimeoutError') }, 'REVIEW_TIMEOUT'],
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
  assert.equal(receipt.content_hash, require('node:crypto').createHash('sha256').update(chapter).digest('hex'))
})
