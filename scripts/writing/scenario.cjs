const assert = require('node:assert/strict')
const { hash } = require('./calibration.cjs')

const oldTerm = '铜铃余响'
const end = '航灯还亮着。'
const near = '航灯仍然亮着。'
const fact = '钥匙一直在陆遥手里。'
const premise = `深夜的渡口进行一次物品交接。陆遥是值班员，顾岚来取潮汐表。既定事实：${fact}`
const opening = `写陆遥在渡口登记交接，开头逐字包含“${oldTerm}”。保持钥匙持有者不变。`
const local = `本段转向：改为核对潮汐表。\n不要写“${oldTerm}”。`
const through = `持续到本章末。\n最后一句必须用“${end}”。\n必须保留钥匙一直在陆遥手里的事实。`
const revision = `最后一句必须用“${end}”。\n除末句外逐字保留全部原文，钥匙仍在陆遥手里。`
const fixture = {
  start: `铜铃余响穿过夜色。陆遥把登记册推到桌边。${fact}`,
  localStart: '顾岚打开登记册，指着潮汐表右栏的日期。',
  localEnd: '陆遥逐项核对潮汐记录，在第三行补上了正确的日期。',
  stageTwo: '顾岚将更正后的副本递回窗内，签名时停了一下。',
  stageThree: '陆遥把潮汐表交给顾岚，登记册上留下最后一行签名。',
  through: `顾岚沿着石阶走到渡口，回身向窗边的人挥手。${end}`,
  close: `陆遥在值班日志上记下交接时刻，确认钥匙没有离开自己的手。${end}`,
}

async function until(read, message, timeout = 25000) {
  const endAt = Date.now() + timeout
  let last
  while (Date.now() < endAt) {
    last = await read()
    if (last) return last
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  throw new Error(message)
}

function button(page, name) {
  return page.getByRole('button', { name, exact: true }).filter({ visible: true }).first()
}

async function api(page, endpoint) {
  const response = await page.request.get(new URL(endpoint, page.url()).href)
  assert(response.ok(), `GET ${endpoint}: HTTP ${response.status()}`)
  return response.json()
}

function instrument(page, trace) {
  return Promise.all([
    page.exposeBinding('writingEvidence', (_source, event) => trace.push(event)),
    page.addInitScript(() => {
      const fetchOriginal = window.fetch.bind(window)
      const paths = new Set(['/api/generate', '/api/generate/stage', '/api/evaluate', '/api/refine'])
      window.fetch = async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.url, location.href)
        if (url.origin !== location.origin || !paths.has(url.pathname)) return fetchOriginal(input, init)
        let request
        try { request = JSON.parse(init?.body) } catch { return fetchOriginal(input, init) }
        const id = request.requestId || crypto.randomUUID()
        const emit = (type, data) => void window.writingEvidence({ id, path: url.pathname, type, ...data }).catch(() => {})
        emit('request', { request })
        try {
          const response = await fetchOriginal(input, init)
          emit('headers', { status: response.status, edgeRequestId: response.headers.get('x-vercel-id') })
          const reader = response.clone().body?.getReader()
          if (reader) void (async () => {
            const decoder = new TextDecoder()
            try {
              while (true) {
                const { done, value } = await reader.read()
                if (done) break
                const chunk = decoder.decode(value, { stream: true })
                if (chunk) emit('chunk', { chunk })
              }
              const rest = decoder.decode()
              if (rest) emit('chunk', { chunk: rest })
              emit('end', {})
            } catch (error) { emit('error', { error: error.name }) }
          })()
          return response
        } catch (error) {
          emit('error', { error: error.name })
          throw error
        }
      }
    }),
  ])
}

function reviewTrace(trace, from = 0) {
  const completed = new Set(trace.slice(from).filter(event => event.type === 'end').map(event => event.id))
  return trace.slice(from).filter(event => event.path === '/api/evaluate' && event.type === 'request' && completed.has(event.id)).flatMap(event => {
    const raw = trace.filter(related => related.id === event.id && related.type === 'chunk').map(chunk => chunk.chunk).join('')
    try { return [{ input: event.request, result: JSON.parse(raw) }] } catch { return [] }
  })
}

