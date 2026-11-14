const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { EDITORIAL_RULES } = loadTS('src/lib/eval-judge.ts')
const chapter = '我核对了原始凭证，确认报表里的金额与银行流水一致。'
const evaluations = () => EDITORIAL_RULES.map(rule => ({ rule, violated: false, detail: '符合要求', deduction: 0 }))

async function evaluate(modelResult, content = chapter, locale = 'zh') {
  let released = 0
  const route = loadTS('src/app/api/evaluate/route.ts', {
    ai: { streamText: () => Promise.resolve({ text: Promise.resolve(JSON.stringify(modelResult)), usage: Promise.resolve({}), finishReason: Promise.resolve('stop') }) },
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) } }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => { throw new Error('no receipt without story context') } },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => { released++ } }) },
  })
  const response = await route.POST(new Request('http://localhost/api/evaluate', {
    method: 'POST', body: JSON.stringify({ text: content, locale }),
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

