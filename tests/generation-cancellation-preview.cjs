// Run with an isolated, migrated Supabase stack and a locally built Web app.
// The status file is the JSON output of the local Supabase CLI.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { execFileSync, spawn } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')
const { createServerClient } = require('@supabase/ssr')
const { createClient } = require('@supabase/supabase-js')
const { chromium } = require('playwright')
const { defaultSerialState } = require('./load-ts.cjs')('src/lib/serial-continuity.ts')

const [statusFile, container, baseline] = process.argv.slice(2)
assert.match(container ?? '', /^supabase_db_.*(preview|local|test)/)
const stack = JSON.parse(fs.readFileSync(statusFile, 'utf8').trim().split('\n').at(-1))
assert.match(stack.API_URL, /^http:\/\/127\.0\.0\.1:/)
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-cancel-fixture-'))
const url = 'http://127.0.0.1:3481'
const baselineUrl = 'http://127.0.0.1:3482'
const providerLog = path.join(folder, 'provider.ndjson')
const prose = '合成验收正文。顾岚在渡口核对了登记册。'
const sql = statement => execFileSync('docker', ['exec', '-i', container, 'psql', '-XqAt', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'],
  { input: statement, encoding: 'utf8' }).trim()
const quote = value => "'" + value.replaceAll("'", "''") + "'"
const setMode = value => fs.writeFileSync(path.join(folder, 'mode'), value)
const providerEvents = () => fs.existsSync(providerLog) ? fs.readFileSync(providerLog, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []
const supabase = createClient(stack.API_URL, stack.SERVICE_ROLE_KEY, { auth: { persistSession: false } })

async function until(check, label, timeout = 15_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await check()
    if (value) return value
    await delay(40)
  }
  throw new Error(`Timed out waiting for ${label}. Web logs in ${folder}.`)
}

async function syntheticUser() {
  const invite = randomUUID().replaceAll('-', '').toUpperCase()
  const email = `generation-cancel-${randomUUID()}@example.test`
  const password = randomUUID()
  sql(`insert into public.invitation_codes(code,initial_credits) values ('${invite}',100);`)
  const result = await supabase.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { invite_code: invite } })
  assert.equal(result.error, null)
  const jar = new Map()
  const client = createServerClient(stack.API_URL, stack.ANON_KEY, { cookies: {
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    setAll: items => { for (const { name, value } of items) jar.set(name, value) },
  } })
  const signIn = await client.auth.signInWithPassword({ email, password })
  assert.equal(signIn.error, null)
  const id = result.data.user.id
  sql(`insert into public.adult_terms_acceptances(user_id,terms_version) values ('${id}','2026-09-21');`)
  return { id, cookies: [...jar].map(([name, value]) => ({ name, value, url })) }
}

function story(user, { advanced = true } = {}) {
  const id = randomUUID()
  const premise = '港口的夜班记录需要交接。'
  const state = defaultSerialState('', premise, advanced)
  if (!advanced) state.chapterPlans = [{ chapter: 1, objective: '核对登记册', beats: ['查对时间', '交接记录'], requiredPayoffs: [] }]
  const settings = JSON.stringify({ creationMode: advanced ? 'advanced' : 'preset', language: 'zh', serialState: state })
  sql(`insert into public.stories(id,user_id,title,premise,settings,last_memory_sequence) values
    ('${id}','${user.id}','合成取消验收',${quote(premise)},${quote(settings)},0);`)
  return id
}

function startWeb(workdir, origin, adminId) {
  const log = fs.openSync(path.join(folder, `web-${new URL(origin).port}.log`), 'w')
  const args = [path.join(workdir, 'node_modules/next/dist/bin/next'), 'start',
    '--port', new URL(origin).port, '--hostname', '127.0.0.1']
  const web = spawn(process.execPath, args, {
    cwd: workdir,
    env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: stack.API_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: stack.ANON_KEY,
      SUPABASE_SERVICE_ROLE_KEY: stack.SERVICE_ROLE_KEY, ADMIN_USER_IDS: adminId, APP_URL: origin,
      REPORT_HASH_SECRET: 'preview-fixture', CRON_SECRET: 'preview-fixture', DISCOURSE_SSO_ENABLED: 'false',
      OPENCODE_GO_API_KEY: 'fixture', AI_MAX_CONCURRENT: '1', GENERATION_FIXTURE_DIR: folder,
      NODE_OPTIONS: `--require=${path.join(__dirname, 'fixtures/cancellation-provider.cjs')}` },
    detached: true, stdio: ['ignore', log, log],
  })
  fs.closeSync(log)
  return web
}