async function confirmReview(page, trace, from, predicate) {
  let checklistCount = 0
  return until(async () => {
    const decisions = reviewTrace(trace, from).filter(row => !row.result.requirementChecklist && predicate(row))
    const result = decisions.at(-1)
    const terminalErrors = ['REVIEW_TIMEOUT', 'REVIEW_THROTTLED', 'REVIEW_INVALID_JSON', 'REVIEW_INVALID_EVIDENCE']
    if (result && (result.result.reviewStatus !== 'incomplete' || result.result.retryable !== true ||
      terminalErrors.includes(result.result.errorCode) || decisions.length >= 2)) return result
    const checklists = reviewTrace(trace, from).filter(row => row.result.requirementChecklist)
    if (checklists.length > checklistCount) {
      const confirm = page.getByRole('button', { name: /^确认(清单|没有硬性要求)并质检$/ })
      if (await confirm.isVisible()) {
        const { sources } = checklists[checklistCount].result.requirementChecklist
        const hardQuotes = [
          '保持钥匙持有者不变。', '本段转向：改为核对潮汐表。',
          '必须保留钥匙一直在陆遥手里的事实。', '除末句外逐字保留全部原文，钥匙仍在陆遥手里。',
        ]
        for (const [index, source] of sources.entries()) {
          const section = page.locator('#requirement-quote-' + index).locator('xpath=ancestor::section[1]').first()
          const desired = hardQuotes.filter(quote => source.text.includes(quote))
          for (const suggestion of source.suggestions.filter(item => !item.required)) {
            const checkbox = section.getByRole('checkbox', { name: suggestion.quote, exact: true }).first()
            await checkbox.setChecked(desired.includes(suggestion.quote))
          }
          for (const quote of desired.filter(quote => !source.suggestions.some(item => item.quote === quote))) {
            await section.locator('textarea[name=quote]').fill(quote)
            await section.getByRole('button', { name: '加入清单' }).click()
          }
        }
        await confirm.click()
        checklistCount++
      }
    }
    return null
  }, 'Review did not return a decision', 250000)
}

async function readPromptHistory(page, storyId, draft, saved = false) {
  const endpoint = saved ? `/api/stories/${storyId}/chapters/${draft.id}/prompts` : `/api/stories/${storyId}/draft/prompts`
  const request = async requestId => {
    const url = new URL(requestId ? `${endpoint}?requestId=${requestId}` : endpoint, page.url()).href
    const response = saved ? await page.request.get(url) : await page.request.post(url,
      { data: { draftId: draft.id, sequence: draft.sequence, requestIds: draft.prompt_request_ids } })
    assert(response.ok(), `Prompt readback HTTP ${response.status()}`)
    assert.match(response.headers()['cache-control'], /private.*no-store/)
    return response.json()
  }
  const { history } = await request()
  assert.deepEqual(history.requests.map(row => row.request_id), draft.prompt_request_ids)
  const details = []
  for (const row of history.requests) {
    const { detail } = await request(row.request_id)
    assert(detail.system_prompt && detail.generation_prompt, 'Prompt snapshots must include both model inputs')
    details.push({ ...row, ...detail })
  }
  return details
}

