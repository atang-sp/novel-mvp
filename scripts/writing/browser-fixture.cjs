const assert = require('node:assert/strict')
const esbuild = require('esbuild')
const { chromium } = require('playwright')
const { createServer } = require('node:http')
const { Readable } = require('node:stream')
const path = require('node:path')
const { hash } = require('./calibration.cjs')
const { applicationCommit, applicationRoot, artifactDir, baseline, revision: gitRevision, sourceHash, writeJson } = require('./artifacts.cjs')
const { asChapter, createHarness, createSandbox, storyId } = require('./sandbox.cjs')
const { end, fact, fixture, instrument, local, near, oldTerm, opening, premise, revision, runScenario, through } = require('./scenario.cjs')

const browserIntl = require(path.join(applicationRoot, 'tests/browser-intl-fixture.cjs'))
const load = require(path.join(applicationRoot, 'tests/load-ts.cjs'))
const due = { id: 'handoff', description: '本章须把潮汐表交到顾岚手中。', dueChapter: 1, evidence: { chapter: 1, quote: '潮汐表' } }
const planned = { objective: '查实登记内容并完成交接', beats: ['核对潮汐表', '交付潮汐表'], requiredPayoffs: [] }
const { proseParagraphSpans } = load('src/lib/prose-paragraphs.ts')
const { sameInstructionState } = load('src/lib/chapter-instructions.ts')
const quoteList = source => source.match(/不要写“[^”]+”。|最后一句必须用“[^”]+”。|必须保留钥匙[^。]*。|除末句外[^。]*。|本段转向[^。]*。/g) ?? []

function fixtureReview(prompt) {
  const section = (start, end) => prompt.split(start)[1]?.split(end)[0].trim()
  const requirements = JSON.parse(section('[逐条核查清单]\n', '\n'))
  const chapter = section('[本章正文（段落编号仅供定位，不属于正文）]\n', '\n\nrequestAdherence')
    ?.split('\n[本次修订的要求与需保留的内容]')[0].trim().replace(/^\[P\d+\] /gm, '')
  const scopes = JSON.parse(section('[适用范围对应的逐字正文]\n', '\n'))
  const handoff = fixture.stageThree
  const proof = chapter?.includes(handoff) ? handoff : fixture.start
  return JSON.stringify({
    literaryScores: { prose: 87, continuity: 88, plotProgress: 86 },
    feedback: '已经核对正文、登记和交接。', paragraphComments: [], paragraphScores: [],
    requestAdherence: { followed: true, detail: '修改已应用。' },
    plotEvidence: { quote: proof, resolvedPromises: chapter?.includes(handoff) ? [{ id: due.id, quote: handoff }] : [] },
    planEvidence: { objectiveQuote: proof, beats: planned.beats.map(beat => ({ beat, quote: proof })), requiredPayoffs: [] },
    unlistedRequirements: [],
    requirementFindings: requirements.map(({ id, scope }) => {
      const scoped = typeof scope === 'object' && scope ? scopes[`${scope.start}:${scope.end}`] || '' : chapter
      const evidence = scoped?.trim().split(/(?<=。)/u).find(part => part && !part.startsWith('\n'))?.trim() || proof
      return { id, status: 'met', evidence, detail: '已对照适用正文。' }
    }),
  })
}

function modelResponse(body, content, pause, signal) {
  const model = body.model
  if (!body.stream) return Response.json({ id: 'writing-fixture', model,
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] })
  const encoder = new TextEncoder()
  let timer
  let onAbort
  const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort) }
  const readable = new ReadableStream({
    start(stream) {
      const send = choice => stream.enqueue(encoder.encode(`data: ${JSON.stringify({ model, choices: [{ index: 0, ...choice }] })}\n\n`))
      send({ delta: { content }, finish_reason: null })
      const finish = () => { cleanup(); send({ delta: {}, finish_reason: 'stop' }); stream.enqueue(encoder.encode('data: [DONE]\n\n')); stream.close() }
      if (pause) {
        onAbort = () => { cleanup(); stream.error(signal.reason) }
        signal?.addEventListener('abort', onAbort, { once: true })
        timer = setTimeout(finish, 12000)
      } else finish()
    },
    cancel() { cleanup() },
  })
  return new Response(readable, { headers: { 'Content-Type': 'text/event-stream' } })
}

