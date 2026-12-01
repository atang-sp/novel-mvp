const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { parseArgs } = require('node:util')
const { samples, oldMarker, evidenceMarker, savedProse } = require('../../tests/fixtures/serial-context-cases.cjs')
const { applicationCommit, applicationRoot, artifactDir, sourceHash, writeJson } = require('./artifacts.cjs')
const { createHarness, createSandbox, draftId, storyId } = require('./sandbox.cjs')
const { modelResponse } = require('./browser-fixture.cjs')
const { hash } = require('./calibration.cjs')
const load = require(path.join(applicationRoot, 'tests/load-ts.cjs'))
const { chapterContextWindow } = load('src/lib/chapter-handoff.ts')

const fixedPlan = { chapter: 4, objective: '根据作者指令继续当前场景', beats: ['明确眼下的目标', '推进本次具体行动'], requiredPayoffs: [] }
const oldPlan = { ...fixedPlan, objective: '转往西门调查失火', beats: ['从东门动身', '找出西门失火的原因'] }
const targetStep = sample => sample.step ?? 'write'

function makeInput(sample, includeExtraContext = false) {
  const fact = sample.fact || '河边巡查已结束，记录留在原地。'
  const evidence = { chapter: 3, quote: evidenceMarker + fact }
  const snapshots = []
  const ranges = {}
  const throughEnd = []
  for (const entry of sample.history ?? []) {
    const requestId = randomUUID()
    const start = entry.paragraph === 1 ? 0 : sample.prefix.indexOf('\n\n') + 2
    const nextParagraph = sample.prefix.indexOf('\n\n', start)
    ranges[requestId] = { start, end: entry.through || nextParagraph < 0 ? sample.prefix.length : nextParagraph }
    if (entry.through) throughEnd.push(requestId)
    snapshots.push({ request_id: requestId, story_id: storyId, draft_id: draftId, sequence: 4,
      mode: 'continuation', author_instruction: '', chapter_instruction: '', supplemental_instruction: entry.text,
      is_default: false, history_incomplete: false, scope_start: start, scope_end: ranges[requestId].end })
  }
  const sandbox = createSandbox({ premise: sample.premise, previous: savedProse(3, includeExtraContext ? evidence.quote : fact), snapshots,
    facts: [{ key: '最近已确立事实', value: fact, evidence }],
    promises: sample.due ? [{ id: 'due-handoff', dueChapter: 4, description: sample.due, evidence }] : [],
    plan: sample.id === 'plan-reorient' ? oldPlan : fixedPlan,
    loreCards: includeExtraContext && sample.due ? [
      { story_id: storyId, name: '东门', aliases: ['一号关口'], category: 'location', pinned: false, content: '东门交接室只有一张检验台。' },
      { story_id: storyId, name: '陌生巡河人', aliases: [], category: 'character', pinned: false, content: '应被过滤的旧场景设定。' },
    ] : [],
    settings: { creationMode: sample.ordinary ? 'tag' : 'advanced', storyLength: 'short', authorOutline: '以人物现场行动推进交接与调查。' } })
  sandbox.story.long_term_outline = `第2章：河边巡查告一段落。\n第3章：${fact}`
  sandbox.story.last_memory_sequence = 3
  const state = sandbox.story.settings.serialState
  state.lastReviewedChapter = 3
  if (includeExtraContext && sample.due) {
    state.characters = [{ name: '林岚', aliases: ['档案员'], id: 'lin', role: '渡口档案员',
      physicalState: '左腕扭伤，不能负重', evidence }]
    state.timeline = [{ key: '档袋交接', value: '昨夜在东门完成临时移交', evidence }]
  }
  sandbox.segments[0].sequence = 3
  for (const sequence of [1, 2]) sandbox.segments.push({ story_id: storyId, sequence, content: savedProse(sequence) })
  const input = {
    storyId, draftId, sequence: 4, requestId: randomUUID(), previousRequestId: snapshots.at(-1)?.request_id,
    promptRequestIds: snapshots.map(item => item.request_id), instructionState: { ranges, continuationThroughEnd: throughEnd },
    length: 'short', instruction: sample.instruction, continuation: sample.prefix || undefined,
    ...(sample.prefix ? { legacyInstruction: '', supplementalInstruction: sample.instruction } : {}),
    refreshPlan: targetStep(sample) === 'plan',
  }
  return { sandbox, input }
}

function baselineWithoutProse(body, sample, step) {
  const user = body.messages.find(message => message.role === 'user')
  const before = user.content
  if (step === 'plan') {
    for (const sequence of [1, 2, 3]) {
      const ending = savedProse(sequence, sequence === 3 ? sample.fact || '河边巡查已结束，记录留在原地。' : '').slice(-1400)
      const encoded = JSON.stringify(ending)
      assert(user.content.includes(`,"ending":${encoded}`))
      user.content = user.content.replace(`,"ending":${encoded}`, '')
    }
  } else {
    for (const sequence of [1, 2, 3]) {
      const heading = `第 ${sequence} 章\n`
      const ending = sequence < 3 ? `\n\n第 ${sequence + 1} 章\n` : '\n\n[前情衔接提醒]'
      const start = user.content.indexOf(heading) + heading.length
      const end = user.content.indexOf(ending, start)
      assert(start >= heading.length && end > start && user.content.slice(start, end).includes(oldMarker))
      // Leave the headings and handoff instruction in place so only the old prose changes.
      user.content = user.content.slice(0, start) + user.content.slice(end)
    }
  }
  assert(before.includes(oldMarker) && !user.content.includes(oldMarker))
}

