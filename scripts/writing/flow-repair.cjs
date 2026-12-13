// Frozen synthetic provider probes. Never connects to Supabase.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { artifactDir, writeJson } = require('./artifacts.cjs')
const { createHarness } = require('./sandbox.cjs')
const { frozenContext } = require('./calibration-input.cjs')
const { modelResponse } = require('./browser-fixture.cjs')
const cases = require('../../tests/fixtures/writing-cases.cjs')
const arm = process.argv[2]
const live = process.argv.includes('--live')
assert(['baseline','local','state','action','scope'].includes(arm))
const folder = artifactDir(live ? 'flow-repair' : 'flow-repair-fixture')
if (!live) process.env.OPENCODE_GO_API_KEY = 'fixture'

async function runCase(id) {
  const sample = structuredClone(cases.find(item => item.id === id.split('-long')[0]))
  if (id.endsWith('-long')) {
    sample.prefix = Array.from({ length: 470 }, (_, i) =>
      '第' + (i+1) + '条记录写的是往来人员的借阅时间。管理员用铅笔标记了未归还的卷宗，陆遥一页页翻过，核对着扉页上的签名。').join('\n\n') + '\n\n' + sample.prefix
  }
  const original = sample.prefix + sample.bad
  const paragraph = original.split('\n\n').length
  async function invoke(stage, text) {
    if (arm === 'scope' && stage === 'repair') return JSON.parse(fs.readFileSync(path.join(folder,id+'-action-repair.json'))).result
    if (arm === 'scope' && stage !== 'recheck') return
    if (arm === 'state' && stage === 'repair') return JSON.parse(fs.readFileSync(path.join(folder,id+'-local-repair.json'))).result
    if (arm === 'action' && ['initial','control'].includes(stage)) return
    const file = path.join(folder, [id,arm,stage].join('-') + '.json')
    if (live && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file)).result
    const { common, sandbox } = frozenContext(sample, text)
    const captures = []
    const repair = stage === 'repair'
    const feedback = sample.rubric
    const run = createHarness(async (url,init,row) => {
      assert.equal(new URL(url).origin, 'https://opencode.ai')
      assert.equal(row.body.model,'deepseek-v4.1-flash')
      const prompt = row.body.messages.map(x=>x.content).join('\n')
      if (arm === 'scope' && !prompt.includes('[定向范围补证')) {
        const previous = JSON.parse(fs.readFileSync(path.join(folder,id+'-action-recheck.json'))).captures[captures.length-1]
        assert.deepEqual(row.body,previous.body)
        row.replayed = true
        return modelResponse(row.body,previous.output)
      }
      if (row.step === 'extract' && captures.length === 1) assert.ok(prompt.includes(sample.instruction))
      else if (row.step === 'review' || repair) assert.ok(prompt.includes(text.slice(-18)))
      if (repair) assert.ok(prompt.includes(feedback))
      if (live) return fetch(url,init)
      return modelResponse(row.body, repair ? JSON.stringify({old:sample.bad,replacement:sample.good}) : '{}')
    })
    const started = performance.now()
    const input = { ...common, locale:'zh', ...(repair ? {scope:'passage',singleIssue:true,paragraph,originalText:text,feedback,evidence:sample.bad}
      : {purpose:'save',text}) }
    if (arm === 'scope') assert.deepEqual(input,JSON.parse(fs.readFileSync(path.join(folder,id+'-action-recheck.json'))).input)
    if (arm === 'state') assert.deepEqual(input,JSON.parse(fs.readFileSync(path.join(folder,id+'-local-'+stage+'.json'))).input)
    const response = await run(repair ? 'refine' : 'evaluate',sandbox,input,{captures})
    const result = await response.json()
    const call = captures.at(-1)
    const summary = {id,arm,stage,chars:text.length,elapsedMs:Math.round(performance.now()-started),http:response.status,
      calls:captures.length,provider:call?.http,first:call?.firstMs,tokens:captures.map(x=>[x.inputTokens,x.outputTokens]),
      error:result.error || result.errorCode,receipt:result.saveReviewReady === true,needsRevision:result.needsRevision}
    console.log('RESULT',JSON.stringify(summary))
    if (!live) {
      assert.equal(call?.http, 200)
      if (repair) {
        assert.equal(result.old, sample.bad)
        assert.equal(result.replacement, sample.good)
        assert.equal(result.start, sample.prefix.length)
        assert.equal(result.end, original.length)
      } else {
        // An invalid extraction must never be mistaken for a successful check.
        assert.equal(result.errorCode, 'REVIEW_PROVIDER_ERROR')
        assert.equal(summary.receipt, false)
      }
    }
    writeJson(file,{summary,input,captures,result})
    return result
  }
  await invoke('initial',original)
  const patch = await invoke('repair',original)
  if (patch?.old && patch.start >= sample.prefix.length && patch.end <= original.length &&
      original.slice(patch.start,patch.end) === patch.old && patch.replacement) {
    const revised = original.slice(0,patch.start) + patch.replacement + original.slice(patch.end)
    await invoke('recheck',revised)
  }
  await invoke('control',sample.prefix + sample.good)
}
;(async()=>{for(const id of ['recall-1','multi-1','recall-1-long']) await runCase(id)})().catch(error=>{console.error(error.message);process.exitCode=1})
