const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { once } = require('node:events')
const { chromium } = require('playwright')
const postcss = require('postcss')
const tailwindcss = require('tailwindcss')
const { bundleReader } = require('../scripts/writing/browser-fixture.cjs')
const { createWritingDb } = require('../scripts/writing/local-db.cjs')
const { createHarness, createSandbox, draftId, storyId, owner } = require('../scripts/writing/sandbox.cjs')

const prior = '上一节记录已交接。'
const original = '草稿中原有的正文。'
const partial = '浏览器收到的新正文。'
const unseen = '连接断开后生成的正文。'
const continuation = '人工接写后新增的正文。'
const authorRevision = '作者删掉了断流前收到的半句。'
const checkpointOnly = process.env.DRAFT_CHECKPOINT_REGRESSION === '1'
const backgroundOnly = process.env.GENERATION_BACKGROUND_REGRESSION === '1'
const checkpointLine = index => `第${index}次抵达的正文。`
const draftKey = `novel-draft:${storyId}`
const attemptKey = `novel-generation-attempt:${storyId}`
const draftButton = /^(重试本章|接着写本章|继续写第 \d+ 章|继续当前阶段)$/
const plan = { chapter: 1, objective: '核对登记后交接', beats: ['检查回执'], requiredPayoffs: [] }

