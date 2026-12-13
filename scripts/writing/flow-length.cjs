// Use WRITING_APPLICATION_DIR for the two baseline arms. No production DB.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { artifactDir, writeJson } = require('./artifacts.cjs')
const { createHarness } = require('./sandbox.cjs')
const { frozenContext, ids } = require('./calibration-input.cjs')
const { modelResponse } = require('./browser-fixture.cjs')
const samples = require('../../tests/fixtures/writing-cases.cjs')
const arm = process.argv[2]
const live = process.argv.includes('--live')
assert(['standard','length','progression','paced','allocation'].includes(arm))
const folder = artifactDir(live ? 'flow-length' : 'flow-length-fixture')
if (!live) process.env.OPENCODE_GO_API_KEY = 'fixture'

async function runCase(id) {
  const file = path.join(folder, id + '-' + arm + '.json')
  if (live && fs.existsSync(file)) return
  const priorBody = name => {
    const prior = JSON.parse(fs.readFileSync(path.join(folder, id + '-' + name + '.json')))
    assert.ok(prior.summary.finished)
    return prior.captures.at(-1).body
  }
  const sample = samples.find(item => item.id === id)
  const { common, sandbox } = frozenContext(sample)
  const captures = []
  const run = createHarness(async (url, init, row) => {
    assert.equal(row.step, 'write')
    assert.equal(new URL(url).origin, 'https://opencode.ai')
    assert.equal(row.body.model, 'deepseek-v4.1-flash')
    assert.equal(row.body.reasoning_effort,'low')
    const prompt = row.body.messages.find(x => x.role === 'user').content
    assert.ok(prompt.includes(sample.instruction) && prompt.includes(sample.prefix.trim()))
    assert.ok(prompt.includes(arm === 'standard' ? '600–1000' : '4000–5000'))
    assert.equal(row.body.max_tokens, (arm === 'standard' ? 2560 : 12288) + 4096)
    if (arm !== 'standard') {
      const previous = priorBody('standard')
      const expected = JSON.parse(JSON.stringify(previous).replace('600–1000','4000–5000 字'))
      expected.max_tokens = 16384
      if (arm === 'progression' || arm === 'paced' || arm === 'allocation') {
        const message = row.body.messages.find(x => x.role === 'system')
        // Reproduce a rejected experimental sentence without shipping it to authors.
        const trial = '可按约四个各1100字的连续叙事单元估量总量，不要输出分段标记或套用固定结构。每一部分都要有具体的新内容，接近目标时在自然停顿处收住。'
        if (arm === 'allocation') {
          message.content = message.content.replace('直接写正文。', '直接写正文。' + trial)
          init = { ...init, body: JSON.stringify(row.body) }
          const { thinking, reasoning_effort, ...input } = row.body
          row.inputHash = require('./calibration.cjs').hash(JSON.stringify(input))
        }
        const system = message.content
        assert.match(system,/行动与后果/)
        const reference = arm === 'progression' ? expected : priorBody(arm === 'allocation' ? 'paced' : 'progression')
        const added = { progression: '篇幅只计新增正文', paced: '作者未指定时，按新增约4500字', allocation: trial }[arm]
        assert.ok(system.includes(added))
        const original = arm === 'allocation' ? system.replace(trial, '')
          : system.split('\n').filter(line => !line.startsWith(added)).join('\n')
        assert.equal(original, reference.messages.find(x => x.role === 'system').content)
        expected.messages.find(x=>x.role==='system').content = system
      }
      assert.deepEqual(row.body, expected)
    }
    return live ? fetch(url, init) : modelResponse(row.body, sample.good)
  })
  const started = performance.now()
  const response = await run('generate',sandbox,{...common,requestId:ids[4],previousRequestId:common.promptRequestIds.at(-1),
    legacyInstruction:'', instruction:sample.instruction,supplementalInstruction:sample.instruction,continuation:sample.prefix,
    isDefaultInstruction:false,length:'initial',refreshPlan:false,...(arm==='standard' && {continuationLength:'standard'})},{ captures })
  const body = await response.text()
  const call = captures.at(-1)
  const finished = body.split('\n').some(line=>line.includes('"type":"finish"') && line.includes('"finishReason":"stop"'))
  const summary = {id,arm,finished,elapsedMs:performance.now()-started,http:response.status,provider:call?.http,
    firstMs:call?.firstMs,chars:call?.output?.trim().length,tokens:[call?.inputTokens,call?.outputTokens],error:call?.errorCode}
  console.log('RESULT',JSON.stringify(summary))
  if (live || finished) writeJson(file,{summary,captures,body})
  assert.ok(finished && call?.http === 200)
}
;(async()=>{ for(const id of ['recall-1','multi-1']) await runCase(id) })().catch(error=>{console.error(error.message);process.exitCode=1})
