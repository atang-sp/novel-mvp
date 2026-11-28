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
  assert.match(text, /Review report \(Unscored\)/)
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

test('export explains each cited or capped high score beside its dimension', () => {
  const text = reviewReportText({
    reviewStatus: 'complete', final_score: 88, evaluations: [], feedback: '故事有明确的选择。',
    literaryScores: { continuity: 89, plotProgress: 93, prose: 82 },
    literaryEvidence: { plotProgress: { quote: '她把失物还了回去。', detail: '人物主动承担了责任。' } },
    unverifiedHighScores: ['continuity'],
  })
  assert.match(text, /设定与连续性 89\/100\n\n  高分引文未能在本章核实/)
  assert.match(text, /叙事作用 93\/100\n\n  > 她把失物还了回去。\n\n  人物主动承担了责任。/)
})
