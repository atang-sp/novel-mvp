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
test('isolated review failures retry the existing candidate before generating another',async()=>{
  let calls=0,best=initial
  const results=[null,review(82),review(90),review(100,true)]
  const reviewed=[]
  const result=await refineUntilStable(initial,{checkActive:()=>{},
    revise:async current=>{calls++;assert.equal(current,best);return 'revision '+calls},
    evaluate:async content=>{reviewed.push(content);return results[reviewed.length-1]},
    onBest:current=>{best=current}})
  assert.equal(result.rounds,3)
  assert.equal(calls,3)
  assert.deepEqual(reviewed,['revision 1','revision 1','revision 2','revision 3'])
  assert.equal(best.content,'revision 3')
  assert.equal(best.review.needsRevision,false)
})
test('transient errors thrown by evaluate are tolerated',async()=>{
  let calls=0, evaluations=0, best=initial
  const result=await refineUntilStable(initial,{checkActive:()=>{},
    revise:async()=>{calls++;return 'revision '+calls},
    evaluate:async content=>{assert.equal(content,'revision 1');if(++evaluations===1)throw new Error('REVIEW_INCOMPLETE');return review(100,true)},
    onBest:current=>{best=current}})
  assert.equal(calls,1)
  assert.equal(result.transientFailures,1)
  assert.equal(best.review.needsRevision,false)
})
test('revise transient failures keep the loop alive until improvement',async()=>{
  let calls=0,best=initial
  const result=await refineUntilStable(initial,{checkActive:()=>{},
    revise:async()=>{calls++;if(calls===2)throw new Error('REFINE_TIMEOUT');if(calls===3)throw new Error('SERVER_BUSY');return 'revision '+calls},
    evaluate:async()=>calls===1?review(70):review(100,true),
    onBest:current=>{best=current}})
  assert.equal(calls,4)
  assert.equal(best.review.needsRevision,false)
})
test('exhausting the transient budget aborts with the precise error',async()=>{
  let calls=0,evalCalls=0,best=initial
  const scores=[50,60,70,80,90]
  await assert.rejects(refineUntilStable(initial,{checkActive:()=>{},
    revise:async current=>{calls++;assert.equal(current,best);if(calls%2===0)throw new Error('SERVER_BUSY');return 'revision '+calls},
    evaluate:async()=>review(scores[evalCalls++]),
    onBest:current=>{best=current}}),/SERVER_BUSY/)
  assert.equal(calls,10)
})
test('temporary judge failures do not count as rejected prose',async()=>{
  let edits=0, evaluations=0
  const results=[review(2),review(2),null,review(100,true)]
  const result=await refineUntilStable(initial,{checkActive:()=>{},
    revise:async()=> 'revision '+ ++edits,
    evaluate:async()=>results[evaluations++],
    onBest:()=>{}})
  assert.equal(result.best.content,'revision 3')
  assert.equal(result.best.review.needsRevision,false)
  assert.equal(edits,3)
  assert.equal(evaluations,4)
})
