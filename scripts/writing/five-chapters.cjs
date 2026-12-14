const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { Readable } = require('node:stream')
const path = require('node:path')
const { performance } = require('node:perf_hooks')
const { chromium } = require('playwright')
const { applicationCommit, applicationRoot, artifactDir, sourceHash, writeJson } = require('./artifacts.cjs')
const { bundleReader, modelResponse } = require('./browser-fixture.cjs')
const { createWritingDb } = require('./local-db.cjs')
const { createHarness, createSandbox, storyId } = require('./sandbox.cjs')
const { button, instrument, reviewTrace, until } = require('./scenario.cjs')

const premise = '陆遥在渡口清点档袋和潮汐簿，顾岚在码头协助交接。'
const white = '档袋上的印蜡是白蜡。'
const green = '档袋上的印蜡是绿蜡。'
const first = '陆遥从窗下的柜子里取出一个牛皮档袋。' + white + '他把它放上案台，等顾岚回来。'
const revised = first.replace(white, green)
const second = '雨声渐细，顾岚到廊下等巡船。陆遥没有催她，只在案台边坐下。'
const redirection = '必须写出“潮痕刻度”。'
const redirected = '顾岚把一条潮痕刻度抄进等候簿，把笔轻轻搁下。'
const reference = '必须交代既定的印蜡颜色，并以此认出档袋。'
const recognized = '陆遥在三只袋子之间看见档袋上那点绿蜡，便认出了原来那只档袋。'
const promised = '明天把潮汐簿交给顾岚。'
const fourth = '走廊里的灯熄了一盏。陆遥在值班桌旁许诺：“' + promised + '”'
const fifth = '天亮后顾岚走进值班室。陆遥抬头看了她一眼，把正在核对的日期念了一遍。'
const payoff = '核完日期，陆遥把潮汐簿交给顾岚，她抱着簿子在签收栏写下名字。'
const revision = '必须把档袋上的印蜡改成绿蜡。'
const promise = { id: 'tide-ledger', dueChapter: 5, description: promised, evidence: { chapter: 4, quote: promised } }
const modelWrites = [first, second, redirected, recognized, fourth, fifth, payoff]

function fixtureTransport() {
  let writes = 0
  return async (_url, _init, { body, step }) => {
    const prompt = body.messages.find(row => row.role === 'user').content
    let output
    if (step === 'write') {
      output = modelWrites[writes++]
      assert(output, 'Unexpected extra generation')
      if (output === recognized) {
        assert(prompt.includes(green), 'Chapter three generation must receive the updated memory')
        assert(!prompt.includes(white), 'Chapter three generation must omit the superseded fact')
      }
    } else if (step === 'memory') {
      const [, number, content] = prompt.match(/\[第(\d+)章正文\]\n([\s\S]*)$/u)
      const chapter = Number(number)
      if (chapter === 1) {
        const value = content.includes(green) ? green : white
        assert(content.includes(value))
        output = { facts: [{ key: 'archive-seal', value, evidence: { chapter, quote: value } }] }
      } else if (chapter === 4) {
        assert(content.includes(promised))
        output = { promises: [promise] }
      } else if (chapter === 5) {
        assert(content.includes(payoff))
        output = { promises: [{ ...promise, resolvedBy: { chapter, quote: payoff } }] }
      } else output = {}
    } else if (step === 'impact') {
      const input = JSON.parse(prompt)
      assert.equal(input.original, first)
      assert.equal(input.revised, revised)
      assert.equal(input.later.length, 1)
      assert(input.later[0].content.includes(redirected))
      output = { checks: [] }
    } else if (step === 'refine') {
      assert(prompt.includes(white) && prompt.includes(revision))
      output = revised
    } else if (step === 'extract') {
      output = { sources: JSON.parse(prompt).map(source => ({ version: source.version,
        requirements: [redirection, reference, revision].filter(quote => source.text.includes(quote)).map(quote => ({ quote })) })) }
    } else if (step === 'review') {
      const body = prompt.split('[本章正文（段落编号仅供定位，不属于正文）]\n')[1]
        .split('\n\n[本次修订的要求与需保留的内容]')[0].split('\n\nrequestAdherence')[0]
      const checklist = JSON.parse(prompt.split('[逐条核查清单]\n')[1].split('\n')[0])
      const evidence = [payoff, revised, recognized, redirected, fourth, fifth, first, second].find(line => body.includes(line))
      assert(evidence, 'Expected fixture prose in reviewer input')
      output = {
        literaryScores: { prose: 85, continuity: 86, plotProgress: 84 },
        feedback: '已核对本次正文。', unlistedRequirements: [],
        paragraphComments: [], paragraphScores: [],
        plotEvidence: { quote: evidence, resolvedPromises: body.includes(payoff) ? [{ id: promise.id, quote: payoff }] : [] },
        requirementFindings: checklist.map(({ id, quote }) => {
          const result = { id, status: 'met', detail: '要求在正文范围内已落实。', evidence }
          if (quote === reference) {
            assert(prompt.includes(green) && !prompt.includes(white), 'Save review must see the updated canon')
            result.factChecks = [{
              before: { source: 'serialFacts', quote: green, subjectQuote: '档袋', stateQuote: '绿蜡' },
              after: { quote: recognized, subjectQuote: '档袋', stateQuote: '绿蜡' }, relation: 'preserved',
            }]
          }
          return result
        }),
      }
    } else throw new Error(`Unexpected fixture model step: ${step}`)
    return modelResponse(body, typeof output === 'string' ? output : JSON.stringify(output))
  }
}