async function runScenario({ origin, storyId, fresh, trace, evidence, readStoredChapter, onPage, browserTimeout = 120000 }) {
  const url = `${origin}/zh/stories/${storyId}`
  const draftPath = `/api/stories/${storyId}/draft`
  const chaptersPath = `/api/stories/${storyId}/chapters`
  const continueStage = '继续当前阶段'
  const continueChapter = '继续写第 1 章'
  const chapterDone = '完成第 1 章'
  let current
  async function open() {
    current = await fresh()
    await current.page.goto(url, { waitUntil: 'domcontentloaded' })
    // This scenario exercises staged writing and the full review panel.
    await button(current.page, '作品菜单').click({ timeout: browserTimeout })
    await current.page.getByRole('menuitem', { name: '专业创作模式', exact: true }).click({ timeout: browserTimeout })
    onPage?.(current.page)
    return current.page
  }
  let page = await open()
  async function cloud(predicate) {
    return until(async () => {
      const { draft } = await api(page, draftPath)
      return draft && predicate(draft) && draft
    }, 'The expected revision did not reach the cloud draft')
  }
  async function pauseAfter(marker, afterCount) {
    if (!marker) {
      await page.waitForFunction(({ storyId, afterCount }) => {
        const draft = JSON.parse(localStorage.getItem('novel-draft:' + storyId) || 'null')
        return draft?.prompt_request_ids?.length >= afterCount
      }, { storyId, afterCount }, { timeout: browserTimeout })
    } else await page.locator('article .prose').getByText(marker, { exact: false }).first().waitFor({ timeout: browserTimeout })
    const stop = button(page, /^(停止|取消生成)$/)
    if (marker || await stop.isVisible()) {
      await stop.click({ timeout: 5000 })
    } else {
      const interruption = trace.findLast(event => event.type === 'chunk' && event.path === '/api/generate/stage' &&
        event.chunk.includes('"type":"error"'))
      assert(interruption, 'The local continuation finished before the test could pause it')
      evidence.localInterruption = interruption.id
    }
    await button(page, continueStage).waitFor()
    return cloud(draft => draft.prompt_request_ids.length >= afterCount && (!marker || draft.content.includes(marker)))
  }
  async function restored(expected) {
    await current.close()
    page = await open()
    const received = await cloud(draft => draft.id === expected.id && draft.revision === expected.revision)
    assert.equal(hash(received.content), hash(expected.content))
    await page.locator('article .prose').getByText(expected.content.trim().split('\n\n')[0].slice(0, 12), { exact: false })
      .first().waitFor({ timeout: 15000 })
    assert.deepEqual(received.instruction_state, expected.instruction_state)
    return received
  }
  async function continueWriting(name, critique = false) {
    const from = trace.length
    await button(page, name).click()
    await button(page, chapterDone).waitFor({timeout:browserTimeout})
    assert.equal(reviewTrace(trace, from).length, 0)
    if (!critique) return
    await page.locator('#critic-toggle-btn').click()
    return confirmReview(page, trace, from, row => row.input.purpose === 'critique')
  }
  const instruction = () => page.locator('#chapter-instruction')
  let { firstDraft: first, localDraft: partial, stagedDraft: staged } = evidence
  if (!staged) {
    await instruction().fill(opening)
    const lengthSelect = page.getByRole('combobox', { name: '章节篇幅' })
    if (await lengthSelect.count()) await lengthSelect.selectOption('short')
    evidence.step = 'pause'
    await button(page, '开始第一章（三阶段）').click()
    first = await pauseAfter(oldTerm, 1)
    evidence.firstDraft = first
    evidence.step = 'restore'
    await restored(first)
    evidence.step = 'pause-local-redirection'
    await instruction().fill(local)
    await button(page, continueStage).click()
    partial = await pauseAfter(null, 2)
    const localId = partial.prompt_request_ids.at(-1)
    assert.equal(partial.instruction_state.unfinishedContinuation, localId)
    assert(partial.instruction_state.ranges[localId].start >= first.content.trimEnd().length)
    evidence.localDraft = partial
    await restored(partial)
    evidence.step = 'resume-local-redirection'
    await continueWriting(continueStage)
    staged = await cloud(draft => !draft.instruction_state.stage && draft.prompt_request_ids.length > partial.prompt_request_ids.length)
    assert(staged.content.startsWith(first.content.trimEnd()))
    assert(staged.instruction_state.ranges[localId].end > partial.instruction_state.ranges[localId].end, 'Paused local scope must extend upon resume')
    assert(!staged.instruction_state.unfinishedContinuation)
    const localRange = staged.instruction_state.ranges[localId]
    assert(!staged.content.slice(localRange.start, localRange.end).includes(oldTerm))
    evidence.stagedDraft = staged
  } else {
    const expected = evidence.completeDraft ?? evidence.redirectedDraft ?? staged
    const existing = await cloud(draft => draft.id === expected.id && draft.revision === expected.revision)
    assert.equal(hash(existing.content), hash(expected.content), 'The production draft advanced after the checkpoint')
  }
  const localId = partial.prompt_request_ids.at(-1)
  const localRange = staged.instruction_state.ranges[localId]
  assert(staged.content.slice(localRange.start, localRange.end).includes('潮汐表'), 'The local redirection never reached the requested table')

  evidence.step = 'through-end-redirection'
  let redirected = evidence.redirectedDraft
  if (!redirected) {
    await instruction().fill(through, { timeout: 235000 })
    await page.getByLabel('此要求持续到本章结束').check()
    await continueWriting(continueChapter)
    redirected = await cloud(draft => draft.prompt_request_ids.length === staged.prompt_request_ids.length + 1)
    evidence.redirectedDraft = redirected
  }
  const throughId = redirected.prompt_request_ids.at(-1)
  assert(redirected.instruction_state.continuationThroughEnd.includes(throughId))
  evidence.step = 'continue-through-end'
  let complete = evidence.completeDraft
  let afterContinuation = evidence.continuedReview
  if (!complete) {
    afterContinuation = await continueWriting(continueChapter,true)
    complete = await cloud(draft => draft.prompt_request_ids.length === redirected.prompt_request_ids.length + 1)
    evidence.completeDraft = complete
    evidence.continuedReview = afterContinuation
  }
  assert(complete.content.trimEnd().endsWith(end), 'Final output missed the exact ending')
  const factFinding = afterContinuation.result.requirementFindings.find(item =>
    item.source === 'continuation' && item.quote.includes('钥匙一直在陆遥手里'))
  if (factFinding?.status === 'unverified') evidence.factReviewIncomplete = factFinding
  else assert.equal(factFinding?.status, 'met', 'The carried direction failed to preserve the established key holder')
  assert.deepEqual(complete.instruction_state.ranges[localId], localRange)
  assert(complete.instruction_state.continuationThroughEnd.includes(throughId))
  const effectiveThrough = afterContinuation.result.requirementFindings.find(item =>
    item.source === 'continuation' && item.quote.includes(end))
  assert.deepEqual(effectiveThrough?.range, { start: redirected.instruction_state.ranges[throughId].start, end: complete.content.trim().length })
  evidence.completeDraft = complete
  evidence.draftPrompts = await readPromptHistory(page, storyId, complete)

  evidence.step = 'block-near-synonym'
  const correct = complete.content.trimEnd()
  const bad = correct.slice(0, -end.length) + near
  await button(page, '直接编辑草稿').click()
  await page.getByRole('textbox', { name: '编辑未提交章节草稿' }).fill(bad)
  await button(page, '完成编辑 · 请重新质检').click()
  const from = trace.length
  await button(page, chapterDone).click()
  const blocked = await confirmReview(page, trace, from, row => row.input.purpose === 'save' && row.input.text === bad)
  assert.notEqual(blocked.result.saveReviewReady, true)
  assert(blocked.result.requirementFindings.some(item => item.status === 'unmet' && item.quote.includes(end)))
  assert.equal((await api(page, chaptersPath)).chapters.length, 0)
  const badDraft = await cloud(draft => draft.content.trim() === bad)
  const attempt = await page.request.post(new URL(`/api/stories/${storyId}/commit`, url).href, { data: {
    segmentId: badDraft.id, sequence: badDraft.sequence, content: badDraft.content, prompt: badDraft.prompt,
    prompt_request_ids: badDraft.prompt_request_ids, instruction_state: badDraft.instruction_state, cloudRevision: badDraft.revision,
  } })
  assert.equal(attempt.status(), 409)
  const rejection = await attempt.json()
  assert.equal(rejection.error, 'REVIEW_REQUIRED')
  evidence.blocked = { ...blocked, commitRejection: rejection.error }

  evidence.step = 'explicit-revision'
  await page.locator('#revision-instruction').fill(revision)
  const reviewFrom = trace.length
  await button(page, '修订整章').click()
  const preview = page.getByRole('region', { name: '整章修订预览' })
  await preview.waitFor({ timeout: browserTimeout })
  const legacyReview = preview.getByRole('button', { name: '评审修订稿' })
  if (await legacyReview.isVisible()) await legacyReview.click()
  const reviewed = await confirmReview(page, trace, reviewFrom, row => row.input.revisionScope === 'chapter')
  assert.equal(reviewed.result.reviewStatus, 'complete')
  assert.equal(reviewed.result.requestAdherence?.followed, true)
  assert.equal(reviewed.input.text, correct, 'Explicit repair must only change the last sentence')
  await preview.getByRole('button', { name: /^(采纳修订|替换选中内容)$/ }).click()
  await cloud(draft => draft.content.trim() === correct && draft.instruction_state.revisions?.length)
  evidence.revised = reviewed

  evidence.step = 'normal-save'
  const saveFrom = trace.length
  await button(page, chapterDone).click()
  const approved = await confirmReview(page, trace, saveFrom, row => row.input.purpose === 'save' && row.input.text === correct)
  assert.equal(approved.result.saveReviewReady, true)
  const saved = await until(async () => (await api(page, chaptersPath)).chapters[0], 'Passed chapter was not saved')
  assert.equal(saved.id, first.id)
  assert.equal(saved.review_status, 'passed')
  assert.equal(hash(saved.content), hash(correct))
  evidence.approved = approved

  evidence.step = 'reopen'
  await current.close()
  page = await open()
  await verifySavedChapter(page, evidence, storyId, readStoredChapter, saved)
  await current.close()
  return evidence
}