function ledger(requestId, expectedStatus, expectedTransactions) {
  const record = JSON.parse(sql(`select coalesce((select to_jsonb(r) from public.generation_requests r
    where id = '${requestId}'),'null');`))
  assert.equal(record?.status ?? null, expectedStatus)
  assert.deepEqual(JSON.parse(sql(`select coalesce(jsonb_agg(amount order by amount),'[]') from public.credit_transactions
    where request_id = '${requestId}';`)), expectedTransactions)
  return record
}

const cancelPath = (storyId, requestId) => `/api/stories/${storyId}/generation-requests/${requestId}/cancel`
const cookieHeader = user => user.cookies.map(({ name, value }) => `${name}=${value}`).join('; ')
const cancel = (user, storyId, requestId, origin = url) => fetch(url + cancelPath(storyId, requestId), {
  method: 'POST', headers: { 'content-type': 'application/json', origin, ...(user && { cookie: cookieHeader(user) }) }, body: '{}',
})
const begin = (user, storyId, requestId, extra = {}, origin = url) => fetch(origin + '/api/generate', {
  method: 'POST', headers: { 'content-type': 'application/json', cookie: cookieHeader(user) },
  body: JSON.stringify({ storyId, requestId, sequence: 1, length: 'short', instruction: '核对登记册。', ...extra }),
})
const p95 = values => [...values].sort((a, b) => a - b)[Math.ceil(values.length * .95) - 1]

