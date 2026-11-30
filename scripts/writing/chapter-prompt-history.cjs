const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')
const { applicationCommit, artifactDir, sourceHash, writeJson } = require('./artifacts.cjs')
const { bundleReader, modelResponse } = require('./browser-fixture.cjs')
const { hash } = require('./calibration.cjs')
const { fixtureServer } = require('./five-chapters.cjs')
const { createWritingDb } = require('./local-db.cjs')
const { createHarness, createSandbox, storyId } = require('./sandbox.cjs')
const { api, button, instrument, readPromptHistory, reviewTrace, until } = require('./scenario.cjs')

const brief = '全书设定标记：渡口档案。'
const opening = '作品开场标记：石阶栖燕。'
const premise = `${brief}\n\n[开场要求]\n${opening}`
const firstGoal = '第一章指令标记：蓝绳书签。'
const eighthGoal = '第八章指令标记：盘点存根。'
const supplement = '第一条续写指令标记：询问交接时刻。'
const redirection = '第二条续写指令标记：到仓库辨认封条。'
const legacyInstruction = '历史章节指令：在码头等待。'
const priorProse = '陆遥把第七章的灰色账簿留在桌边，等人来交接。'
const prose = [
  '陆遥听见门外一声短哨，翻开登记册，把夹在纸间的蓝绳看了两遍。',
  '顾岚在第八章的窗边盘点存根，把写过日期的折角一一抚平。',
  '陆遥把墙上的钟拨正，问刚进门的管事昨晚几点交接。',
  '她绕到仓库背面，看见货柜上留着两条封签，旧的一条已经褪色。',
]
const modes = ['chapter', 'continuation', 'continuation']
const labels = ['第 1 次生成', '第 1 次续写', '第 2 次续写']
const file = 'chapter-prompt-history'

