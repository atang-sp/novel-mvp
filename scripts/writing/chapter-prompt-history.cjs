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
const firstRecap = '第1章：陆遥确认了登记册的签名。'
const priorFact = '第七章收尾时，灰色账簿在桌边，陆遥等候交接人。'
const priorProse = '陆遥把第七章的灰色账簿留在桌边，等人来交接。'
const prose = [
  '陆遥听见门外一声短哨，翻开登记册，把夹在纸间的蓝绳看了两遍。',
  '顾岚在第八章的窗边盘点存根，把写过日期的折角一一抚平。',
  '陆遥把墙上的钟拨正，问刚进门的管事昨晚几点交接。',
  '她绕到仓库背面，看见货柜上留着两条封签，旧的一条已经褪色。',
]
const stageProse = [
  prose[0],
  '他把书签夹回原页，请门边的同伴过来核对签名。',
  '顾岚确认签名后把登记册合上，两人一起走到石阶上。',
]
const openingPlan = '首章自动计划标记：确认签名。'
const eighthPlan = '第八章自动计划标记：核对交接。'
const planBeats = ['对照登记记录', '确认交接情形']
const modes = ['chapter', 'continuation', 'continuation']
const labels = ['第 1 次生成', '第 1 次续写', '第 2 次续写']
const stageLabels = [1, 2, 3].map(stage => `第 ${stage} 阶段 · 第 1 次生成`)
const stagePath = '/api/generate/stage'
const generationPath = '/api/generate'

