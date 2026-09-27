const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const { EDITORIAL_RULES } = loadTS('src/lib/eval-judge.ts')
const chapter = '我核对了原始凭证，确认报表里的金额与银行流水一致。'
const evaluations = () => EDITORIAL_RULES.map(rule => ({ rule, violated: false, detail: '符合要求', deduction: 0 }))

async function evaluate(modelResult) {
  let released = 0
  const route = loadTS('src/app/api/evaluate/route.ts', {
    ai: { generateText: async () => ({ text: JSON.stringify(modelResult) }) },
    '@/utils/supabase/server': { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) } }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => { throw new Error('no receipt without story context') } },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => { released++ } }) },
  })
  const response = await route.POST(new Request('http://localhost/api/evaluate', {
    method: 'POST', body: JSON.stringify({ text: chapter }),
  }))
  assert.equal(released, 1)
  return response.json()
}

test('editorial review uses actual deductions instead of the model total', async () => {
  const rules = evaluations()
  rules[0] = { ...rules[0], violated: true, detail: '缺少必要铺垫', deduction: 20 }
  const result = await evaluate({
    base_score: 100, final_score: 100, evaluations: rules, feedback: '请补足铺垫。',
    literaryScores: { prose: 90, continuity: 90, plotProgress: 90 },
    plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
    paragraphComments: [{ paragraph: 1, quote: '我核对了原始凭证', issue: '缺少必要铺垫', suggestion: '补充核对前的具体原因', severity: 'major' }],
    requestAdherence: { followed: true, detail: '已按设定核对凭证。' },
  })
  assert.equal(result.final_score, 80)
  assert.equal(result.needsRevision, true)
})

test('editorial review rejects a missing or malformed rule instead of reporting a pass', async () => {
  for (const rules of [evaluations().slice(1), [{ ...evaluations()[0], detail: '' }, ...evaluations().slice(1)]]) {
    const result = await evaluate({
      base_score: 100, final_score: 100, evaluations: rules, feedback: '已经通过。',
      literaryScores: { prose: 90, continuity: 90, plotProgress: 90 },
      plotEvidence: { quote: '我核对了原始凭证', resolvedPromises: [] },
      paragraphComments: [],
      requestAdherence: { followed: true, detail: '没有遗漏要求。' },
    })
    assert.equal(result.reviewStatus, 'incomplete')
    assert.equal(result.needsRevision, true)
  }
})