function shortenCurrentWindow(body, sample) {
  const user = body.messages.find(message => message.role === 'user')
  const fullWindow = chapterContextWindow(sample.prefix, { locale: 'zh', focusText: sample.instruction })
  const lastThree = sample.prefix.trim().split('\n\n').slice(-3).join('\n\n')
  assert(user.content.includes(fullWindow) && fullWindow.includes(sample.recallFact))
  user.content = user.content.replace(fullWindow, lastThree)
  assert(!user.content.includes(sample.recallFact), 'The short window still contains the clue')
}

async function capture(sample, arm, live, includeExtraContext) {
  const calls = []
  const { sandbox, input } = makeInput(sample, includeExtraContext)
  const step = targetStep(sample)
  const run = createHarness(async (url, init, row) => {
    const body = JSON.parse(init.body)
    if (step === row.step) {
      if (arm === 'prose-removed') baselineWithoutProse(body, sample, step)
      if (arm === 'last-three') shortenCurrentWindow(body, sample)
      row.sentBody = body
      if (live) return fetch(url, { ...init, body: JSON.stringify(body) })
    }
    return modelResponse(body, row.step === 'plan' ? JSON.stringify({ ...fixedPlan, replacedBeats: oldPlan.beats, replacedPayoffs: [] }) : '隔离模型正文。')
  })
  const response = await run('generate', sandbox, input, { captures: calls })
  const output = await response.text()
  const write = calls.find(row => row.step === 'write')
  const snapshot = sandbox.snapshots.find(item => item.request_id === input.requestId)
  if (write) {
    assert.equal(snapshot.system_prompt, write.body.messages.find(message => message.role === 'system').content)
    assert.equal(snapshot.generation_prompt, write.body.messages.find(message => message.role === 'user').content)
  }
  const targets = calls.filter(row => row.step === step)
  if (!live && (arm === 'final' || arm === 'full-window' || arm === 'last-three')) {
    for (const call of calls) {
      const user = call.body.messages.find(message => message.role === 'user')
      assert(!user.content.includes(oldMarker) && !user.content.includes(evidenceMarker), `Saved prose in ${call.step}`)
    }
  }
  const last = targets.at(-1)
  const routeFinished = response.ok && output.includes('"finishReason":"stop"')
  const modelFinished = last?.finishReason === 'stop' && !!last.output?.trim()
  const status = !last ? 'no-model-call' : (last.errorCode || last.http >= 400) ? last.errorCode || `http-${last.http}`
    : !modelFinished ? 'incomplete-output' : !routeFinished ? 'route-incomplete'
    : live && (last.actualModel !== last.body.model || Boolean(last.reasoning) !== (last.body.thinking.type === 'enabled')) ? 'model-or-mode-unconfirmed'
    : 'ok'
  return { sample: sample.id, arm, step, status, http: response.status, calls, snapshot, output: last?.output }
}

function equalPair(pair, sample, window) {
  const target = row => row.calls.find(call => call.step === row.step).sentBody
  const expected = structuredClone(target(pair[window ? 'full-window' : 'baseline']))
  if (window) shortenCurrentWindow(expected, sample)
  else baselineWithoutProse(expected, sample, targetStep(sample))
  assert.deepEqual(target(pair[window ? 'last-three' : 'prose-removed']), expected,
    `Unexpected changes outside the tested context for ${sample.id}`)
}

async function main() {
  const { values } = parseArgs({ options: {
    live: { type: 'boolean' }, final: { type: 'boolean' }, probe: { type: 'boolean' }, window: { type: 'boolean' },
  } })
  if (!values.live) process.env.OPENCODE_GO_API_KEY ||= 'serial-context-fixture'
  assert(!(values.window && (values.final || values.probe)), 'Use --window independently')
  const cohort = values.window ? samples.filter(sample => sample.kind === 'early')
    .map(({ fact, ...sample }) => ({ ...sample, recallFact: fact }))
    : values.probe ? samples.slice(0, 1) : samples
  const arms = values.window ? ['full-window', 'last-three'] : values.final ? ['final'] : ['baseline', 'prose-removed']
  const folder = ['serial-context', values.window ? 'window' : values.final ? 'final' : 'ab',
    values.live ? 'live' : 'fixture', values.probe ? 'probe' : 'full'].join('-')
  const output = artifactDir(folder)
  const pairs = {}
  const experiment = { applicationCommit: applicationCommit(), sourceHash: sourceHash(), casesHash: hash(JSON.stringify(cohort)), live: Boolean(values.live) }
  for (const [index, sample] of cohort.entries()) {
    const pair = pairs[sample.id] = {}
    for (const arm of index % 2 ? [...arms].reverse() : arms) {
      pair[arm] = await capture(sample, arm, values.live)
      writeJson(path.join(output, 'captures.json'), { experiment, pairs })
      const row = pair[arm]
      const call = row.calls.findLast(item => item.step === row.step)
      console.log(sample.id, arm, row.status, call?.inputTokens ?? '-', Math.round(call?.totalMs ?? 0))
      if (call?.http === 401 || call?.http === 403 || call?.http === 402) {
        process.exitCode = 1
        return
      }
    }
    if (!values.final) equalPair(pair, sample, values.window)
    if (Object.values(pair).some(row => row.status !== 'ok')) process.exitCode = 1
  }
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = { capture, main, makeInput }