async function main() {
  process.env.OPENCODE_GO_API_KEY = 'prompt-history-local'
  const mode = process.argv.includes('--tag') ? 'tag' : 'advanced'
  const advanced = mode === 'advanced'
  const output = artifactDir(advanced ? 'chapter-prompt-history' : 'chapter-prompt-history-tag')
  const evidence = { applicationCommit: applicationCommit(), sourceHash: sourceHash(true),
    mode, checkpoints: [], requests: [], writes: [], mismatches: [] }
  const writeInputs = []
  const captures = []
  const trace = []
  const database = await createWritingDb()
  let browser
  let page
  let server
  try {
    const { story } = createSandbox({ premise, settings: { creationMode: mode, storyLength: 'short' } })
    await database.seed(story)
    let nextChapter = advanced ? 0 : 1
    let nextStage = 0
    const run = createHarness(async (_url, _options, { body, step }) => {
      const prompt = body.messages.find(item => item.role === 'user').content
      if (step === 'write') {
        assert(prose[nextChapter], 'Unexpected extra write request')
        return modelResponse(body, prose[nextChapter++])
      }
      if (step === 'stage') {
        assert(!advanced && stageProse[nextStage], 'Unexpected opening stage request')
        return modelResponse(body, stageProse[nextStage++])
      }
      if (step === 'plan') {
        const objective = /(?:^|\n)请为第1章/.test(prompt) ? openingPlan : eighthPlan
        return modelResponse(body, JSON.stringify({ objective, beats: planBeats, requiredPayoffs: [], replacedBeats: [], replacedPayoffs: [] }))
      }
      if (step === 'extract') return modelResponse(body, JSON.stringify({
        sources: JSON.parse(prompt).map(({ version }) => ({ version, requirements: [] })),
      }))
      if (step === 'review') {
        const numbered = prompt.split('[本章正文（段落编号仅供定位，不属于正文）]\n')[1]
        const quote = [...stageProse, ...prose.slice(1)].findLast(text => numbered.includes(text))
        assert(quote, 'Expected fixture prose in review')
        return modelResponse(body, JSON.stringify({
          literaryScores: { prose: 87, continuity: 88, plotProgress: 86 }, feedback: '已核对正文。',
          paragraphComments: [], paragraphScores: [], plotEvidence: { quote, resolvedPromises: [] },
          requirementFindings: [], unlistedRequirements: [],
          ...(prompt.includes('计划节拍：') && { planEvidence: {
            objectiveQuote: quote, beats: planBeats.map(beat => ({ beat, quote })), requiredPayoffs: [],
          } }),
        }))
      }
      throw new Error('Unexpected model step: ' + step)
    })
    server = fixtureServer(run, database, await bundleReader(), { sdkRequests: captures, writes: evidence.writes },
      { title: '提示词隔离验收', premise, advanced })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${server.address().port}`
    const reader = `${origin}/zh/stories/${storyId}`
    const storyApi = `/api/stories/${storyId}`
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
    async function openReader(options) {
      const tab = await browser.newPage(options)
      tab.setDefaultTimeout(15000)
      tab.on('request', request => {
        if (request.method() !== 'POST') return
        if (request.url() === origin + generationPath) writeInputs.push(request.postDataJSON())
        if (request.url() === origin + stagePath) writeInputs.push({ ...request.postDataJSON(), sequence: 1 })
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
      const usesStages = index === 0 && !advanced
      const sequence = index === 0 ? 1 : 8
      const endpoint = origin + (usesStages ? stagePath : generationPath)
      await page.locator('#chapter-instruction').fill(instruction)
      const [result] = await Promise.all([
        page.waitForResponse(res => res.url() === endpoint && res.request().method() === 'POST'),
        button(page, label).click(),
      ])
      assert.equal(result.status(), 200, result.ok() ? '' : await result.text())
      const expectedProse = usesStages ? stageProse.at(-1) : prose[index]
      await page.locator('article').getByText(expectedProse, { exact: false }).first().waitFor()
      const { requestId } = writeInputs.findLast(input => input.sequence === sequence)
      await until(async () => (await local())?.prompt_request_ids.includes(requestId), 'Request was never adopted by the local draft')
      await until(async () => {
        await confirmChecklist()
        const review = reviewTrace(trace).findLast(row => row.input.promptRequestIds?.at(-1) === requestId)
        return review?.result.saveReviewReady
      }, 'Automatic review did not pass for ' + label)
    }
    async function scan(sequence, draft, checkpoint, saved = false) {
      const usesStages = sequence === 1 && !advanced
      const writes = writeInputs.filter(input => input.sequence === sequence)
      assert.deepEqual(draft.prompt_request_ids, writes.map(input => input.requestId))
      const records = await readPromptHistory(page, storyId, draft, saved)
      const dialog = page.getByRole('dialog', { name: '生成提示词' })
      await button(page, '生成提示词').click()
      assert.equal(await dialog.locator('[data-slot="dialog-description"]').textContent(), `第 ${sequence} 章${saved ? '' : ' · 草稿'}`)
      const dropdown = dialog.getByRole('combobox', { name: '生成记录' })
      await dropdown.waitFor()
      const expectedLabels = (usesStages ? stageLabels : labels).slice(0, records.length)
      assert.deepEqual(await dropdown.locator('option').allTextContents(), expectedLabels)
      const summary = []
      for (const [index, record] of records.entries()) {
        const input = writes[index]
        const sdk = captures.find(row => row.step === (usesStages ? 'stage' : 'write') && row.requestId === input.requestId)
        assert(sdk, 'Missing SDK capture for ' + input.requestId)
        const { rows: [stored] } = await database.db.query('select * from public.generation_prompt_snapshots where request_id = $1', [input.requestId])
        assert.equal(stored.story_id, storyId)
        assert.equal(stored.draft_id, draft.id)
        assert.equal(stored.sequence, sequence)
        assert.equal(record.mode, usesStages ? 'stage' : modes[index])
        assert.equal(record.stage, usesStages ? index + 1 : null)
        for (const field of ['mode', 'stage', 'author_instruction', 'chapter_instruction', 'supplemental_instruction', 'system_version']) {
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
          assert(!record.generation_prompt.includes(priorProse))
          assert(record.generation_prompt.includes(priorFact))
          assert(!record.generation_prompt.includes(opening))
          assert(!record.generation_prompt.includes(firstGoal))
          assert(!record.generation_prompt.includes(openingPlan))
          if (!advanced) {
            assert(record.generation_prompt.includes(eighthPlan))
            assert(record.generation_prompt.includes(`[既有大纲与章节记录]\n${firstRecap}`))
          }
          assert.equal(record.generation_prompt.includes(eighthGoal), index < 2)
          if (input.supplementalInstruction) assert(record.generation_prompt.includes(input.supplementalInstruction))
        }
        await dropdown.selectOption({ label: expectedLabels[index] })
        const author = dialog.locator('section').filter({
          has: page.getByRole('heading', { name: /^(开篇要求|(本章原始)?创作指令)$/ }),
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
        const expectedLabel = usesStages ? '开篇要求' : index === 0 ? '创作指令' : '本章原始创作指令'
        if (authorLabel !== expectedLabel) evidence.mismatches.push({ checkpoint, index, expectedLabel, authorLabel })
        summary.push({ requestId: input.requestId, mode: record.mode, authorInstruction: record.author_instruction,
          chapterInstruction: record.chapter_instruction, supplementalInstruction: record.supplemental_instruction,
          chapterOneRecap: record.generation_prompt.includes(firstRecap),
          systemHash: hash(record.system_prompt), userHash: hash(record.generation_prompt) })
      }
      evidence.checkpoints.push({ checkpoint, sequence, draftId: draft.id, labels: expectedLabels, requests: summary })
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
      settings=jsonb_set(jsonb_set(settings,'{serialState,lastReviewedChapter}','7'::jsonb),
        '{serialState,facts}', $2::jsonb) where id=$1`, [storyId,
      JSON.stringify([{ key: '灰色账簿归属', value: priorFact, evidence: { chapter: 7, quote: priorProse } }])])
    if (!advanced) {
      await database.db.query('update public.stories set long_term_outline=$2 where id=$1', [storyId, firstRecap])
    }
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

    const syncRoute = '**/api/stories/*/draft'
    await page.route(syncRoute, route => route.request().method() === 'PUT' ? route.fulfill({ status: 503, json: { success: false } }) : route.continue())
    await write(1, '创作第 8 章', eighthGoal)
    await write(2, '继续写第 8 章', supplement)
    await scan(8, await local(), 'two-record-control')

    const readerSelection = await page.locator('#chapter-select').inputValue()
    const readerUrl = page.url()
    await button(page, '生成提示词').click()
    const chapterPickerDialog = page.getByRole('dialog', { name: '生成提示词' })
    const promptChapter = chapterPickerDialog.getByRole('combobox', { name: '章节', exact: true })
    await promptChapter.waitFor({ timeout: 5000 })
    assert.equal(await promptChapter.inputValue(), readerSelection)
    assert.equal(await promptChapter.locator('option').count(), 8)
    await promptChapter.selectOption(first.id)
    await chapterPickerDialog.getByText(firstGoal, { exact: true }).waitFor()
    const firstRecords = chapterPickerDialog.getByRole('combobox', { name: '生成记录' })
    assert.deepEqual(await firstRecords.locator('option').allTextContents(), advanced ? ['第 1 次生成'] : stageLabels)
    await chapterPickerDialog.getByText('发送给模型的提示词', { exact: true }).click()
    await chapterPickerDialog.locator('details').filter({ hasText: '发送给模型的提示词' }).getByText(/第一章指令标记/).waitFor()
    await promptChapter.selectOption({ label: '第 8 章 · 草稿' })
    await chapterPickerDialog.getByText(supplement, { exact: true }).waitFor()
    assert.equal(await chapterPickerDialog.getByText(firstGoal, { exact: true }).count(), 0)
    assert.deepEqual(await firstRecords.locator('option').allTextContents(), labels.slice(0, 2))
    await chapterPickerDialog.getByRole('button', { name: '关闭' }).press('Enter')
    assert.equal(await page.locator('#chapter-select').inputValue(), readerSelection)
    assert.equal(page.url(), readerUrl)
    evidence.checkpoints.push({ checkpoint: 'switch-chapters-in-panel', sequence: 8, viewedSequence: 1 })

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

    const deleteRoute = '**/writing-action/deleteCloudDraft'
    let cloudDeleted = false
    if (advanced) {
      await page.route(deleteRoute, async route => {
        cloudDeleted = await route.fetch().then(async response => response.ok() && await response.json() === true).catch(() => false)
        await route.abort('failed')
      })
    }
    const saved = await save(8)
    assert.equal(saved.id, draft.id)
    if (advanced) {
      const pending = await until(async () => {
        const draft = await local()
        return draft?.cleanupPending ? draft : null
      }, 'Lost cleanup response did not leave a pending local draft')
      assert.equal(cloudDeleted, true, 'Cloud draft delete must actually commit')
      await page.unroute(deleteRoute)
      evidence.checkpoints.push({ checkpoint: 'cleanup-response-lost', sequence: 8 })

      const otherIds = pending.prompt_request_ids.slice(0, -1)
      const otherDevice = await openReader({ storageState: { cookies: [], origins: [{
        origin, localStorage: [{ name: storageKey, value: JSON.stringify({ ...pending, prompt_request_ids: otherIds }) }],
      }] } })
      await otherDevice.locator('#chapter-select option[value=""]').waitFor({ state: 'attached', timeout: 5000 })
      assert.deepEqual(await otherDevice.evaluate(key => JSON.parse(localStorage.getItem(key)).prompt_request_ids, storageKey), otherIds)
      await otherDevice.close()
      evidence.checkpoints.push({ checkpoint: 'cleanup-prompt-ids-differ', sequence: 8 })

      const lookup = '**/writing-action/getCloudDraft'
      await page.route(lookup, route => route.abort('failed'))
      await Promise.all([
        page.waitForEvent('requestfailed', request => request.url().endsWith('/writing-action/getCloudDraft')),
        page.reload(),
      ])
      await page.locator('#chapter-select option[value=""]').waitFor({ state: 'attached' })
      assert.equal((await local()).cleanupPending, true)
      await page.unroute(lookup)
      evidence.checkpoints.push({ checkpoint: 'cleanup-recheck-unavailable', sequence: 8 })
    } else {
      await until(async () => !(await local()), 'Local draft did not clear after saving')
    }
    await page.reload()
    assert.equal((await api(page, storyApi + '/draft')).draft, null)
    await until(async () => !(await local()), 'Saved chapter still has a local draft after reopening', 5000)
    await scan(8, saved, 'saved-eighth', true)

    if (advanced) {
      const [firstId, missingId, lastId] = saved.prompt_request_ids
      await button(page, '生成提示词').click()
      const dialog = page.getByRole('dialog', { name: '生成提示词' })
      const dropdown = dialog.getByRole('combobox', { name: '生成记录' })
      const detail = dialog.locator('details').filter({ hasText: /发送给模型的提示词/ })
      await dropdown.selectOption({ label: '第 1 次续写' })
      const { rows: [deleted] } = await database.db.query('delete from public.generation_prompt_snapshots where request_id=$1 returning request_id', [missingId])
      assert.equal(deleted?.request_id, missingId)
      const { rows: [retained] } = await database.db.query('select prompt_request_ids from public.story_segments where id=$1', [saved.id])
      assert.deepEqual(retained.prompt_request_ids, [firstId, missingId, lastId])
      const endpoint = `${storyApi}/chapters/${saved.id}/prompts`
      const response = await page.request.get(origin + endpoint)
      evidence.checkpoints.push({ checkpoint: 'missing-middle-snapshot', sequence: 8, status: response.status(),
        requestIds: retained.prompt_request_ids })
      assert.equal(response.status(), 200, 'An absent snapshot hid other saved records')
      assert.equal(response.headers()['cache-control'], 'private, no-store')
      const { history } = await response.json()
      assert.equal(history.incomplete, true)
      assert.deepEqual(history.requestPositions, [1, 3])
      assert.deepEqual(history.requests.map(row => row.request_id), [firstId, lastId])
      const absent = await page.request.get(`${origin}${endpoint}?requestId=${missingId}`)
      assert.equal(absent.status(), 404)
      await detail.locator('summary').click()
      await detail.getByText('提示词快照缺失', { exact: true }).waitFor()
      await dialog.getByRole('button', { name: '关闭' }).press('Enter')

      await button(page, '生成提示词').click()
      await dialog.getByText('部分记录缺失', { exact: true }).waitFor()
      assert.deepEqual(await dropdown.locator('option').allTextContents(), ['第 1 次生成', '第 3 条生成记录'])
      await dropdown.selectOption({ label: '第 3 条生成记录' })
      await detail.locator('summary').click()
      await detail.locator('div').waitFor()
      assert.equal(await detail.locator('div').textContent(),
        captures.find(row => row.step === 'write' && row.requestId === lastId).body.messages.find(message => message.role === 'user').content)
      await dialog.screenshot({ path: path.join(output, 'missing-snapshot.png') })
    }
    assert.equal(writeInputs.length, advanced ? 4 : 6)
    assert.equal(captures.filter(row => row.step === 'write').length, advanced ? 4 : 3)
    assert.equal(captures.filter(row => row.step === 'stage').length, advanced ? 0 : 3)
    assert.deepEqual(evidence.mismatches, [], 'The panel must identify the original goal and explicitly indicate unrecorded snapshots')
    evidence.status = 'passed'
    console.log(`Chapter 1 and 8 prompt history verified in ${output}`)
  } catch (error) {
    evidence.status = 'failed'
    evidence.error = error.message
    if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => {})
    throw error
  } finally {
    evidence.requests = writeInputs.map(({ requestId, draftId, sequence, stage, previousRequestId, supplementalInstruction, instructionState }) =>
      ({ requestId, draftId, sequence, stage, previousRequestId, supplementalInstruction, goalCleared: !!instructionState?.chapterGoalCleared }))
    delete evidence.writes
    writeJson(path.join(output, 'evidence.json'), evidence)
    await browser?.close()
    server?.closeAllConnections()
    server?.close()
    await database.db.close()
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
