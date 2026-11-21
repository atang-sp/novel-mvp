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

test('new report exports the rubric and verified paragraph scores in Japanese', () => {
  const literaryScores = { continuity: 89, plotProgress: 91, prose: 81 }
  const text = reviewReportText({ reviewStatus: 'complete', final_score: 87, evaluations: [], feedback: '評価', rubricVersion: 2, literaryScores,
    paragraphComments: [1, 2].map(paragraph => ({ paragraph, quote: '引用', issue: '指摘', suggestion: '修正案', severity: 'minor' })),
    paragraphScores: [{ paragraph: 1, literaryScores, score: 87 }],
  }, 'ja')
  assert.match(text, /設定と整合性 89\/100/)
  assert.match(text, /P1 \(minor · 87\/100\)/)
  assert.match(text, /P2 \(minor · 未採点\)/)
})