const actions = new Set(['saveDraftToCloud', 'getCloudDraft', 'deleteCloudDraft', 'getCommittedChapter',
  'trySaveSegment', 'getStoryShareStatus', 'tryReplaceSavedSegment', 'getChapterVersions'])
const routeFor = pathname => ({
  '/api/generate': 'generate', '/api/generate/stage': 'stage', '/api/evaluate': 'evaluate', '/api/refine': 'refine',
  '/api/revision-impact': 'revisionImpact', '/api/memory': 'memoryStatus',
}[pathname] ?? (pathname.endsWith('/generation-status') ? 'generationStatus' : pathname.endsWith('/generation-events') ? 'generationEvent' : pathname.endsWith('/commit') ? 'commit' : pathname.endsWith('/draft') ? 'draft' :
  pathname.endsWith('/chapters') ? 'chapters' : pathname.endsWith('/draft/prompts') ? 'draftPrompts' :
  pathname.endsWith('/prompts') ? 'chapterPrompts' : null))

function fixtureServer(run, database, bundle, evidence, reader = { title: '渡口的档袋', premise }) {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1')
      const { pathname } = url
      const send = (data, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(data))
      }
      if (pathname === '/bundle.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript' })
        return res.end(bundle)
      }
      if (pathname === `/zh/stories/${storyId}`) {
        const { rows: initialSegments } = await database.db.query('select * from public.story_segments where story_id=$1 order by sequence', [storyId])
        const { rows: [story] } = await database.db.query('select last_memory_sequence from public.stories where id=$1', [storyId])
        const latest = initialSegments.at(-1)?.sequence ?? 0
        const initialMemoryUpdate = latest > story.last_memory_sequence ? { sequence: latest, status: 'pending' } : null
        const initialCloudDraft = await run.action('getCloudDraft', database, [storyId])
        const state = { storyId, initialSegments, initialCloudDraft, initialMemoryUpdate, advanced: true, ...reader }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        return res.end(`<html lang="zh"><meta charset="utf-8"><style>[data-slot="dialog-content"],[data-slot="alert-dialog-content"]{position:fixed;top:8%;left:10%;width:80%;max-height:85vh;overflow:auto;background:white;z-index:10}</style><div id="root"></div><script id="reader-state" type="application/json">${JSON.stringify(state).replace(/</g, '\\u003c')}</script><script src="/bundle.js"></script></html>`)
      }
      let raw = ''
      for await (const chunk of req) raw += chunk
      const input = raw ? JSON.parse(raw) : null
      if (pathname.startsWith('/writing-action/')) {
        const action = pathname.split('/').at(-1)
        assert(actions.has(action), `Unexpected browser action ${action}`)
        const started = performance.now()
        // The browser fixture bridges Server Actions over JSON, where array
        // positions containing undefined are encoded as null.
        const args = input.map(value => value === null ? undefined : value)
        const result = await run.action(action, database, args)
        if (['trySaveSegment', 'tryReplaceSavedSegment'].includes(action)) evidence.writes.push({ action, input, result,
          atMs: performance.now(), elapsedMs: performance.now() - started })
        return send(result)
      }
      const route = req.method === 'PUT' && pathname.endsWith('/draft') ? 'writeDraft' : routeFor(pathname)
      if (!route) return send({}, 404)
      const controller = new AbortController()
      res.on('close', () => controller.abort())
      const segmentId = route === 'chapterPrompts' ? pathname.split('/').at(-2) : undefined
      const response = await run(route, database, input, { url: url.href, segmentId, captures: evidence.sdkRequests, signal: controller.signal, headers: req.headers })
      if (res.destroyed) return response.body?.cancel()
      res.writeHead(response.status, Object.fromEntries(response.headers))
      if (response.body) {
        const stream = Readable.fromWeb(response.body)
        res.on('close', () => stream.destroy())
        stream.on('error', () => res.destroy())
        stream.pipe(res)
      } else res.end()
    } catch (error) {
      console.error('[five-chapters fixture]', req.url, error)
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end('{"error":"FIXTURE_FAILURE"}')
    }
  })
}

