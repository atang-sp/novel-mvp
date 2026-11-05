const test = require('node:test')
const assert = require('node:assert/strict')
const { checkedEvaluationScore } = require('./load-ts.cjs')('scripts/eval-score.ts')
test('strict evaluation derives negative scores without clamping or trusting model arithmetic', () => {
 const r = checkedEvaluationScore({ base_score: 100, final_score: 100, feedback: 'failed', violations: [
  {rule:'逻辑硬伤',detail:'contradiction',deduction:30}, {rule:'回避光裸',detail:'missing',deduction:30},
  {rule:'脱裤太痛快/缺乏极致羞耻',detail:'missing',deduction:30}, {rule:'心理套路化',detail:'repeated',deduction:25},
 ] }, 'strict')
 assert.equal(r.final_score,-15); assert.equal(r.judgeReportedScore,100)
})
test('missing, duplicate and invented rubric entries cannot pass evaluation', () => {
 assert.throws(() => checkedEvaluationScore({base_score:100,final_score:100,feedback:'ok'},'ordinary'))
 assert.throws(() => checkedEvaluationScore({base_score:100,feedback:'ok',violations:[{rule:'new rule',detail:'bad',deduction:20}]},'strict'))
 assert.throws(() => checkedEvaluationScore({base_score:100,feedback:'ok',violations:[{rule:'逻辑硬伤',detail:'bad',deduction:20},{rule:'逻辑硬伤',detail:'bad',deduction:20}]},'strict'))
})
