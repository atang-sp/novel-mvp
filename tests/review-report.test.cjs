const { test } = require('node:test')
const assert = require('node:assert/strict')
const { reviewReportText } = require('./load-ts.cjs')('src/lib/review-report.ts')

test('an exported review preserves blocking reasons even when no rubric points were deducted', () => {
  const text = reviewReportText({
    reviewStatus: 'complete', final_score: 100, evaluations: [], feedback: '请先完成核验。',
    requestAdherence: { followed: false, detail: '尚未遵循核验指令' },
    continuityIssues: [{ code: 'PLAN_NOT_FULFILLED', detail: '计划要求核验原始记录', blocking: true }],
    planEvidence: { objectiveQuote: '', beats: [{ beat: '核验原始记录', quote: '' }], requiredPayoffs: [] },
  })
  assert.match(text, /尚未遵循核验指令/)
  assert.match(text, /PLAN_NOT_FULFILLED \/ blocking/)
  assert.match(text, /核验原始记录/)
})

test('incomplete reviews export an unavailable score rather than a passing score', () => {
  const text = reviewReportText({ reviewStatus: 'incomplete', final_score: 100, evaluations: [], feedback: 'Evidence unavailable' }, 'en')
  assert.match(text, /—\/100/)
  assert.match(text, /Review status: incomplete/)
})