async function main() {
  const output = artifactDir('five-chapters')
  const evidence = { applicationCommit: applicationCommit(), sourceHash: sourceHash(true), model: 'fixed-fixture', sdkRequests: [],
    trace: [], writes: [], chapters: [], memory: [], steps: [] }
  process.env.OPENCODE_GO_API_KEY = 'five-chapters-local'
  process.env.CRON_SECRET = 'five-chapters-local'
  const database = await createWritingDb()
  let server
  let browser
  let page
  try {
    const { story } = createSandbox({ premise, settings: { creationMode: 'advanced', storyLength: 'short' } })
    await database.seed(story)
    const run = createHarness(fixtureTransport())
    server = fixtureServer(run, database, await bundleReader(), evidence)
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
    page = await browser.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', error => console.error('[five-chapters browser]', error))
    await instrument(page, evidence.trace)
    const origin = `http://127.0.0.1:${server.address().port}`
    const url = `${origin}/zh/stories/${storyId}`
    await page.goto(url)
    await button(page, '作品菜单').click()
    await page.getByRole('menuitem', {name:'专业创作模式', exact:true}).click()
    const readMemory = async () => (await database.db.query('select last_memory_sequence, settings from public.stories where id=$1', [storyId])).rows[0]
    async function memory(sequence, expectedCount) {
      const before = await fetch(`${origin}/api/memory?storyId=${storyId}&sequence=${sequence}`).then(response => response.json())
      assert.equal(before.status, 'pending')
      const start = performance.now()
      const response = await run('memory', database, {}, { captures: evidence.sdkRequests,
        headers: { authorization: 'Bearer five-chapters-local' } })
      const result = await response.json()
      const stored = await readMemory()
      evidence.memory.push({ sequence, before, result, responseStatus: response.status, stored,
        workerMs: performance.now() - start, sinceSaveMs: performance.now() - evidence.writes.at(-1).atMs })
      assert.equal(response.status, 200, JSON.stringify(result))
      assert.equal(result.processed, expectedCount)
      assert.equal(stored.last_memory_sequence, sequence)
      const after = await fetch(`${origin}/api/memory?storyId=${storyId}&sequence=${sequence}`).then(response => response.json())
      assert.equal(after.status, 'complete')
      return stored.settings.serialState
    }
    const confirm = async () => {
      const control = page.getByRole('button', { name: /^确认(清单|没有硬性要求)并质检$/ })
      if (await control.isVisible()) await control.click()
    }
    const reviewed = (from, predicate) => until(async () => {
      await confirm()
      return reviewTrace(evidence.trace, from).find(entry => !entry.result.requirementChecklist && predicate(entry))
    }, 'Waiting for save review', 20000)
    const write = async (sequence, expected, instruction, resume = false) => {
      const from = evidence.trace.length
      if (instruction) await page.locator('#chapter-instruction').fill(instruction)
      const label = resume ? `继续写第 ${sequence} 章` : sequence === 1 ? '开始第一章（三阶段）' : `创作第 ${sequence} 章`
      await button(page, label).click()
      await page.locator('article').getByText(expected, { exact: false }).first().waitFor()
      await button(page, `完成第 ${sequence} 章`).waitFor()
      assert.equal(reviewTrace(evidence.trace,from).length,0)
    }
    const save = async (sequence, expected) => {
      const from = evidence.trace.length
      await button(page, `完成第 ${sequence} 章`).click()
      await reviewed(from, row => row.input.purpose === 'save' && row.input.text.includes(expected))
      assert.equal(reviewTrace(evidence.trace,from).length,1)
      const stored = await until(async () => {
        await confirm()
        const { rows } = await database.db.query('select id, sequence, content, review_status from public.story_segments where story_id=$1 and sequence=$2',
          [storyId, sequence])
        const failure = evidence.writes.find(row => row.action === 'trySaveSegment' && row.input[3] === sequence && !row.result.ok)
        assert(!failure, failure && JSON.stringify(failure.result))
        return rows[0]
      }, `Chapter ${sequence} did not commit`)
      assert(stored.content.includes(expected))
      assert.equal(stored.review_status, 'passed')
      const { rows: receipts } = await database.db.query('select decision, content_hash from public.story_review_receipts where chapter_id=$1', [stored.id])
      assert(receipts.some(row => row.decision === 'passed'))
      evidence.chapters.push({ ...stored, receipts })
      return stored
    }

    evidence.steps.push('first chapter')
    await write(1, first)
    const firstSaved = await save(1, first)
    assert((await memory(1, 1)).facts.some(item => item.value === white))

    evidence.steps.push('quiet scene and local redirection')
    await write(2, second)
    await write(2, redirected, redirection, true)
    await save(2, redirected)
    await memory(2, 1)

    evidence.steps.push('revise older chapter and rebuild later memory')
    await page.locator('#chapter-select').selectOption(firstSaved.id)
    await page.locator('#revision-instruction').fill(revision)
    const fromRevision = evidence.trace.length
    await button(page, '修订整章').click()
    const preview = page.getByRole('region', { name: '整章修订预览' })
    await preview.waitFor()
    const legacyReview = preview.getByRole('button', { name: '评审修订稿' })
    if (await legacyReview.isVisible()) await legacyReview.click()
    const reviewedRevision = await reviewed(fromRevision, row => row.input.replacementSegmentId === firstSaved.id && row.input.text === revised)
    assert.equal(reviewedRevision.result.needsRevision, false)
    await preview.getByRole('button', { name: /^(采纳修订|替换选中内容)$/ }).click()
    const replaced = await until(async () => evidence.writes.find(row => row.action === 'tryReplaceSavedSegment'), 'Old chapter did not save')
    assert.equal(replaced.result.ok, true)
    assert.equal(replaced.result.segment.content, revised)
    assert.equal((await readMemory()).last_memory_sequence, 0)
    const archive = (await database.db.query('select content,review_status from public.story_segment_versions where segment_id=$1', [firstSaved.id])).rows
    assert(archive.some(row => row.content === first && row.review_status === 'passed'))
    evidence.revision = { reviewedRevision, replaced, archive }
    const rebuilt = await memory(2, 2)
    assert.deepEqual(rebuilt.facts.filter(item => item.key === 'archive-seal').map(item => item.value), [green])
    await page.reload()

    evidence.steps.push('select and display the changed fact for chapter three')
    await button(page, '生成提示词').click()
    let prompts = page.getByRole('dialog', { name: '生成提示词' })
    await prompts.getByText('为下次生成补选设定（已选 0 项）', { exact: true }).click()
    await prompts.getByRole('searchbox', { name: '查找物件、角色或事实' }).fill('绿蜡')
    const selectedFact = prompts.getByRole('checkbox', { name: /archive-seal.*绿蜡/ })
    await selectedFact.check()
    await prompts.getByText('为下次生成补选设定（已选 1 项）', { exact: true }).waitFor()
    await prompts.getByRole('button', { name: '关闭' }).click()
    await write(3, recognized, reference)
    await button(page, '生成提示词').click()
    prompts = page.getByRole('dialog', { name: '生成提示词' })
    const usedFacts = prompts.locator('section').filter({ has: page.getByRole('heading', { name: '本轮引用的关键设定' }) })
    await usedFacts.getByText(green, { exact: true }).waitFor()
    assert.match(await usedFacts.innerText(), /第\s*1\s*章/)
    evidence.references = await usedFacts.innerText()
    await prompts.getByRole('button', { name: '关闭' }).click()
    await save(3, recognized)
    await memory(3, 1)

    evidence.steps.push('store a promise due in chapter five')
    await write(4, fourth)
    await save(4, fourth)
    const fourthMemory = await memory(4, 1)
    assert.deepEqual(fourthMemory.promises.find(item => item.id === promise.id), promise)

    evidence.steps.push('hold chapter five until the promise is fulfilled')
    const fromFifth = evidence.trace.length
    await write(5, fifth)
    await button(page,'完成第 5 章').click()
    const blocked = await reviewed(fromFifth, row => row.input.purpose === 'save' && row.input.sequence === 5)
    assert.equal(blocked.result.saveReviewReady, undefined)
    assert(blocked.result.continuityIssues.some(row => row.code === 'OVERDUE_PROMISE' && row.blocking))
    const { rows: [cloudDraft] } = await database.db.query('select revision from public.story_drafts where id=$1', [blocked.input.draftId])
    const denied = await run('commit', database, { segmentId: blocked.input.draftId, content: blocked.input.text, sequence: 5,
      prompt: blocked.input.legacyInstruction ?? '', prompt_request_ids: blocked.input.promptRequestIds,
      instruction_state: blocked.input.instructionState, cloudRevision: Number(cloudDraft?.revision ?? 0) })
    const denial = await denied.json()
    assert.equal(denial.error, 'REVIEW_REQUIRED')
    evidence.unpaid = { ...blocked, denial, commitHttp: denied.status }
    await write(5, payoff, undefined, true)
    await save(5, payoff)
    const finished = await memory(5, 1)
    assert.deepEqual(finished.promises.find(item => item.id === promise.id)?.resolvedBy, { chapter: 5, quote: payoff })
    await page.reload()
    await page.locator('article').getByText(payoff, { exact: false }).first().waitFor()
    const storage = (await database.db.query('select sequence,content,review_status from public.story_segments where story_id=$1 order by sequence', [storyId])).rows
    assert.deepEqual(storage.map(row => row.sequence), [1, 2, 3, 4, 5])
    assert(storage.every(row => row.review_status === 'passed'))
    evidence.finalStorage = storage
    evidence.status = 'passed'
    await page.screenshot({ path: path.join(output, 'five-chapters.png'), timeout: 5000 })
    console.log(`Five chapters, old chapter rewrite, rebuilt memory and due promise verified in ${output}`)
  } catch (error) {
    evidence.status = 'failed'
    evidence.error = error.message
    if (page && !page.isClosed()) {
      evidence.browserText = await page.locator('body').innerText({ timeout: 3000 }).catch(() => '')
      await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => {})
    }
    throw error
  } finally {
    writeJson(path.join(output, 'evidence.json'), evidence)
    await browser?.close()
    server?.closeAllConnections()
    server?.close()
    await database.db.close()
  }
}

module.exports = { fixtureServer }
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1 })
