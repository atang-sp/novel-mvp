const {test} = require('node:test')
const assert = require('node:assert/strict')
const {refineUntilStable} = require('./load-ts.cjs')('src/lib/refine-review.ts')
const review = (score, pass=false) => ({reviewStatus:'complete', needsRevision:!pass, final_score:score, evaluations:[], feedback:'fix'})
const initial = {content:'initial', review:review(4)}
function fixture(scores) {
  let calls=0, best=initial
  return {
    options: {
      checkActive:()=>{},
      revise:async current => { calls++; assert.equal(current,best); return 'revision '+calls },
      evaluate:async()=>review(scores[calls-1],scores[calls-1]===100),
      onBest: current => {best=current},
    },
    calls:()=>calls,
    best:()=>best,
  }
}
test('continues beyond three rounds while improving, until approval', async()=>{
  const f=fixture([50,70,82,88,95,100])
  const result=await refineUntilStable(initial,f.options)
  assert.equal(result.rounds,6)
  assert.equal(result.best.review.needsRevision,false)
})
test('three consecutive failures stop, preserving best content and report together',async()=>{
  const f=fixture([82,60,82,70])
  const result=await refineUntilStable(initial,f.options)
  assert.equal(result.rounds,4)
  assert.equal(result.best.content,'revision 1')
  assert.equal(result.best.review.final_score,82)
})
test('improvement resets stagnation counter',async()=>{
  const f=fixture([82,60,70,90,80,85,88])
  const result=await refineUntilStable(initial,f.options)
  assert.equal(result.rounds,7)
  assert.equal(result.best.review.final_score,90)
})
test('repeated no-op output stops without performing fake reviews',async()=>{
  let calls=0
  const result=await refineUntilStable(initial,{checkActive:()=>{},revise:async()=>{calls++;throw new Error('NO_CHANGE')},evaluate:async()=>assert.fail(),onBest:()=>assert.fail()})
  assert.equal(calls,3)
  assert.equal(result.best,initial)
})
test('incomplete review and cancellation cannot replace the best draft',async()=>{
  const f=fixture([82,90]);f.options.evaluate=async()=>null
  await assert.rejects(refineUntilStable(initial,f.options),/REVIEW_INCOMPLETE/)
  assert.equal(f.best(),initial)
  f.options.checkActive=()=>{throw new Error('cancelled')}
  await assert.rejects(refineUntilStable(initial,f.options),/cancelled/)
  assert.equal(f.calls(),1)
})