async function bundleReader() {
  const names = ['resolveDraftConflict', 'listDraftConflicts', 'readDraftConflict', 'retryMemoryUpdate', 'wakeStuckMemoryJob', 'forceSkipMemory', 'tryReplaceSavedSegment',
    'submitFeedback', 'toggleStoryPublic', 'getChapterVersions', 'getStoryShareStatus']
  const result = await esbuild.build({ stdin: { contents: `
    import { createRoot } from 'react-dom/client'
    import Reader from './src/app/[locale]/stories/[id]/ReaderClient'
    const state = JSON.parse(document.getElementById('reader-state').textContent)
    createRoot(document.getElementById('root')).render(<Reader {...state} />)
  `, loader: 'tsx', resolveDir: applicationRoot }, bundle: true, write: false, format: 'iife', jsx: 'automatic',
  alias: { '@': applicationRoot + '/src' },
  define: { 'process.env.NEXT_PUBLIC_SUPABASE_URL': '"http://127.0.0.1:54321"', 'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': '"fixture"' },
  plugins: [browserIntl(), { name: 'server-actions', setup(build) {
    build.onResolve({ filter: /actions$/ }, args => /(?:ReaderClient|DraftConflictHistory|StoryShareModal|StoryRevisionPanel|FeedbackDialog)\.tsx$|\/restore-reader-draft\.ts$/.test(args.importer)
      ? { path: 'actions', namespace: 'writing' } : undefined)
    build.onLoad({ filter: /.*/, namespace: 'writing' }, () => ({ loader: 'js', contents: `
      const call = async (name, args) => (await fetch('/writing-action/' + name, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args)
      })).json()
      ${['trySaveSegment', 'saveDraftToCloud', 'getCloudDraft', 'deleteCloudDraft', 'getCommittedChapter', ...names]
        .map(name => `export const ${name} = (...args) => call('${name}', args)`).join('\n')}
    ` }))
  } }],
  })
  return result.outputFiles[0].text
}