async function verifySavedChapter(page, evidence, storyId, readStoredChapter, saved) {
  const { completeDraft, localDraft, approved } = evidence
  const chapterPath = '/api/stories/' + storyId + '/chapters'
  const readback = (await api(page, chapterPath)).chapters.find(chapter => chapter.id === completeDraft.id)
  assert(readback, 'The reviewed chapter was not returned after reopening')
  if (saved) assert.deepEqual(readback, saved)
  assert.equal(readback.review_status, 'passed')
  assert.equal(hash(readback.content), hash(approved.input.text.trim()))
  await page.locator('article .prose').getByText(end, { exact: false }).first().waitFor()
  await button(page, '生成提示词').click()
  await page.getByRole('dialog', { name: '生成提示词' }).getByRole('combobox', { name: '生成记录', exact: true }).waitFor()
  evidence.savedPrompts = await readPromptHistory(page, storyId, completeDraft, true)
  assert.deepEqual(evidence.savedPrompts, evidence.draftPrompts)
  const localId = localDraft.prompt_request_ids.at(-1)
  const throughId = completeDraft.instruction_state.continuationThroughEnd[0]
  const localPrompt = evidence.savedPrompts.find(row => row.request_id === localId)
  const throughPrompt = evidence.savedPrompts.find(row => row.request_id === throughId)
  assert.equal(localPrompt.scope_start, completeDraft.instruction_state.ranges[localId].start)
  assert.equal(throughPrompt.scope_start, completeDraft.instruction_state.ranges[throughId].start)
  const stored = await readStoredChapter(page, storyId, readback.id)
  assert.equal(stored.id, readback.id)
  assert.deepEqual(stored.prompt_request_ids, completeDraft.prompt_request_ids)
  assert.deepEqual(stored.instruction_state, approved.input.instructionState, 'The saved instruction ranges differ from the reviewed ranges')
  evidence.storedInstructionState = stored.instruction_state
  evidence.saved = { id: readback.id, sha256: hash(readback.content), reviewStatus: readback.review_status }
  evidence.step = 'complete'
}

module.exports = { until, button, api, readPromptHistory, reviewTrace, verifySavedChapter, end, fact, fixture, instrument, local, near, oldTerm, opening, premise, revision, runScenario, through }
