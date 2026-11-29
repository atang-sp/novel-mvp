const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { execFileSync, spawnSync } = require('node:child_process')
const { chromium } = require('playwright')
const { createServerClient } = require('@supabase/ssr')
const { applicationCommit, cleanApplication, artifactDir, baseline, revision, sourceHash, writeJson } = require('./artifacts.cjs')
const { api, instrument, premise, readPromptHistory, reviewTrace, runScenario, through, verifySavedChapter } = require('./scenario.cjs')

const origin = 'https://novel-mvp.vercel.app'
const repo = 'repos/atang-sp/novel-mvp'
const output = artifactDir(`production/${new Date().toISOString().replace(/[:.]/g, '-')}`)
const evidence = { baseline, toolCommit: revision('HEAD'), applicationCommit: applicationCommit(), sourceHash: sourceHash(true), origin, trace: [] }

function deployment() {
  const query = (endpoint, ...args) => JSON.parse(execFileSync('gh', ['api', endpoint, ...args], {
    encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'],
  }))
  const recent = query(`${repo}/deployments`, '--method', 'GET', '-f', 'environment=Production', '-F', 'per_page=10')
  for (const item of recent) {
    const [status] = query(`${repo}/deployments/${item.id}/statuses`)
    if (status?.state === 'success') return { id: item.id, commit: item.sha, url: status.environment_url }
  }
  throw new Error('The production deployment SHA could not be verified')
}

async function readStoredChapter(page, storyId, chapterId) {
  const config = await api(page, '/api/client-config')
  const url = new URL(config.supabaseUrl)
  assert(url.protocol === 'https:' && /^[a-z0-9]+[.]supabase[.]co$/.test(url.hostname), 'Unexpected production database URL')
  const cookies = new Map((await page.context().cookies(origin)).map(({ name, value }) => [name, value]))
  const client = createServerClient(url.origin, config.supabaseAnonKey, { cookies: {
    getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
    setAll: updates => { for (const { name, value } of updates) cookies.set(name, value) },
  } })
  const { data, error } = await client.from('story_segments').select('id,prompt_request_ids,instruction_state')
    .eq('story_id', storyId).eq('id', chapterId).single()
  assert(!error && data, 'Unable to read the saved scope with the dedicated account (' + (error?.code ?? 'missing row') + ')')
  return data
}