async function main() {
  const appCommit = applicationCommit()
  const output = artifactDir(appCommit === baseline ? 'fixture' : `fixture-${appCommit.slice(0, 7)}`)
  const captures = []
  const trace = []
  const evidence = { baseline, toolCommit: gitRevision('HEAD'), applicationCommit: appCommit, sourceHash: sourceHash(true), trace, sdkRequests: captures }
  const sandbox = createSandbox({ premise, promises: [due], facts: [{ key: 'key-owner', value: fact,
    evidence: { chapter: 1, quote: fact } }] })
  let stageOne = 0
  let continuation = 0
  // A dummy key reaches the real provider adapter. The adapter has no network transport in this fixture.
  process.env.OPENCODE_GO_API_KEY = 'writing-fixture'
  const run = createHarness(async (_url, init, { body, step }) => {
    const prompt = body.messages.find(item => item.role === 'user')?.content
    let content
    let pause = false
    if (step === 'plan') content = JSON.stringify({ ...planned, replacedBeats: [], replacedPayoffs: [] })
    else if (step === 'stage') {
      const stage = /^\s*\[阶段 (\d)/m.exec(prompt)
      if (prompt.includes(fixture.localEnd) || prompt.includes(fixture.stageTwo)) {
        content = prompt.includes(fixture.stageTwo) ? fixture.stageThree : fixture.stageTwo
      } else {
        content = [fixture.start, fixture.localStart, fixture.localEnd][stageOne++]
        pause = stageOne <= 2
        assert(content, `Unexpected stage: ${stage?.[1] ?? 'unknown'}`)
      }
    } else if (step === 'write') content = continuation++ === 0 ? fixture.through : fixture.close
    else if (step === 'extract') content = JSON.stringify({ sources: JSON.parse(prompt).map(source => ({
      version: source.version, requirements: quoteList(source.text).map(quote => ({ quote })),
    })) })
    else if (step === 'review') content = fixtureReview(prompt)
    else if (step === 'refine') {
      const numbered = prompt.split('[本章原文]\n')[1].split('\n\n====================')[0]
      content = numbered.replace(/^\[P\d+\] /gm, '')
      assert(content.endsWith(near))
      content = content.slice(0, -near.length) + end
    } else throw new Error(`Unexpected SDK step: ${step}`)
    return modelResponse(body, content, pause, init.signal)
  })
  const bundle = await bundleReader()
  let draft = null
  const actions = {
    saveDraftToCloud: (_story, value) => {
      if (value.cloudRevision !== (draft?.revision || 0) || draft && value.id !== draft.id) {
        return { success: false, conflict: true, serverDraft: draft }
      }
      const { id, content, prompt, sequence, prompt_request_ids, instruction_state, deviceId } = value
      draft = { id, content, prompt, sequence, prompt_request_ids, instruction_state,
        revision: value.cloudRevision + 1, device_id: deviceId }
      return { success: true, revision: draft.revision }
    },
    getCloudDraft: () => draft,
    trySaveSegment: (_story, content, prompt, sequence, id, _refresh, bypass, prompt_request_ids, instruction_state, revision) => {
      assert.equal(bypass, null)
      assert.equal(revision, draft.revision)
      const candidate = { id, content: content.trim(), sequence, story_id: storyId, prompt_used: prompt,
        prompt_request_ids, instruction_state, review_status: 'passed' }
      const receipt = sandbox.receipts.find(item => asChapter(item, candidate) &&
        item.p_instruction_input.prompt === prompt && sameInstructionState(item.p_instruction_input.state, instruction_state) &&
        JSON.stringify(item.p_instruction_input.requestIds) === JSON.stringify(prompt_request_ids))
      if (!receipt) return { ok: false, error: 'REVIEW_REQUIRED' }
      sandbox.segments.push(candidate)
      return { ok: true, chapter: candidate }
    },
    deleteCloudDraft: (_story, id, revision) => {
      if (draft?.id !== id || draft.revision !== revision) return false
      draft = null
      return true
    },
    getCommittedChapter: () => sandbox.segments.at(-1) ?? null,
    getStoryShareStatus: () => ({ isPublic: false }),
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const { pathname } = url
    const json = (data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)) }
    try {
      if (pathname === '/bundle.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(bundle); return
      }
      let raw = ''
      for await (const chunk of req) raw += chunk
      const input = raw ? JSON.parse(raw) : null
      // Simulate an open tab whose old Server Action no longer exists after deployment.
      if (pathname === '/writing-action/saveDraftToCloud') return json({ error: 'Failed to find Server Action' }, 404)
      if (pathname === `/api/stories/${storyId}/draft` && req.method === 'PUT') {
        const result = actions.saveDraftToCloud(storyId, input)
        return json(result, result.conflict ? 409 : 200)
      }
      if (pathname.startsWith('/writing-action/')) return json(actions[pathname.split('/').at(-1)]?.(...input) ?? null)
      if (pathname.endsWith('/generation-status')) {
        const id = url.searchParams.get('requestId')
        const settled = sandbox.cancelledSettlements.has(id)
        return json({
          active: !settled && sandbox.cancellations.has(id) ? { id, kind: 'chapter', status: 'running', canCancel: true, cancelRequested: true } : null,
          attempt: settled ? { id, status: 'succeeded', cancellation: 'cancelled' } : null,
        })
      }
      const cancelledRequest = pathname.match(/generation-requests\/([^/]+)\/cancel$/)?.[1]
      if (cancelledRequest) {
        const { data } = await sandbox.client.rpc('request_generation_cancellation', { p_request_id: cancelledRequest })
        return json({ requestId: cancelledRequest, ...data }, 202)
      }
      if (pathname.endsWith('/generation-events')) { res.writeHead(204); res.end(); return }
      if (pathname.endsWith('/draft')) return json({ draft })
      if (pathname.endsWith('/commit')) {
        const result = actions.trySaveSegment(storyId, input.content, input.prompt, input.sequence, input.segmentId, null, null,
          input.prompt_request_ids, input.instruction_state, input.cloudRevision)
        return json(result.ok ? { chapter: result.chapter } : { error: result.error }, result.ok ? 200 : 409)
      }
      if (pathname.endsWith('/chapters')) return json({ chapters: sandbox.segments })
      if (pathname.endsWith('/chapter-plan')) return json({ plan: sandbox.story.settings.serialState.chapterPlans[0] })
      if (pathname === '/api/memory') return json({ status: 'complete' })
      const route = { '/api/generate': 'generate', '/api/generate/stage': 'stage', '/api/refine': 'refine', '/api/evaluate': 'evaluate' }[pathname]
        ?? (pathname.endsWith('/draft/prompts') ? 'draftPrompts' : pathname.endsWith('/prompts') ? 'chapterPrompts' : null)
      if (route) {
        const controller = new AbortController()
        res.on('close', () => controller.abort())
        const response = await run(route, sandbox, input, { url: url.href, captures, signal: controller.signal })
        if (res.destroyed) {
          await response.body?.cancel()
          return
        }
        res.writeHead(response.status, Object.fromEntries(response.headers))
        if (response.body) {
          const stream = Readable.fromWeb(response.body)
          res.on('close', () => stream.destroy())
          stream.on('error', () => res.destroy())
          stream.pipe(res)
        } else res.end()
        return
      }
      if (pathname !== `/zh/stories/${storyId}`) return json({}, 404)
      const state = JSON.stringify({ storyId, title: '渡口交接', premise, initialSegments: sandbox.segments,
        initialCloudDraft: draft }).replace(/</g, '\\u003c')
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<html lang="zh"><meta charset="utf-8"><style>[data-slot="dialog-content"],[data-slot="alert-dialog-content"]{position:fixed;top:8%;left:10%;width:80%;background:white;z-index:10}</style><div id="root"></div><script id="reader-state" type="application/json">${state}</script><script src="/bundle.js"></script></html>`)
    } catch (error) {
      console.error('Writing fixture request failed', pathname, error)
      if (!res.headersSent) json({ error: 'FIXTURE_FAILURE' }, 500)
      else res.destroy()
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  let page
  try {
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
    const tab = await browser.newPage()
    const key = 'novel-draft:' + storyId
    const pending = { id: crypto.randomUUID(), sequence: 1, prompt: '', content: '首段。续写。', deviceId: 'old-tab',
      cloudRevision: 17, localDirty: true, prompt_request_ids: [crypto.randomUUID(), crypto.randomUUID()] }
    draft = { id: pending.id, sequence: 1, prompt: '', content: '首段。', device_id: pending.deviceId,
      revision: 17, prompt_request_ids: pending.prompt_request_ids.slice(0, 1) }
    await tab.addInitScript(({ key, pending }) => {
      localStorage.setItem('novel_reader_mode', 'professional')
      localStorage.setItem(key, JSON.stringify(pending))
    }, { key, pending })
    const upload = tab.waitForResponse(response => response.url().endsWith('/saveDraftToCloud') ||
      (response.url().endsWith('/draft') && response.request().method() === 'PUT'), { timeout: 10000 })
    await tab.goto(`http://127.0.0.1:${server.address().port}/zh/stories/${storyId}?init=quick`)
    const response = await upload
    const status = tab.locator('[data-draft-checkpoint]')
    await status.filter({ hasText: /云端已同步|云端同步失败/ }).waitFor({ timeout: 10000 })
    assert.match(await status.innerText(), /云端已同步/)
    assert.equal(response.status(), 200)
    assert.equal(draft.revision, 18)
    assert.equal(draft.content, pending.content)
    assert.deepEqual(draft.prompt_request_ids, pending.prompt_request_ids)
    await tab.close()
    draft = null
    const fresh = async () => {
      const context = await browser.newContext()
      page = await context.newPage()
      await instrument(page, trace)
      return { page, close: () => context.close() }
    }
    const readStoredChapter = async (_page, story, id) => sandbox.segments.find(row => row.story_id === story && row.id === id)
    await runScenario({ readStoredChapter, origin: `http://127.0.0.1:${server.address().port}`, storyId, fresh, trace, evidence, browserTimeout: 15000 })
    verifyCapture(evidence, sandbox)
    evidence.status = 'passed'
    console.log(`Isolated browser and SDK assertions passed. Evidence at ${output}`)
  } catch (error) {
    evidence.status = 'failed'
    evidence.error = error.message
    if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => {})
    throw error
  } finally {
    writeJson(path.join(output, 'evidence.json'), evidence)
    await browser?.close()
    server.close()
    server.closeAllConnections()
  }
}

