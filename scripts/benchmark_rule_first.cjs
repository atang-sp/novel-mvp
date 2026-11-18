const path = require('node:path')
const { performance } = require('node:perf_hooks')
const { cases, createReviewFixture, normalChapter, styleChapter } = require('../tests/rule-first-fixture.cjs')
const loadCurrent = require('../tests/load-ts.cjs')

const fixedModelDelayMs = 25
const repetitions = 7

function median(values) {
  return Number(values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)].toFixed(2))
}

function canSave(review) {
  return review.reviewStatus === 'complete' && review.needsRevision === false
}

async function measureSave(sample, baseline) {
  const before = createReviewFixture({ ...sample, modelDelayMs: fixedModelDelayMs }, baseline)
  const after = createReviewFixture({ ...sample, modelDelayMs: fixedModelDelayMs })
  const timings = { before: [], after: [] }
  let beforeResult, afterResult
  for (let repetition = 0; repetition < repetitions + 1; repetition++) {
    let start = performance.now()
    beforeResult = await before.evaluate()
    if (repetition) timings.before.push(performance.now() - start)
    start = performance.now()
    afterResult = await after.evaluate('save')
    if (repetition) timings.after.push(performance.now() - start)
  }
  const expected = sample.name === 'normal' || sample.name === 'style-markdown'
  return {
    operation: sample.name,
    before: { modelCalls: before.stats.modelCalls / (repetitions + 1), reviewMs: median(timings.before),
      receipts: before.stats.receipts.length / (repetitions + 1), missedBlock: !expected && canSave(beforeResult),
      erroneousBlock: expected && !canSave(beforeResult) },
    after: { modelCalls: after.stats.modelCalls / (repetitions + 1), reviewMs: median(timings.after),
      receipts: after.stats.receipts.length / (repetitions + 1), missedBlock: !expected && canSave(afterResult),
      erroneousBlock: expected && !canSave(afterResult), resultCode: afterResult.errorCode || 'COMPLETE' },
  }
}

async function measureReplacement(baseline, oldProse, applyDraftPatches) {
  const expected = '她取出了旧凭证。'
  const replacement = '她复查了旧凭证。'
  const content = `${normalChapter}\n\n${expected}`
  const source = { id: 'draft', version: 1, content }
  const start = content.indexOf(expected)
  const desired = content.slice(0, start) + replacement
  const review = createReviewFixture({ text: desired, modelDelayMs: fixedModelDelayMs }, baseline)
  const patch = { ruleId: 'author-comment-replacement', start, end: content.length, expected, replacement }
  const { applyRefinePatch } = baseline('src/lib/refine-patch.ts')
  let refineCalls = 0
  const { POST } = baseline('src/app/api/refine/route.ts', {
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) } }) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => {} }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/ai-throttle': { AiThrottleTimeoutError: class extends Error {}, throttledGenerateText: async () => {
      refineCalls++
      await new Promise(resolve => setTimeout(resolve, fixedModelDelayMs))
      return { finishReason: 'stop', text: JSON.stringify({ old: expected, replacement }) }
    } },
  })
  const timings = { before: [], review: [], after: [] }
  let beforeContent, afterContent
  for (let repetition = 0; repetition < repetitions + 1; repetition++) {
    const beforeStart = performance.now()
    const result = await POST(new Request('http://localhost/api/refine', {
      method: 'POST', body: JSON.stringify({ originalText: content, paragraph: 2, feedback: '采用明确的替换文本。' }),
    }))
    beforeContent = oldProse.filterProse(applyRefinePatch(content, await result.json())).filtered
    const reviewStart = performance.now()
    await review.evaluate(undefined, beforeContent)
    if (repetition) {
      timings.review.push(performance.now() - reviewStart)
      timings.before.push(performance.now() - beforeStart)
    }
    const afterStart = performance.now()
    afterContent = applyDraftPatches(source, source, [patch])
    if (repetition) timings.after.push(performance.now() - afterStart)
  }
  return {
    operation: 'confirmed-draft-replacement',
    before: { modelCalls: (refineCalls + review.stats.modelCalls) / (repetitions + 1), operationMs: median(timings.before),
      reviewMs: median(timings.review), altered: beforeContent !== desired },
    after: { modelCalls: 0, operationMs: median(timings.after), reviewMs: 0, altered: afterContent !== desired },
  }
}

async function main() {
  const baselineRoot = process.argv[2]
  if (!baselineRoot) throw new Error('Supply a baseline checkout containing src, tests/load-ts.cjs, and node_modules')
  const baseline = require(path.resolve(baselineRoot, 'tests/load-ts.cjs'))
  const oldProse = baseline('src/lib/prose-filter.ts')
  const { continuationEchoPatch, filterProse } = loadCurrent('src/lib/prose-filter.ts')
  const { applyDraftPatches } = loadCurrent('src/lib/refine-patch.ts')
  const saveReview = []
  let localReplacement
  const logs = { info: console.info, warn: console.warn, error: console.error }
  try {
    Object.assign(console, { info() {}, warn() {}, error() {} })
    for (const sample of cases) saveReview.push(await measureSave(sample, baseline))
    localReplacement = await measureReplacement(baseline, oldProse, applyDraftPatches)
  } finally {
    Object.assign(console, logs)
  }
  const repairs = [
    { operation: 'style-markdown', source: styleChapter, intended: styleChapter },
    { operation: 'style-regression', source: '雪松的冷香中，空气仿佛凝固。', intended: '雪松的冷香中，空气仿佛凝固。' },
  ].map(({ operation, source, intended }) => {
    const before = oldProse.filterProse(source)
    const after = filterProse(source)
    return { operation, before: { altered: before.filtered !== intended, autoFixes: before.stats.autoFixed },
      after: { altered: after.filtered !== intended, autoFixes: after.stats.autoFixed, suggestions: after.matches.length } }
  })
  const previous = normalChapter.repeat(9)
  const generated = previous + '\n\n' + styleChapter
  const raw = { id: 'draft', version: 1, content: previous + generated }
  const echo = continuationEchoPatch(raw.content, previous.length, previous)
  const intended = previous + '\n\n' + styleChapter
  repairs.push({ operation: 'exact-continuation-echo',
    before: { altered: oldProse.filterProse(previous + oldProse.deduplicateContinuation(previous, generated)).filtered !== intended },
    after: { altered: applyDraftPatches(raw, raw, [echo]) !== intended, autoFixes: 1 } })
  console.log(JSON.stringify({ fixedModelDelayMs, repetitions, saveReview, localReplacement, repairs }, null, 2))
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