async function main() {
  const [owner, admin] = await Promise.all([syntheticUser(), syntheticUser()])
  const web = startWeb(process.cwd(), url, admin.id)
  const baselineWeb = baseline ? startWeb(baseline, baselineUrl, admin.id) : null
  let browser
  try {
    await until(() => fetch(url, { redirect: 'manual' }).catch(() => null), 'candidate Web')
    browser = await chromium.launch()
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const remote = await browser.newContext({ viewport: { width: 390, height: 844 } })
    await Promise.all([context.addCookies(owner.cookies), remote.addCookies(owner.cookies)])
    const page = await context.newPage()
    const second = await remote.newPage()
    const requestBodies = []
    let reviews = 0
    page.on('request', request => {
      const pathname = new URL(request.url()).pathname
      if (pathname === '/api/evaluate') reviews++
      if (['/api/generate', '/api/generate/stage'].includes(pathname)) requestBodies.push(request.postDataJSON())
    })
    const visit = (target, id) => target.goto(`${url}/zh/stories/${id}`, { timeout: 30_000 })
    const first = target => target.locator('#writing-actions button').first()
    const cancelled = target => target.getByText('已取消生成。', { exact: true }).first()
    const draft = (target, id) => target.evaluate(key => JSON.parse(localStorage.getItem(key)), `novel-draft:${id}`)

    setMode('before')
    const before = story(owner)
    await visit(page, before)
    const forwarded = Promise.withResolvers()
    const delayed = Promise.withResolvers()
    await page.route('**/api/generate', async route => {
      delayed.resolve()
      await forwarded.promise
      await route.continue()
    }, { times: 1 })
    const starts = providerEvents().length
    await first(page).click()
    await delayed.promise
    const delayedId = requestBodies.at(-1).requestId
    assert.equal((await cancel(null, before, delayedId)).status, 401)
    assert.equal((await cancel(admin, before, delayedId)).status, 404)
    assert.equal((await cancel(owner, before, delayedId, 'https://other.invalid')).status, 403)
    await page.getByRole('button', { name: '取消生成', exact: true }).click()
    await cancelled(page).waitFor()
    forwarded.resolve()
    await until(async () => (await page.locator('#writing-actions button').first().textContent())?.includes('重试'), 'pre-reservation rejection')
    assert.equal(providerEvents().length, starts)
    ledger(delayedId, null, [])
    assert.equal(reviews, 0)

    const queueStory = story(owner)
    const holdId = randomUUID()
    const hold = await begin(owner, before, holdId)
    assert.equal(hold.status, 200)
    const queuedId = randomUUID()
    const queuedResponse = begin(owner, queueStory, queuedId)
    const webLog = path.join(folder, 'web-3481.log')
    await until(() => fs.readFileSync(webLog, 'utf8').includes('[ai.throttle.queued]'), 'queued generation')
    assert.equal((await cancel(owner, queueStory, queuedId)).status, 202)
    const queued = await queuedResponse
    assert.equal((await queued.json()).error, 'GENERATION_CANCELLED')
    ledger(queuedId, 'refunded', [-1, 1])
    assert.equal((await cancel(owner, before, holdId)).status, 202)
    assert.match(await hold.text(), /GENERATION_CANCELLED/)
    ledger(holdId, 'refunded', [-1, 1])
    assert.ok(providerEvents().some(e => e.event === 'abort' && e.token === `novel-mvp-story-${before}`))

    setMode('plan')
    const planning = story(owner, { advanced: false })
    const planningId = randomUUID()
    const planResponse = begin(owner, planning, planningId, { refreshPlan: true })
    await until(() => providerEvents().some(e => e.event === 'start' && e.kind === 'plan'), 'planning provider')
    assert.equal((await cancel(owner, planning, planningId)).status, 202)
    assert.equal((await (await planResponse).json()).error, 'GENERATION_CANCELLED')
    assert.ok(providerEvents().some(e => e.event === 'abort' && e.kind === 'plan'))
    ledger(planningId, 'refunded', [-1, 1])

    setMode('after')
    const staged = story(owner, { advanced: false })
    await visit(page, staged)
    await first(page).click()
    await page.locator('article').getByText(prose, { exact: false }).waitFor()
    const stageId = requestBodies.at(-1).requestId
    assert.equal(requestBodies.at(-1).stage, 1)
    await visit(second, staged)
    await second.reload()
    const activeNotice = second.locator('[data-generation-notice=active]')
    await activeNotice.waitFor()
    const bounds = await activeNotice.boundingBox()
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390 && bounds.y + bounds.height <= 844)
    await second.route(`**${cancelPath(staged, stageId)}`, route => route.abort('internetdisconnected'), { times: 1 })
    await activeNotice.getByRole('button', { name: '取消生成', exact: true }).click()
    await second.getByText('暂时无法确认是否取消。').waitFor()
    assert.equal(await activeNotice.locator('code').textContent(), stageId)
    await second.route(`**${cancelPath(staged, stageId)}`, async route => {
      const lostResponse = await route.fetch()
      assert.equal(lostResponse.status(), 202)
      await route.abort('internetdisconnected')
    }, { times: 1 })
    await second.getByRole('button', { name: '重试取消', exact: true }).click()
    await Promise.all([cancelled(page).waitFor(), cancelled(second).waitFor()])
    assert.equal((await (await cancel(owner, staged, stageId)).json()).result, 'cancelled')
    ledger(stageId, 'succeeded', [-1])
    const pausedDraft = await until(() => draft(page, staged), 'persisted stage draft')
    assert.equal(pausedDraft.instruction_state.stage.number, 1)
    assert.equal(pausedDraft.content, prose)
    assert.equal(reviews, 0)
    const stageRuns = requestBodies.length
    await page.getByRole('button', { name: '继续当前阶段', exact: true }).first().click()
    await until(() => requestBodies.length === stageRuns + 1, 'resumed stage request')
    assert.equal(requestBodies.at(-1).stage, 1)
    assert.equal(requestBodies.at(-1).partial, prose)
    await page.getByRole('button', { name: '取消生成', exact: true }).click()
    await cancelled(page).waitFor()

    setMode('after')
    const missed = story(owner, { advanced: false })
    await visit(page, missed)
    await first(page).click()
    await page.locator('article').getByText(prose, { exact: false }).waitFor()
    const missedId = requestBodies.at(-1).requestId
    const beforeFinish = requestBodies.length
    await page.route(`**${cancelPath(missed, missedId)}`, async route => {
      setMode('finish')
      await until(() => sql(`select status from public.generation_requests where id = '${missedId}';`) === 'succeeded', 'normal settlement')
      await route.continue()
    }, { times: 1 })
    await page.getByRole('button', { name: '取消生成', exact: true }).click()
    await page.getByText('这次生成已结算。').waitFor()
    const nextStageDraft = await until(async () => {
      const value = await draft(page, missed)
      return value?.instruction_state?.stage?.number === 2 ? value : null
    }, 'saved next-stage breakpoint')
    assert.equal(nextStageDraft.instruction_state.stage.offset, prose.length + 2)
    assert.equal(requestBodies.length, beforeFinish)
    assert.equal(reviews, 0)

    setMode('after')
    const continuing = story(owner)
    await visit(page, continuing)
    await first(page).click()
    await page.locator('article').getByText(prose, { exact: false }).waitFor()
    const initialId = requestBodies.at(-1).requestId
    await page.getByRole('button', { name: '取消生成', exact: true }).click()
    await cancelled(page).waitFor()
    ledger(initialId, 'succeeded', [-1])
    const beforeContinuation = await draft(page, continuing)
    setMode('before')
    await page.locator('#chapter-instruction').fill('补写渡口账册上的日期。')
    await first(page).click()
    const continuationId = requestBodies.at(-1).requestId
    assert.equal(requestBodies.at(-1).continuation, prose)
    assert.equal(requestBodies.at(-1).supplementalInstruction, '补写渡口账册上的日期。')
    await until(() => sql(`select status from public.generation_requests where id = '${continuationId}';`) === 'running', 'continuation reserve')
    await page.getByRole('button', { name: '取消生成', exact: true }).click()
    await cancelled(page).waitFor()
    ledger(continuationId, 'refunded', [-1, 1])
    const afterContinuation = await draft(page, continuing)
    assert.equal(afterContinuation.content, beforeContinuation.content)
    assert.deepEqual(afterContinuation.instruction_state, beforeContinuation.instruction_state)
    assert.equal(reviews, 0)

    const orphaned = story(owner)
    const orphanId = randomUUID()
    sql(`select public.reserve_cancellable_generation('${orphanId}','${orphaned}','${owner.id}',120);`)
    assert.equal((await cancel(owner, orphaned, orphanId)).status, 202)
    sql(`update public.generation_requests set reserved_at = now() - interval '126 seconds' where id = '${orphanId}';`)
    const worker = await fetch(url + '/api/internal/memory-jobs', { method: 'POST', headers: { authorization: 'Bearer preview-fixture' } })
    assert.equal(worker.status, 200)
    ledger(orphanId, 'refunded', [-1, 1])

    const adminContext = await browser.newContext()
    await adminContext.addCookies(admin.cookies)
    const adminPage = await adminContext.newPage()
    await adminPage.goto(`${url}/zh/admin/generation-diagnostics?requestId=${stageId}`)
    await adminPage.getByText('服务端收到取消', { exact: true }).waitFor()
    await adminPage.getByText('执行实例观察到取消', { exact: true }).waitFor()
    await adminPage.getByText('额度结算', { exact: true }).waitFor()
    await adminPage.goto(`${url}/zh/admin/generation-diagnostics?requestId=${delayedId}`)
    await adminPage.getByText('服务端收到取消', { exact: true }).waitFor()
    await adminContext.close()

    const benchmark = story(owner)
    const sampleIds = []
    const firstProse = []
    const baselineProse = []
    if (baseline) await until(() => fetch(baselineUrl, { redirect: 'manual' }).catch(() => null), 'baseline Web')
    for (let index = 0; index < 20; index++) {
      setMode('after')
      const id = randomUUID()
      sampleIds.push(id)
      const response = await begin(owner, benchmark, id)
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      while (true) {
        const { done, value } = await reader.read()
        assert.equal(done, false)
        if (decoder.decode(value).includes(prose)) break
      }
      await cancel(owner, benchmark, id)
      while (!(await reader.read()).done) {}
      ledger(id, 'succeeded', [-1])
      if (baseline) {
        setMode('finish')
        const previousId = randomUUID()
        assert.match(await (await begin(owner, benchmark, previousId, {}, baselineUrl)).text(), /"finishReason":"stop"/)
        await until(() => sql(`select elapsed_ms from public.generation_diagnostics where request_id = '${previousId}' and event = 'first_prose';`), 'baseline first prose')
        baselineProse.push(Number(sql(`select elapsed_ms from public.generation_diagnostics where request_id = '${previousId}' and event = 'first_prose';`)))
      }
    }
    const observed = sampleIds.map(id => {
      const rows = JSON.parse(sql(`select jsonb_object_agg(event,elapsed_ms)
        from public.generation_diagnostics where request_id = '${id}' and event in ('first_prose','cancel_observed');`))
      assert.equal(typeof rows.cancel_observed, 'number')
      firstProse.push(rows.first_prose)
      return rows.cancel_observed
    })
    assert.ok(p95(observed) <= 3000)
    console.log(JSON.stringify({ samples: observed.length, cancellationP95Ms: p95(observed),
      candidateFirstProseP95Ms: p95(firstProse), baselineFirstProseP95Ms: baseline ? p95(baselineProse) : null,
      afterProseRequestId: stageId, beforeReservationRequestId: delayedId, logs: folder }, null, 2))
  } finally {
    await browser?.close()
    for (const process of [web, baselineWeb]) if (process?.pid) {
      try { require('node:process').kill(-process.pid, 'SIGTERM') } catch (error) { if (error.code !== 'ESRCH') throw error }
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