async function exercise(browser, bundle, css, mode, beforeProse, { history = false, continuous = false, forceTermination = false, authorEdit = false, reopen = false, background } = {}) {
  const local = await createWritingDb()
  const { readGenerationDiagnostics } = require('./load-ts.cjs')('src/lib/read-generation-diagnostics.ts', {
    '@/lib/supabase-admin': { getSupabaseAdmin: () => local.admin },
    '@/lib/admin-auth': { isAdminUser: user => user?.id === 'fixture-admin' },
  })
  const readDiagnostics = requestId => readGenerationDiagnostics({ id: 'fixture-admin' }, requestId)
  const staged = mode === 'stage'
  const sandbox = createSandbox({
    premise: '港口的夜班记录需要交接。',
    previous: !staged ? prior : undefined,
    settings: staged ? {} : { creationMode: 'advanced' },
    plan,
  })
  const proceeds = Promise.withResolvers()
  const providerStarted = Promise.withResolvers()
  const rejected = Promise.withResolvers()
  const firstEmptyStatus = Promise.withResolvers()
  const firstResponseDrained = Promise.withResolvers()
  const checkedAfterBackground = Promise.withResolvers()
  const delayReservation = !history && mode === 'continuation' && beforeProse
  const attemptChecks = []
  const captures = []
  const submissions = []
  const reports = []
  const timings = new Map()
  let reviews = 0
  let statusFails = false
  let failReports = false
  let holdFirstResponse = false
  let cutPartial
  let cloudDraft = null
  const phase = page => page.locator('[data-generation-notice]')
  const run = createHarness(async (_url, init, row) => {
    const { model } = JSON.parse(init.body)
    assert.ok(row.step === 'write' || row.step === 'stage', row.step)
    const first = row.requestId === submissions[0]
    const body = new ReadableStream({
      async start(controller) {
        const send = choice => controller.enqueue(new TextEncoder().encode(
          `data: ${JSON.stringify({ model, choices: [{ index: 0, ...choice }] })}\n\n`))
        if (first) providerStarted.resolve()
        if (first && beforeProse) await proceeds.promise
        send({ delta: { content: first ? partial : continuation }, finish_reason: null })
        if (first && continuous) {
          for (let index = 1; index <= 100; index++) {
            await new Promise(resolve => setTimeout(resolve, 100))
            send({ delta: { content: checkpointLine(index) }, finish_reason: null })
          }
        }
        if (first) await proceeds.promise
        if (first) send({ delta: { content: unseen }, finish_reason: null })
        send({ delta: {}, finish_reason: 'stop' })
        controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'))
        controller.close()
      },
    })
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  })
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`)
    const json = (data, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    try {
      if (url.pathname === '/bundle.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(bundle); return }
      if (url.pathname === '/styles.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); res.end(css); return }
      let raw = ''
      for await (const chunk of req) raw += chunk
      const input = raw ? JSON.parse(raw) : null
      if (url.pathname.endsWith('/generation-status') && statusFails) return json({ error: 'GENERATION_STATUS_UNAVAILABLE' }, 503)
      if (url.pathname.endsWith('/generation-events') && failReports) return json({ error: 'DIAGNOSTICS_UNAVAILABLE' }, 503)
      if (history && (url.pathname.endsWith('/generation-history') || url.pathname.endsWith('/draft'))) {
        const route = url.pathname.endsWith('/draft') ? (input ? 'writeDraft':'draft') : input ? 'restore':'history'
        const response = await run(route,sandbox,input,{url:url.href,headers:req.headers})
        const body=await response.json()
        cloudDraft=await run.action('getCloudDraft',sandbox,[storyId])
        if (response.status>=500) console.warn('history fixture',route,response.status,body.error)
        return json(body,response.status)
      }
      const route = url.pathname === '/api/generate' ? 'generate' : url.pathname === '/api/generate/stage' ? 'stage'
        : url.pathname.endsWith('/generation-status') ? 'generationStatus' : url.pathname.endsWith('/generation-events') ? 'generationEvent' : null
      if (route) {
        const generation = route === 'generate' || route === 'stage'
        if (generation) submissions.push(input.requestId)
        const first = generation && submissions.length === 1
        const options = { captures, url: url.href, headers: req.headers }
        const response = await run(route, sandbox, input, options)
        if (route === 'generationStatus' && url.searchParams.has('requestId') && !url.searchParams.has('includeOutput')) {
          const status = await response.clone().json()
          attemptChecks.push({ ms: performance.now(), active: Boolean(status.active) })
          if (delayReservation && !submissions.length && !status.active && !status.attempt) firstEmptyStatus.resolve()
          if (background && url.searchParams.get('requestId') === submissions[0]) checkedAfterBackground.resolve(status)
        }
        if (route === 'generationEvent') {
          reports.push(input.event)
          if(input.timing) timings.set(input.requestId,input.timing)
        }
        if (generation && response.status === 409) rejected.resolve(await response.clone().json())
        if (first && !beforeProse) cutPartial = () => res.destroy()
        if (!res.destroyed) res.writeHead(response.status, Object.fromEntries(response.headers))
        for await (const chunk of response.body ?? []) {
          if (!res.destroyed && !(first && holdFirstResponse)) res.write(chunk)
        }
        if (!res.destroyed && !(first && holdFirstResponse)) res.end()
        if (first) firstResponseDrained.resolve()
        return
      }
      if (url.pathname === '/api/evaluate') {
        reviews++
        return json({ reviewStatus: 'complete', final_score: 90, base_score: 100, evaluations: [], needsRevision: false, saveReviewReady: true })
      }
      if (url.pathname === '/api/memory') return json({ status: 'complete' })
      if (url.pathname.endsWith('/chapter-plan')) return json({ plan })
      if (url.pathname.endsWith('/getCloudDraft')) return json(cloudDraft)
      if (url.pathname.endsWith('/draft') && req.method === 'PUT') {
        const value = input
        if (cloudDraft && (value.id !== cloudDraft.id || value.cloudRevision !== cloudDraft.revision)) {
          return json({ success: false, conflict: true, serverDraft: cloudDraft }, 409)
        }
        if (!cloudDraft && value.cloudRevision > 0) return json({ success: false, conflict: false, missing: true }, 503)
        cloudDraft = { id: value.id, sequence: value.sequence, prompt: value.prompt, content: value.content,
          prompt_request_ids: value.prompt_request_ids, instruction_state: value.instruction_state,
          revision: (cloudDraft?.revision ?? 0) + 1, device_id: value.deviceId }
        return json({ success: true, revision: cloudDraft.revision })
      }
      if (url.pathname.startsWith('/api/')) return json({})
      const props = { storyId, title: '生成状态验收', premise: sandbox.story.premise,
        initialSegments: sandbox.segments, initialChapterCount: sandbox.segments.length,
        initialLatestSequence: sandbox.segments.length, initialCloudDraft: cloudDraft, advanced: !staged }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/styles.css"><div id="root"></div><script id="reader-state" type="application/json">${JSON.stringify(props)}</script><script src="/bundle.js"></script>`)
    } catch (error) {
      console.error('Generation status fixture', error)
      if (res.headersSent) res.destroy()
      else json({ error: 'FIXTURE_FAILURE' }, 500)
    }
  })
  let context, other
  try {
    await local.seed(sandbox.story)
    sandbox.client = local.client
    sandbox.admin = local.admin
    if (!staged) {
      await local.db.query('update public.stories set last_memory_sequence = 1 where id = $1', [storyId])
      await local.db.query('insert into public.story_segments(id, story_id, sequence, content, model, prompt_used) values ($1,$2,1,$3,$4,$5)',
        [sandbox.segments[0].id, storyId, prior, 'fixture', ''])
    }
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = `http://127.0.0.1:${server.address().port}`
    const processSession = forceTermination ? await browser.newBrowserCDPSession() : null
    const initialProcesses = processSession ? (await processSession.send('SystemInfo.getProcessInfo')).processInfo : []
    context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    if (mode !== 'next') {
      const content = staged ? `${prior}\n\n${original}` : original
      const instruction_state = staged ? { stage: { number: 2, offset: prior.length + 2 } } : {}
      await context.addInitScript(({ key, seed }) => {
        if (!sessionStorage.getItem('seeded') && !localStorage.getItem(key)) {
          localStorage.setItem(key, JSON.stringify(seed))
          sessionStorage.setItem('seeded', '1')
        }
      }, { key: draftKey, seed: { id: draftId, sequence: staged ? 1 : 2, prompt: '', content, instruction_state,
        prompt_request_ids: [], localDirty: true, cloudRevision: 0, deviceId: 'fixture' } })
    }
    let page = await context.newPage()
    const initial = mode === 'next' ? page.getByRole('button', { name: '创作第 2 章' }) : page.getByRole('button', { name: draftButton }).last()
    await page.goto(origin)
    let detachedRequest
    if (beforeProse) {
      await page.route('**/api/generate**', async route => {
        const req = route.request()
        if (delayReservation) {
          await route.abort('internetdisconnected')
          await firstEmptyStatus.promise
        }
        detachedRequest = fetch(req.url(), {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: req.postData(),
        }).then(response => response.text())
        if (!delayReservation) await route.abort('internetdisconnected')
      }, { times: 1 })
    }
    const compete = !history && mode === 'next' && beforeProse
    let second
    if (compete) {
      other = await browser.newContext({ viewport: { width: 390, height: 844 } })
      await other.grantPermissions(['clipboard-read', 'clipboard-write'])
      second = await other.newPage()
      await second.goto(origin)
      await second.getByRole('button', { name: '创作第 2 章' }).waitFor()
      await second.waitForFunction(() => !document.querySelector('#writing-actions button')?.disabled)
    }
    await initial.click()
    await providerStarted.promise
    if (history) {
      if (!beforeProse) {
        await page.locator('article').getByText(partial, { exact: false }).waitFor()
        await page.locator('[data-draft-checkpoint]').getByText(/云端已同步$/).waitFor({timeout:8000})
      }
      if (beforeProse && mode === 'continuation') {
        const response = await run('writeDraft',sandbox,{id:draftId,sequence:2,prompt:'',content:history==='edit'?authorRevision:original,deviceId:'a',cloudRevision:cloudDraft?.revision??0,prompt_request_ids:[]})
        assert.equal(response.status,200)
        cloudDraft=await run.action('getCloudDraft',sandbox,[storyId])
      }
      await page.close()
      proceeds.resolve()
      await detachedRequest
      await firstResponseDrained.promise
      const id = submissions[0]
      const read = await run('generationStatus', sandbox, undefined, { url: origin + '/generation-status?includeOutput=1&requestId=' + id })
      assert.deepEqual(await read.json(), { content: partial + unseen, complete: true })
      const device = await browser.newContext({ viewport: { width: staged ? 1280 : 390, height: 844 } })
      try {
        const fresh = await device.newPage()
        fresh.setDefaultTimeout(6000)
        await device.grantPermissions(['clipboard-read','clipboard-write'])
        await fresh.goto(origin)
        assert.equal(await fresh.evaluate(key => sessionStorage.getItem(key), attemptKey), null)
        await fresh.getByRole('button', { name: '最近生成正文' }).click({timeout:3000})
        const dialog = fresh.getByRole('dialog')
        await dialog.getByRole('button', {name:'预览正文'}).click()
        assert.equal(await dialog.locator('textarea').first().inputValue(),partial+unseen)
        const box=await dialog.boundingBox()
        assert.ok(box.x>=0 && box.x+box.width<=fresh.viewportSize().width+1)
        await dialog.getByRole('button',{name:'复制正文'}).click()
        await dialog.getByText('已复制',{exact:true}).waitFor()
        assert.equal(await fresh.evaluate(()=>navigator.clipboard.readText()),partial+unseen)
        const confirm=dialog.getByRole('button',{name:history==='edit'?'保留手改并确认追加':'确认恢复到草稿'})
        await confirm.waitFor()
        if(history==='race'||history==='expiry'){
          if(history==='race')await local.db.query("update story_drafts set content=$1,revision=revision+1 where story_id=$2",[authorRevision,storyId])
          else await local.db.query("update generation_outputs set updated_at=now()-interval '7 days' where request_id=$1",[id])
          await confirm.click()
          await dialog.getByText(/请先完成当前操作/).waitFor()
          assert.equal(cloudDraft?.content,history==='race'?authorRevision:undefined)
          console.log('PASS: history',history)
          return
        }
        await confirm.click()
        await fresh.locator('article').getByText(unseen,{exact:false}).waitFor({timeout:5000})
        await fresh.reload()
        await fresh.locator('article').getByText(unseen,{exact:false}).waitFor()
        if(history==='edit')assert.equal(cloudDraft.content,authorRevision+partial+unseen)
        await fresh.waitForFunction(({key,text})=>JSON.parse(localStorage.getItem(key))?.content===text,{key:draftKey,text:cloudDraft.content})
        assert.equal((await local.db.query('select count(*)::int n from story_segments')).rows[0].n,staged?0:1)
        assert.equal(cloudDraft.content.split(partial).length,2)
        assert.deepEqual(cloudDraft.prompt_request_ids,[id])
        if(staged) assert.equal(cloudDraft.instruction_state.stage.number,3)
        assert.equal(submissions.length,1)
        assert.equal(reviews,0)
        assert.equal((await readDiagnostics(id)).credits,-1)
        await fresh.getByRole('button', {name:'最近生成正文'}).click()
        await dialog.getByRole('button', {name:'预览正文'}).click()
        await dialog.getByText(/无法安全合并/).waitFor()
        assert.equal(await dialog.getByRole('button',{name:'确认恢复到草稿'}).count(),0)
        if(mode==='next'){
          // Seed a saved chapter separately. Recovery itself never commits.
          const saved={id:cloudDraft.id,sequence:2,content:cloudDraft.content,story_id:storyId}
          await local.db.query("insert into story_segments(id,story_id,sequence,content,model,prompt_used,prompt_request_ids) values($1,$2,2,$3,'fixture','',array[$4::uuid])",[saved.id,storyId,saved.content,id])
          await local.db.query('delete from story_drafts where story_id=$1',[storyId])
          sandbox.segments.push(saved)
          cloudDraft=null
          const reader=await device.newPage()
          await reader.goto(origin)
          await reader.locator('#chapter-select').selectOption(sandbox.segments[0].id)
          await reader.getByRole('button',{name:'最近生成正文'}).click()
          await reader.getByRole('button',{name:'查看已保存章节 2'}).click()
          assert.equal(await reader.locator('#chapter-select').inputValue(),saved.id)
          await reader.locator('article').getByText(unseen,{exact:false}).waitFor()
        }
        console.log('PASS: history',mode,beforeProse,history)
      } finally { await device.close() }
      return
    }
    if (background) {
      const article = page.locator('article')
      await article.getByText(partial, { exact: false }).waitFor()
      const cdp = await context.newCDPSession(page)
      const setHidden = hidden => page.evaluate(value => {
        // A headless test cannot switch the phone's foreground app. Drive its visibility event explicitly.
        Object.defineProperty(document, 'hidden', { configurable: true, value })
        document.dispatchEvent(new Event('visibilitychange'))
      }, hidden)
      await setHidden(true)
      await cdp.send('Page.setWebLifecycleState', { state: 'frozen' })
      holdFirstResponse = background !== 'healthy'
      if (background === 'stalled') {
        proceeds.resolve()
        await firstResponseDrained.promise
        assert.equal((await readDiagnostics(submissions[0])).ledger.status, 'succeeded')
      }
      await cdp.send('Page.setWebLifecycleState', { state: 'active' })
      const resumedAt = performance.now()
      await setHidden(false)
      if (background !== 'stalled') {
        let timer
        try {
          const status = await Promise.race([checkedAfterBackground.promise, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('No generation status check after returning to the foreground')), 8000)
          })])
          assert.equal(status.active?.id, submissions[0])
        } finally { clearTimeout(timer) }
      }
      if (holdFirstResponse) {
        proceeds.resolve()
        await article.getByText(unseen, { exact: false }).waitFor({ timeout: 8000 })
        await phase(page).getByText('已将取回的正文补回草稿。').waitFor()
        assert.equal(reviews, 0)
      } else {
        proceeds.resolve()
        await article.getByText(unseen, { exact: false }).waitFor({ timeout: 8000 })
        assert.equal(reviews, 0)
        await page.waitForFunction(key => sessionStorage.getItem(key) === null, attemptKey)
      }
      assert.equal(submissions.length, 1)
      const diagnostic = await readDiagnostics(submissions[0])
      assert.equal(diagnostic.credits, -1)
      assert.equal(diagnostic.events.some(row => row.event === 'browser_disconnected' || row.event === 'browser_left'), false)
      console.log(`PASS: ${mode}, foreground return with a ${background} connection (${Math.round(performance.now() - resumedAt)} ms)`)
      return
    }
    if (!beforeProse) {
      await page.locator('article').getByText(partial, { exact: false }).waitFor()
      if (continuous) {
        await page.locator('article').getByText(checkpointLine(45), { exact: false }).waitFor()
        const localDraft = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), draftKey)
        assert.ok(localDraft?.content.includes(checkpointLine(20)), 'Local checkpoint must advance during the stream')
        assert.ok(cloudDraft?.content.includes(checkpointLine(10)), 'Cloud checkpoint must advance during the stream')
        assert.deepEqual(cloudDraft.prompt_request_ids, [submissions[0]])
        if (forceTermination) {
          cloudDraft = { ...cloudDraft, revision: cloudDraft.revision + 1, device_id: 'second-device',
            content: cloudDraft.content + '另一台设备已编辑。' }
          await page.locator('[data-draft-checkpoint]').getByText(/云端版本待确认/).waitFor()
          await page.locator('article').getByText(checkpointLine(78), { exact: false }).waitFor()
          const afterConflict = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), draftKey)
          assert.ok(afterConflict?.content.includes(checkpointLine(65)), 'Device checkpoints must continue during a cloud conflict')
          const { processInfo } = await processSession.send('SystemInfo.getProcessInfo')
          const renderers = processInfo.filter(process => process.type === 'renderer' &&
            !initialProcesses.some(initial => initial.id === process.id))
          assert.equal(renderers.length, 1, 'The isolated test browser must have exactly one new renderer')
          const crashed = page.waitForEvent('crash', { timeout: 8000 })
          process.kill(renderers[0].id, 'SIGKILL')
          await crashed
          const restored = await context.newPage()
          await restored.goto(origin)
          await restored.getByRole('button', { name: '稍后选择' }).click({ timeout: 8000 })
          await restored.locator('article').getByText(checkpointLine(65), { exact: false }).waitFor({ timeout: 8000 })
          await restored.locator('[data-generation-notice=active]').waitFor({ timeout: 8000 })

          other = await browser.newContext({ viewport: { width: 390, height: 844 } })
          const fromCloud = await other.newPage()
          await fromCloud.goto(origin)
          await fromCloud.locator('article').getByText(checkpointLine(10), { exact: false }).waitFor()
          assert.equal(await fromCloud.locator('article').getByText(checkpointLine(45), { exact: false }).count(), 0)
          proceeds.resolve()
          await restored.locator('[data-generation-notice=active]').waitFor({ state: 'hidden', timeout: 20_000 })
          assert.equal((await readDiagnostics(submissions[0])).credits, -1)
          console.log('PASS: stage, renderer crash, device and cloud checkpoint recovery')
          return
        }
      }
      failReports = mode === 'continuation'
      statusFails = mode === 'continuation'
      cutPartial()
    }
    const firstId = submissions[0]
    if (continuous) {
      await page.locator('[data-draft-checkpoint]').getByText(/云端已同步$/).waitFor({ timeout: 2500 })
      assert.ok(cloudDraft.content.includes(checkpointLine(45)), 'An interrupted stream must flush its final visible text immediately')
      assert.equal(cloudDraft.content.split(partial).length, 2)
      assert.deepEqual(cloudDraft.prompt_request_ids, [firstId])
    }
    if (second) {
      await second.getByRole('button', { name: '创作第 2 章' }).click()
      const { requestId, error } = await rejected.promise
      assert.equal(error, 'GENERATION_IN_PROGRESS')
      assert.notEqual(requestId, firstId)
      await phase(second).getByText(requestId).waitFor()
      await phase(second).getByRole('button', { name: '复制排查编号' }).click()
      assert.equal(await second.evaluate(() => navigator.clipboard.readText()), requestId)
      const diagnostic = await readDiagnostics(requestId)
      assert.equal(diagnostic.unavailable, false)
      assert.equal(diagnostic.ledger, null)
      assert.equal(diagnostic.credits, 0)
      assert.equal(await readGenerationDiagnostics({ id: owner }, requestId), null)
      const rejectedRows = diagnostic.events
      assert.ok(rejectedRows.some(row => row.event === 'preflight_rejected' && row.code === 'GENERATION_IN_PROGRESS' && row.http_status === 409))
      assert.equal((await local.db.query('select count(*)::integer as n from public.credit_transactions where request_id=$1', [requestId])).rows[0].n, 0)
      assert.equal(captures.filter(row => row.requestId === requestId).length, 0)
    }

    if (statusFails) {
      await phase(page).getByText('暂时无法确认上一笔状态。', { exact: true }).waitFor()
      assert.equal(await page.locator('#writing-actions button').isDisabled(), true)
      statusFails = false
      failReports = false
      await phase(page).getByRole('button', { name: '重新查询' }).click()
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
    }
    await page.locator('[data-generation-notice=active]').waitFor()
    if (delayReservation) {
      const [first, second] = attemptChecks
      assert.equal(first.active, false)
      assert.equal(second.active, true)
      assert.ok(second.ms - first.ms >= 2900)
      await page.evaluate(() => window.dispatchEvent(new Event('online')))
    }
    if (compete) {
      await phase(page).getByRole('button', { name: '复制排查编号' }).click()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), firstId)
    }
    await page.evaluate(() => window.scrollTo(0, 0))
    const box = await phase(page).boundingBox()
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844)
    assert.equal(await phase(page).getByText('已收到的正文已保留。', { exact: true }).count(), beforeProse ? 0 : 1)
    assert.match(await page.evaluate(key => sessionStorage.getItem(key), attemptKey), new RegExp(firstId))
    assert.equal(await page.locator('#writing-actions button').isDisabled(), true)
    assert.equal(reviews, 0)
    const count = submissions.length
    await page.reload()
    await page.locator('[data-generation-notice=active]').waitFor()
    await phase(page).getByText(firstId).waitFor()
    if (!beforeProse) await page.locator('article').getByText(partial, { exact: false }).waitFor()
    assert.equal(await page.locator('#writing-actions button').isDisabled(), true)
    assert.equal(submissions.length, count)
    assert.equal(reviews, 0)
    if (continuous) {
      // The provider has not finished, and the dropped HTTP stream cannot deliver these chunks.
      await page.locator('article').getByText(checkpointLine(65), { exact: false }).waitFor({ timeout: 12_000 })
      assert.equal((await readDiagnostics(firstId)).ledger.status, 'running')
      assert.equal(await page.locator('#writing-actions button').isDisabled(), true)
    }
    if (authorEdit) {
      await page.getByRole('button', { name: '直接编辑草稿' }).click()
      await page.getByRole('textbox', { name: '编辑未提交章节草稿' }).fill(original + authorRevision)
      await page.getByRole('button', { name: '完成编辑 · 请重新质检' }).click()
    }
    if (reopen) {
      await page.close()
      page = await context.newPage()
      await page.goto(origin)
      await page.locator('[data-generation-notice=active]').getByText(firstId).waitFor()
    }

    const retryFinalRead = mode === 'next' && !beforeProse && !reopen
    let finalReadFailed = false
    if (retryFinalRead) {
      await page.route('**/generation-status?*includeOutput=1', async route => {
        const response = await route.fetch()
        if (!finalReadFailed && response.ok() && (await response.json()).complete) {
          finalReadFailed = true
          await route.fulfill({ status: 503, json: { error: 'GENERATION_OUTPUT_UNAVAILABLE' } })
        } else await route.fulfill({ response })
      })
    }

    proceeds.resolve()
    await detachedRequest
    await page.locator('[data-generation-notice=ready]').getByText(authorEdit ? /当前草稿与本次生成的版本不一致/ : /已将取回的正文补回草稿/).waitFor({ timeout: 8000 })
    if (retryFinalRead) assert.equal(finalReadFailed, true)
    assert.equal(submissions.length, count)
    assert.equal(reviews, 0)
    const diagnostic = await readDiagnostics(firstId)
    assert.equal(diagnostic.unavailable, false)
    assert.equal(diagnostic.ledger.status, 'succeeded')
    assert.equal(diagnostic.credits, -1)
    const timing=timings.get(firstId)
    if (!beforeProse && !statusFails && !failReports && timing) {
      assert.ok(timing.headers<=timing.prose && timing.prose<=timing.render && timing.render<=timing.end,JSON.stringify(timing))
      console.log('Browser offsets',mode,timing)
    }
    const events = diagnostic.events
    for (const name of ['server_received', 'first_prose', 'model_end', 'settlement', 'browser_disconnected']) {
      assert.ok(events.some(row => row.event === name), JSON.stringify({ mode, beforeProse, name, events, reports }))
    }
    assert.equal(events.find(row => row.event === 'model_end').outcome, 'finish:stop')
    assert.equal(events.find(row => row.event === 'settlement').outcome, 'succeeded')
    assert.ok(events.find(row => row.event === 'first_prose').elapsed_ms >= 0)
    assert.equal(events.some(row => row.event === 'browser_finished'), false)
    const article = page.locator('article')
    if (authorEdit) {
      await article.getByText(authorRevision, { exact: false }).waitFor()
      assert.equal(await article.getByText(unseen, { exact: false }).count(), 0)
    } else {
      await article.getByText(unseen, { exact: false }).waitFor()
      assert.equal(await article.getByText(partial, { exact: false }).count(), 1)
      await page.waitForFunction(({ key, text }) => JSON.parse(localStorage.getItem(key))?.content.includes(text), { key: draftKey, text: unseen })
      await page.locator('[data-draft-checkpoint]').getByText(/云端已同步$/).waitFor()
      assert.equal(cloudDraft.content.split(unseen).length, 2)
      assert.deepEqual(cloudDraft.prompt_request_ids, [firstId])
      if (staged) assert.deepEqual(cloudDraft.instruction_state.stage, { number: 3, offset: cloudDraft.content.length })
    }
    const recovered = phase(page).getByRole('textbox', { name: /本次生成正文/ })
    if (!authorEdit) await phase(page).getByRole('button', { name: '查看本次生成正文' }).click()
    await recovered.waitFor({ timeout: 6000 })
    const output = await recovered.inputValue()
    assert.ok(output.startsWith(partial) && output.endsWith(unseen), output)
    await page.reload()
    if (!authorEdit) {
      await phase(page).getByText('已将取回的正文补回草稿。').waitFor()
      await phase(page).getByRole('button', { name: '查看本次生成正文' }).click()
    }
    await recovered.waitFor({ timeout: 6000 })
    assert.equal(await recovered.inputValue(), output)
    await phase(page).getByRole('button', { name: '复制正文' }).click()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), output)
    assert.equal(await article.getByText(unseen, { exact: false }).count(), authorEdit ? 0 : 1)
    assert.equal(submissions.length, count)
    assert.equal(reviews, 0)
    await page.locator('#writing-actions').getByRole('button').click()
    await page.getByText(continuation, { exact: false }).first().waitFor()
    assert.equal(reviews, 0)
    await page.waitForFunction(key => sessionStorage.getItem(key) === null, attemptKey)
    assert.ok(submissions.length > count)
    const completed = await readDiagnostics(submissions.at(-1))
    assert.ok(completed.events.some(row => row.event === 'browser_finished'))
    console.log(`PASS: ${mode}, disconnect ${beforeProse ? 'before the response' : 'after prose'}, ${authorEdit ? 'preserved author edits' : 'restored draft'}, ${reopen ? 'new tab' : 'reload'}, settlement and manual continuation`)
  } finally {
    proceeds.resolve()
    await other?.close()
    await context?.close()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await local.db.close()
  }
}