async function run() {
  evidence.step = 'verify-deployment'
  evidence.deployment = deployment()
  assert.equal(evidence.deployment.commit, evidence.applicationCommit,
    'Set WRITING_APPLICATION_DIR to a checkout of the current production application commit')
  assert(cleanApplication(), 'Production replay requires unmodified application sources')
  const previousEvidence = process.env.WRITING_PROD_RESUME_EVIDENCE
  const resume = previousEvidence ? JSON.parse(fs.readFileSync(previousEvidence, 'utf8')) : null
  const reopen = resume?.step === 'reopen'
  if (resume) {
    assert.equal(resume.applicationCommit, evidence.applicationCommit)
    if (reopen) {
      assert(resume.privateReadback && resume.storyId && resume.approved?.result.saveReviewReady &&
        resume.blocked?.commitRejection === 'REVIEW_REQUIRED' && resume.revised?.result.requestAdherence?.followed)
      const { step, status, error, fallback, toolCommit, ...completedSteps } = resume
      Object.assign(evidence, completedSteps, { resumedFrom: previousEvidence })
    } else {
      assert(['through-end-redirection', 'continue-through-end'].includes(resume.step), 'Resume requires a staged draft checkpoint')
      assert(resume.privateReadback && resume.storyId && resume.firstDraft && resume.localDraft && resume.stagedDraft)
      const latest = resume.lastDraft
      const extraRequests = (latest?.prompt_request_ids.length ?? 0) - resume.stagedDraft.prompt_request_ids.length
      const directionIndex = resume.stagedDraft.prompt_request_ids.length
      const directionPrompt = resume.lastPromptHistory?.[directionIndex]
      const resumedDirection = extraRequests > 0 && directionPrompt?.supplemental_instruction === through
      const redirectedDraft = resume.redirectedDraft ?? (resumedDirection && extraRequests === 1 ? latest : undefined)
      const completeDraft = resumedDirection && extraRequests === 2 ? latest : undefined
      const continuedReview = completeDraft && reviewTrace(resume.trace).findLast(row =>
        row.input.purpose === 'save' && row.input.text === completeDraft.content && row.result.requirementFindings)
      assert(!completeDraft || redirectedDraft && continuedReview, 'The persisted continuation must match a reviewed checkpoint')
      Object.assign(evidence, {
        storyId: resume.storyId, firstDraft: resume.firstDraft, localDraft: resume.localDraft, stagedDraft: resume.stagedDraft,
        privateReadback: true, resumedFrom: previousEvidence, trace: resume.trace, redirectedDraft, completeDraft, continuedReview,
      })
    }
  }
  const statePath = process.env.WRITING_PROD_STORAGE_STATE
  const email = process.env.WRITING_PROD_ACCOUNT_EMAIL
  evidence.step = 'dedicated-login'
  if (!statePath || !email) {
    evidence.status = 'blocked'
    evidence.code = 'DEDICATED_PRODUCTION_LOGIN_REQUIRED'
    throw new Error('Set WRITING_PROD_STORAGE_STATE and WRITING_PROD_ACCOUNT_EMAIL for the dedicated production account')
  }
  const { cookies } = JSON.parse(fs.readFileSync(statePath, 'utf8'))
  assert(Array.isArray(cookies) && cookies.length, 'The dedicated browser state contains no cookies')
  const host = new URL(origin).hostname
  const sessionCookies = cookies.filter(cookie =>
    cookie.domain.replace(/^\./, '') === host && /^sb-.*-auth-token(?:\.\d+)?$/.test(cookie.name))
  assert(sessionCookies.length, 'No matching production authentication cookies in the provided state')
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
  try {
    const fresh = async (auth = true) => {
      const context = await browser.newContext({ baseURL: origin,
        storageState: { cookies: auth ? sessionCookies : [], origins: [] }, locale: 'zh-CN' })
      const page = await context.newPage()
      if (auth) await instrument(page, evidence.trace)
      return { page, close: () => context.close() }
    }
    const setup = await fresh()
    try {
      await setup.page.goto('/zh/account', { waitUntil: 'domcontentloaded' })
      assert(new URL(setup.page.url()).pathname.endsWith('/account'), 'The dedicated production session is not authenticated')
      await setup.page.getByText(email, { exact: true }).waitFor({ timeout: 15000 })
      // Carry only this account's updated auth cookies if Supabase refreshed the session.
      sessionCookies.splice(0, sessionCookies.length, ...(await setup.page.context().cookies(origin))
        .filter(cookie => /^sb-.*-auth-token(?:\.\d+)?$/.test(cookie.name)))
      const library = await api(setup.page, '/api/stories')
      const neededCredits = evidence.completeDraft ? 0 : evidence.redirectedDraft ? 1 : resume ? 2 : 7
      assert(Number(library.credits) >= neededCredits, 'The dedicated account needs more generation credits')
      if (resume) {
        const owned = await api(setup.page, '/api/stories/' + evidence.storyId)
        assert.match(owned.story.title, /^创作验收 · 渡口交接 · /)
      } else {
        evidence.step = 'create-private-synthetic-story'
        const id = randomUUID()
        const response = await setup.page.request.post('/api/stories', { data: {
          storyId: id, language: 'zh', creationMode: 'tag', title: `创作验收 · 渡口交接 · ${id.slice(0, 8)}`,
          notes: premise, storyLength: 'short', adult_terms: '2026-09-21',
        } })
        const created = await response.json()
        assert(response.ok() && created.id === id, `Synthetic story creation failed (HTTP ${response.status()})`)
        evidence.storyId = id
        const anonymous = await fresh(false)
        try {
          await anonymous.page.context().addCookies([{ name: 'age_confirmed', value: '1', url: origin }])
          const unauth = await anonymous.page.request.get(`/api/share/${id}/chapters`)
          assert.equal(unauth.status(), 404)
          assert.equal((await unauth.json()).error, 'NOT_FOUND')
          evidence.privateReadback = true
        } finally { await anonymous.close() }
      }
    } finally { await setup.close() }

    let currentPage
    try {
      if (reopen) {
        evidence.step = 'reopen'
        const context = await fresh()
        currentPage = context.page
        await currentPage.goto('/zh/stories/' + evidence.storyId, { waitUntil: 'domcontentloaded' })
        await verifySavedChapter(currentPage, evidence, evidence.storyId, readStoredChapter)
        await context.close()
      } else {
        await runScenario({ origin, storyId: evidence.storyId, fresh, trace: evidence.trace, evidence, readStoredChapter,
          onPage: page => { currentPage = page } })
      }
    } catch (error) {
      if (currentPage && !currentPage.isClosed()) {
        try {
          const { draft } = await api(currentPage, '/api/stories/' + evidence.storyId + '/draft')
          if (draft?.prompt_request_ids?.length) {
            evidence.lastDraft = draft
            evidence.lastPromptHistory = await readPromptHistory(currentPage, evidence.storyId, draft)
          }
        } catch { evidence.readbackError = 'Unable to retrieve draft or snapshot after interruption' }
      }
      throw error
    }
    assert.deepEqual(deployment(), evidence.deployment, 'The production deployment changed during the run')
    evidence.status = 'passed'
  } finally { await browser.close() }
}

run().catch(error => {
  evidence.status ||= 'failed'
  // Playwright errors can include the configured email from a locator.
  evidence.error = String(error.message).split(process.env.WRITING_PROD_ACCOUNT_EMAIL || '\0').join('[dedicated account]')
  const fixture = spawnSync(process.execPath, [path.join(__dirname, 'browser-fixture.cjs')], { stdio: 'inherit', timeout: 360000 })
  evidence.fallback = { environment: 'isolated', exitCode: fixture.status,
    evidence: path.resolve(output, '../../', evidence.applicationCommit === baseline
      ? 'fixture/evidence.json' : `fixture-${evidence.applicationCommit.slice(0, 7)}/evidence.json`) }
  process.exitCode = 1
}).finally(() => {
  writeJson(path.join(output, 'evidence.json'), evidence)
  console.log(JSON.stringify({ status: evidence.status, step: evidence.step, code: evidence.code, error: evidence.error,
    fallback: evidence.fallback, evidence: path.join(output, 'evidence.json') }, null, 2))
})