async function main() {
  process.env.OPENCODE_GO_API_KEY = 'prompt-history-local'
  const output = artifactDir(file)
  const evidence = { applicationCommit: applicationCommit(), sourceHash: sourceHash(true),
    mode: 'advanced', checkpoints: [], requests: [], writes: [], mismatches: [] }
  const writeInputs = []
  const captures = []
  const trace = []
  const database = await createWritingDb()
  let browser
  let page
  let server
  try {
    const { story } = createSandbox({ premise, settings: { creationMode: 'advanced', storyLength: 'short' } })
    await database.seed(story)
    let count = 0
    const run = createHarness(async (_url, _options, { body, step }) => {
      const prompt = body.messages.find(item => item.role === 'user').content
      if (step === 'write') {
        assert(prose[count], 'Unexpected extra write request')
        return modelResponse(body, prose[count++])
      }
      if (step === 'extract') return modelResponse(body, JSON.stringify({
        sources: JSON.parse(prompt).map(({ version }) => ({ version, requirements: [] })),
      }))
      if (step === 'review') {
        const numbered = prompt.split('[本章正文（段落编号仅供定位，不属于正文）]\n')[1]
        const quote = prose.findLast(text => numbered.includes(text))
        assert(quote, 'Expected fixture prose in review')
        return modelResponse(body, JSON.stringify({
          literaryScores: { prose: 87, continuity: 88, plotProgress: 86 }, feedback: '已核对正文。',
          paragraphComments: [], paragraphScores: [], plotEvidence: { quote, resolvedPromises: [] },
          requirementFindings: [],
        }))
      }
      throw new Error('Unexpected model step: ' + step)
    })
    server = fixtureServer(run, database, await bundleReader(), { sdkRequests: captures, writes: evidence.writes },
      { title: '提示词隔离验收', premise })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${server.address().port}`
    const reader = `${origin}/zh/stories/${storyId}`
    const storyApi = `/api/stories/${storyId}`
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
    async function openReader() {
      const tab = await browser.newPage()
      tab.setDefaultTimeout(15000)
      tab.on('request', request => {
        if (request.url() === origin + '/api/generate' && request.method() === 'POST') writeInputs.push(request.postDataJSON())
      })
      await instrument(tab, trace)
      await tab.goto(reader)
      return tab
    }
    const storageKey = 'novel-draft:' + storyId
    const local = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), storageKey)
    const confirmChecklist = async () => {
      const confirm = page.getByRole('button', { name: /^确认(清单|没有硬性要求)并质检$/ })
      if (await confirm.isVisible()) await confirm.click()
    }
    async function write(index, label, instruction) {
      await page.locator('#chapter-instruction').fill(instruction)
      const [result] = await Promise.all([
        page.waitForResponse(res => res.url() === origin + '/api/generate' && res.request().method() === 'POST'),
        button(page, label).click(),
      ])
      assert.equal(result.status(), 200, result.ok() ? '' : await result.text())
      await page.locator('article').getByText(prose[index], { exact: false }).first().waitFor()
      await until(async () => (await local())?.prompt_request_ids.includes(writeInputs[index].requestId), 'Request was never adopted by the local draft')
      await until(async () => {
        await confirmChecklist()
        const review = reviewTrace(trace).findLast(row => row.input.promptRequestIds?.at(-1) === writeInputs[index].requestId)
        return review?.result.saveReviewReady
      }, 'Automatic review did not pass for ' + label)
    }
    async function scan(sequence, draft, checkpoint, saved = false) {
      const writes = writeInputs.filter(input => input.sequence === sequence)
      assert.deepEqual(draft.prompt_request_ids, writes.map(input => input.requestId))
      const records = await readPromptHistory(page, storyId, draft, saved)
      const dialog = page.getByRole('dialog', { name: '生成提示词' })
      await button(page, '生成提示词').click()
      await dialog.getByText(`第 ${sequence} 章${saved ? '' : ' · 草稿'}`, { exact: true }).waitFor()
      const dropdown = dialog.getByRole('combobox', { name: '生成记录' })
      await dropdown.waitFor()
      assert.deepEqual(await dropdown.locator('option').allTextContents(), labels.slice(0, records.length))
      const summary = []
      for (const [index, record] of records.entries()) {
        const input = writes[index]
        const sdk = captures.find(row => row.step === 'write' && row.requestId === input.requestId)
        assert(sdk, 'Missing SDK capture for ' + input.requestId)
        const { rows: [stored] } = await database.db.query('select * from public.generation_prompt_snapshots where request_id = $1', [input.requestId])
        assert.equal(stored.story_id, storyId)
        assert.equal(stored.draft_id, draft.id)
        assert.equal(stored.sequence, sequence)
        assert.equal(record.mode, modes[index])
        for (const field of ['mode', 'author_instruction', 'chapter_instruction', 'supplemental_instruction', 'system_version']) {
          assert.equal(record[field], stored[field])
        }
        for (const [field, role] of [['system_prompt', 'system'], ['generation_prompt', 'user']]) {
          assert.equal(stored[field], sdk.body.messages.find(message => message.role === role).content)
          assert.equal(record[field], stored[field])
        }
        assert.equal(record.supplemental_instruction, input.supplementalInstruction ?? '')
        assert(record.generation_prompt.includes(brief))
        if (sequence === 1) {
          assert(record.generation_prompt.includes(opening))
          assert(record.generation_prompt.includes(firstGoal))
        } else {
          assert(record.generation_prompt.includes(priorProse))
          assert(!record.generation_prompt.includes(opening))
          assert(!record.generation_prompt.includes(firstGoal))
          assert.equal(record.generation_prompt.includes(eighthGoal), index < 2)
          if (input.supplementalInstruction) assert(record.generation_prompt.includes(input.supplementalInstruction))
        }
        await dropdown.selectOption({ label: labels[index] })
        const author = dialog.locator('section').filter({
          has: page.getByRole('heading', { name: /^(本章原始)?创作指令$/ }),
        })
        const extra = dialog.locator('section').filter({ has: page.getByRole('heading', { name: '补充指令', exact: true }) })
        assert.equal(await extra.locator('div').textContent(), input.supplementalInstruction ?? '无')
        const systemSection = dialog.locator('details').filter({ hasText: /系统提示词 ·/ })
        const promptSection = dialog.locator('details').filter({ hasText: /发送给模型的提示词/ })
        for (const [field, section] of [['system_prompt', systemSection], ['generation_prompt', promptSection]]) {
          if (!await section.evaluate(node => node.open)) await section.locator('summary').click()
          await section.locator('div').waitFor()
          assert.equal(await section.locator('div').textContent(), record[field])
        }
        assert.equal(await author.locator('div').textContent(), sequence === 1 ? firstGoal : eighthGoal)
        const authorLabel = await author.locator('h3').textContent()
        const expectedLabel = index === 0 ? '创作指令' : '本章原始创作指令'
        if (authorLabel !== expectedLabel) evidence.mismatches.push({ checkpoint, index, expectedLabel, authorLabel })
        summary.push({ requestId: input.requestId, mode: record.mode, authorInstruction: record.author_instruction,
          chapterInstruction: record.chapter_instruction, supplementalInstruction: record.supplemental_instruction,
          systemHash: hash(record.system_prompt), userHash: hash(record.generation_prompt) })
      }
      evidence.checkpoints.push({ checkpoint, sequence, draftId: draft.id, labels: labels.slice(0, records.length), requests: summary })
      if (checkpoint === 'local-only') await dialog.screenshot({ path: path.join(output, 'draft.png') })
      await dialog.getByRole('button', { name: '关闭' }).press('Enter')
    }
    async function save(sequence) {
      await button(page, `完成第 ${sequence} 章`).click()
      const stored = await until(async () => {
        await confirmChecklist()
        const failed = evidence.writes.find(row => row.input[3] === sequence && !row.result.ok)
        assert(!failed, failed && JSON.stringify(failed.result))
        return (await database.db.query('select * from public.story_segments where story_id = $1 and sequence = $2', [storyId, sequence])).rows[0]
      }, `Chapter ${sequence} was not saved`)
      assert.equal(stored.review_status, 'passed')
      return stored
    }

    page = await openReader()
    await write(0, '开始第一章（三阶段）', firstGoal)
    const first = await save(1)

    // Seed the intervening chapter texts and a completed memory checkpoint.
    for (let sequence = 2; sequence <= 7; sequence++) {
      await database.db.query("insert into public.story_segments(story_id, sequence, content, model, prompt_used) values($1, $2, $3, 'fixture', $4)",
        [storyId, sequence, sequence === 7 ? priorProse : `这是第${sequence}章的隔离正文，交接工作仍在进行中。`,
          sequence === 2 ? legacyInstruction : null])
    }
    await database.db.query(`update public.stories set last_memory_sequence=7,
      settings=jsonb_set(settings,'{serialState,lastReviewedChapter}','7'::jsonb) where id=$1`, [storyId])
    await database.db.query(`insert into public.serial_state_snapshots(story_id, chapter, state)
      select id, 7, settings->'serialState' from public.stories where id=$1
      on conflict (story_id, chapter) do update set state=excluded.state`, [storyId])
    await page.close()
    page = await openReader()
    await page.locator('#chapter-select').selectOption(first.id)
    await scan(1, first, 'saved-first', true)
    await page.locator('#chapter-select').selectOption({ label: '第 2 章' })
    await button(page, '生成提示词').click()
    const legacy = page.getByRole('dialog', { name: '生成提示词' })
    await legacy.getByText(legacyInstruction, { exact: true }).waitFor()
    if (!await legacy.getByText('当时未记录', { exact: true }).isVisible()) {
      evidence.mismatches.push({ checkpoint: 'legacy-without-snapshot', expectedLabel: '当时未记录' })
    }
    await legacy.getByRole('button', { name: '关闭' }).press('Enter')
    await page.locator('#chapter-select').selectOption({ label: '第 7 章' })

    const syncRoute = '**/writing-action/saveDraftToCloud'
    await page.route(syncRoute, route => route.fulfill({ json: { success: false } }))
    await write(1, '创作第 8 章', eighthGoal)
    await write(2, '继续写第 8 章', supplement)
    await scan(8, await local(), 'two-record-control')
    await page.getByRole('button', { name: /当前生效约束摘要/ }).click()
    await write(3, '设为覆盖目标并按新指令续写', redirection)
    const draft = await local()
    assert.equal((await api(page, storyApi + '/draft')).draft, null)
    await scan(8, draft, 'local-only')

    await page.reload()
    await scan(8, await until(local, 'Local draft was not restored'), 'after-refresh')
    await page.unroute(syncRoute)
    const cloud = await until(async () => {
      const { draft } = await api(page, storyApi + '/draft')
      return draft?.prompt_request_ids.length === 3 ? draft : null
    }, 'Cloud draft did not sync')
    assert.deepEqual(cloud.prompt_request_ids, draft.prompt_request_ids)
    await page.close()
    page = await openReader()
    await scan(8, await until(local, 'Cloud draft was not restored'), 'cloud-restored')
    const saved = await save(8)
    assert.equal(saved.id, draft.id)
    await page.reload()
    assert.equal((await api(page, storyApi + '/draft')).draft, null)
    await scan(8, saved, 'saved-eighth', true)
    assert.equal(writeInputs.length, 4)
    assert.equal(captures.filter(row => row.step === 'write').length, 4)
    assert.deepEqual(evidence.mismatches, [], 'The panel must identify the original goal and explicitly indicate unrecorded snapshots')
    evidence.status = 'passed'
    console.log(`Chapter 1 and 8 prompt history verified in ${output}`)
  } catch (error) {
    evidence.status = 'failed'
    evidence.error = error.message
    if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => {})
    throw error
  } finally {
    evidence.requests = writeInputs.map(({ requestId, draftId, sequence, previousRequestId, supplementalInstruction, instructionState }) =>
      ({ requestId, draftId, sequence, previousRequestId, supplementalInstruction, goalCleared: !!instructionState?.chapterGoalCleared }))
    delete evidence.writes
    writeJson(path.join(output, 'evidence.json'), evidence)
    await browser?.close()
    server?.closeAllConnections()
    server?.close()
    await database.db.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