;(async () => {
  process.env.OPENCODE_GO_API_KEY ||= 'fixture'
  const [bundle, css] = await Promise.all([
    bundleReader(),
    postcss([tailwindcss()]).process('@tailwind base; @tailwind utilities;', { from: undefined }).then(result => result.css),
  ])
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
  const _newContext = browser.newContext.bind(browser)
  browser.newContext = async (opts) => {
    const ctx = await _newContext(opts)
    await ctx.addInitScript(() => localStorage.setItem('novel_reader_mode', 'professional'))
    return ctx
  }
  try {
    if (!backgroundOnly && !checkpointOnly) {
      for(const mode of ['next','continuation','stage']) await exercise(browser,bundle,css,mode,mode==='next',{history:true})
      for(const history of ['original','edit','race','expiry']) await exercise(browser,bundle,css,history==='expiry'?'next':'continuation',true,{history})
      if(process.env.HISTORY_ONLY) return
    }
    if (backgroundOnly || !checkpointOnly) {
      await exercise(browser, bundle, css, 'continuation', false, { background: 'stalled' })
      await exercise(browser, bundle, css, 'continuation', false, { background: 'delayed' })
      await exercise(browser, bundle, css, 'stage', false, { background: 'stalled' })
      await exercise(browser, bundle, css, 'next', false, { background: 'healthy' })
    }
    if (backgroundOnly) return
    if (!checkpointOnly) {
      for (const mode of ['next', 'continuation', 'stage']) {
        for (const beforeProse of [true, false]) await exercise(browser, bundle, css, mode, beforeProse)
      }
      await exercise(browser, bundle, css, 'continuation', false, { authorEdit: true })
      await exercise(browser, bundle, css, 'next', false, { reopen: true })
    }
    await exercise(browser, bundle, css, 'continuation', false, { continuous: true })
  } finally {
    await browser.close()
  }
  const crashBrowser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
  const _crashNewContext = crashBrowser.newContext.bind(crashBrowser)
  crashBrowser.newContext = async (opts) => {
    const ctx = await _crashNewContext(opts)
    await ctx.addInitScript(() => localStorage.setItem('novel_reader_mode', 'professional'))
    return ctx
  }
  try {
    await exercise(crashBrowser, bundle, css, 'stage', false, { continuous: true, forceTermination: true })
  } finally {
    await crashBrowser.close()
  }
})().catch(error => { console.error(error); process.exitCode = 1 })