function verifyCapture(evidence, sandbox) {
  const { sdkRequests, completeDraft, stagedDraft, localDraft } = evidence
  const calls = step => sdkRequests.filter(item => item.step === step)
  const message = (row, role) => row.body.messages.find(item => item.role === role)?.content || ''
  const user = row => message(row, 'user')
  const system = row => message(row, 'system')
  assert.equal(calls('stage').length, 5)
  assert.equal(calls('write').length, 2)
  const [first, localAttempt, resumed, stageTwo, stageThree] = calls('stage')
  assert(user(first).includes(opening))
  assert(user(localAttempt).includes(local))
  assert(user(resumed).includes(local))
  assert(user(resumed).includes(fixture.localStart))
  for (const row of [stageTwo, stageThree, ...calls('write')]) assert(!user(row).includes(local), 'A finished local instruction was forwarded')
  const priority = '高于冲突的旧章初衷、旧计划'
  for (const row of [localAttempt, resumed, calls('write')[0]]) assert(system(row).includes(priority))
  const carried = user(calls('write')[1])
  assert(carried.includes('如有冲突以最新续写指令为准') && carried.includes('当前仍生效的整章约束'))
  assert(carried.indexOf('当前仍生效的整章约束') < carried.indexOf(through))
  assert(!carried.includes('【续写指令】' + local))
  assert(calls('plan').some(row => user(row).includes('[作者当前生效指令]') && user(row).includes(opening)))
  assert(calls('plan').some(row => user(row).includes(local) && user(row).includes('replacedBeats、replacedPayoffs') && user(row).includes(fixture.start)))
  assert(calls('write').every(row => user(row).includes(through)))
  const extracted = calls('extract').flatMap(row => JSON.parse(user(row)))
  for (const instruction of [opening, local, through, revision]) {
    assert(extracted.some(source => source.text === instruction), 'Missing exact requirement extraction source')
  }
  const localId = localDraft.prompt_request_ids.at(-1)
  const ranges = completeDraft.instruction_state.ranges
  const scopedText = completeDraft.content.slice(ranges[localId].start, ranges[localId].end)
  assert(scopedText.includes(fixture.localStart) && scopedText.includes(fixture.localEnd) && !scopedText.includes(fixture.stageTwo))
  const throughId = completeDraft.instruction_state.continuationThroughEnd[0]
  const finalReview = calls('review').at(-1)
  const section = label => JSON.parse(user(finalReview).split(label + '\n')[1].split('\n')[0])
  const active = section('[生效指令原文及适用范围]')
  const scopes = section('[适用范围对应的逐字正文]')
  assert.equal(active.find(row => row.key === localId)?.text, local)
  assert.equal(active.find(row => row.key === throughId)?.text, through)
  assert.deepEqual(active.find(row => row.key === localId)?.range, stagedDraft.instruction_state.ranges[localId])
  assert.equal(active.find(row => row.key === throughId)?.range.end, completeDraft.content.trim().length)
  const { start, end: scopeEnd } = active.find(row => row.key === localId).range
  assert.equal(scopes[`${start}:${scopeEnd}`], scopedText)
  assert(user(finalReview).includes(fact) && user(finalReview).includes(due.description))
  assert(user(finalReview).includes('Independently read every original author source'))
  assert(user(finalReview).includes('Established facts, due promises and the local arc remain independent'))
  const [refined] = calls('refine')
  assert(system(refined).includes('本次'))
  assert(user(refined).includes(revision))
  assert(user(refined).includes(local) && user(refined).includes(through))
  const spans = proseParagraphSpans(completeDraft.content)
  const paragraph = spans.findIndex(span => span.end > ranges[localId].start) + 1
  assert(user(refined).includes(`仅适用于原文 [P${paragraph}]`))
  assert(user(refined).includes(fact))
  assert(sandbox.receipts.some(row => row.p_content_hash === evidence.saved.sha256 && row.p_decision === 'passed'))
  assert(!sandbox.receipts.some(row => row.p_content_hash === hash(evidence.blocked.input.text)))
}

module.exports = { bundleReader, modelResponse }
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1 })
