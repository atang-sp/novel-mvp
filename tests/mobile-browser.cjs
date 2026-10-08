// Real exported Expo/React Native Web UI with fixture Auth/API/model services.
// This is browser regression evidence, not a real account, model or Android test.
const { chromium } = require('playwright')
const { chapterStreamResponse } = require('./load-ts.cjs')('src/lib/chapter-stream.ts')
const https = require('node:https')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { randomUUID, createHash } = require('node:crypto')
const assert = require('node:assert/strict')
const root = path.resolve(__dirname, '..')
const output = path.join(root, '.test-artifacts/mobile-web')
const certDir = path.join(root, '.test-artifacts/mobile-browser-tls')
fs.mkdirSync(certDir, { recursive: true, mode: 0o700 })
if (!fs.existsSync(path.join(certDir, 'cert.pem'))) {
  const cert = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(certDir, 'key.pem'), '-out', path.join(certDir, 'cert.pem'), '-days', '2', '-subj', '/CN=localhost'], { stdio: 'ignore' })
  assert.equal(cert.status, 0)
}
const hash = text => createHash('sha256').update(text.trim()).digest('hex')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
;(async () => {
  let stories = [], chapters = [], draft = null, memory = 0, receipt = ''
  let generationMode = 'interrupted', reviewPass = false, lostCreate = true, lostSave = true
  let credits = 10
  const requests = new Map()
  const creations = []
  const server = https.createServer({ key: fs.readFileSync(path.join(certDir, 'key.pem')), cert: fs.readFileSync(path.join(certDir, 'cert.pem')) }, async (req, res) => {
    const url = new URL(req.url, 'https://fixture.invalid')
    const json = (value, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)) }
    let body = ''
    if (['POST', 'PUT', 'DELETE'].includes(req.method)) for await (const bytes of req) body += bytes
    const input = body ? JSON.parse(body) : {}
    if (url.pathname === '/api/client-config') return json({ supabaseUrl: 'https://mobile-fixture.supabase.co', supabaseAnonKey: 'sb_publishable_fixture_key_for_browser', protocol: 'yaoge-ui-message-v1', termsVersion: '2026-09-21' })
    if (url.pathname.startsWith('/api/')) assert.equal(req.headers.authorization, 'Bearer fixture-access-token')
    if (url.pathname === '/api/story-presets') return json({ pairings: [{ id: 'F/M', label: '成年朋友' }], styles: [{ id: 'cold', label: '克制冷感' }], elements: [{ id: 'lie', label: '隐瞒' }], tags: [] })
    if (url.pathname === '/api/stories' && req.method === 'POST') {
      creations.push(input)
      if (!stories.length) stories.push({ id: input.storyId, title: input.title, settings: { language: input.language }, updated_at: new Date().toISOString() })
      if (lostCreate) { lostCreate = false; return json({ error: 'UNCONFIRMED' }, 503) }
      return json({ id: stories[0].id })
    }
    if (url.pathname === '/api/stories') return json({ stories, credits, nextOffset: null })
    if (url.pathname.endsWith('/draft')) {
      if (req.method === 'GET') return json({ draft })
      if (req.method === 'DELETE') { if (draft?.id === input.id && draft.revision === input.revision) draft = null; return json({ deleted: !draft }) }
      if (draft && ((!input.expectedCloudId && (draft.id !== input.id || draft.revision !== input.cloudRevision)) || (input.expectedCloudId && (draft.id !== input.expectedCloudId || draft.revision !== input.expectedRevision)))) return json({ success: false, conflict: true, serverDraft: draft }, 409)
      draft = { ...input, revision: (draft?.revision || 0) + 1, device_id: input.deviceId }
      return json({ success: true, revision: draft.revision, conflict: false })
    }
    if (url.pathname.endsWith('/chapters')) return json({ chapters: chapters.filter(chapter => chapter.sequence > Number(url.searchParams.get('after') || 0)) })
    if (url.pathname.endsWith('/commit')) {
      if (!chapters.some(chapter => chapter.id === input.segmentId)) {
        if (receipt !== hash(input.content)) return json({ error: 'REVIEW_REQUIRED' }, 409)
        chapters.push({ id: input.segmentId, content: input.content.trim(), sequence: input.sequence })
      }
      if (lostSave) { lostSave = false; return json({ error: 'SAVE_UNCONFIRMED' }, 409) }
      return json({ chapter: chapters.at(-1) })
    }
    if (/^\/api\/stories\/[0-9a-f-]+$/.test(url.pathname)) return json({ story: { ...stories[0], last_memory_sequence: memory }, latest: chapters.at(-1) || null, memory: chapters.length > memory ? { sequence: chapters.length, status: 'pending' } : null })
    if (url.pathname === '/api/evaluate') {
      if (reviewPass) receipt = hash(input.content)
      return json({ reviewStatus: 'complete', needsRevision: !reviewPass, final_score: reviewPass ? 90 : 60, feedback: reviewPass ? '正文证据充分。' : '剧情尚未推进，请修改。' })
    }
    if (url.pathname === '/api/generate') {
      if (requests.has(input.requestId)) return json({ error: 'REQUEST_ALREADY_PROCESSED' }, 409)
      requests.set(input.requestId, input); credits--
      async function* stream() {
        yield { type: 'text-delta', text: generationMode === 'interrupted' ? '雨落在车站，两位成年朋友打开了旧信。' : '\n信封里的日期揭开了误会，二人决定共同核对档案。' }
        await delay(500)
        if (generationMode !== 'interrupted') yield { type: 'finish', finishReason: 'stop' }
      }
      const response = chapterStreamResponse(stream())
      res.writeHead(200, Object.fromEntries(response.headers))
      for await (const bytes of response.body) res.write(bytes)
      res.end(); return
    }
    const file = path.join(output, url.pathname === '/' || !path.extname(url.pathname) ? 'index.html' : url.pathname)
    if (!file.startsWith(output) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return }
    res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream')
    res.end(fs.readFileSync(file))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `https://127.0.0.1:${server.address().port}`
  let browser
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 412, height: 915 } })
    await context.route('https://mobile-fixture.supabase.co/**', async route => {
      const input = route.request().postDataJSON()
      if (route.request().url().includes('/signup')) assert.equal(input.data.invite_code, 'fixture-invite')
      await route.fulfill({ json: { access_token: 'fixture-access-token', refresh_token: 'fixture-refresh-token', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: '00000000-0000-4000-8000-000000000010', aud: 'authenticated', email: 'fixture@example.invalid' } } })
    })
    const page = await context.newPage()
    const errors = []; page.on('pageerror', error => errors.push(error.message))
    await page.goto(origin)
    await page.getByRole('textbox', { name: '创作服务地址（HTTPS）' }).fill(origin)
    await page.getByRole('button', { name: '连接创作服务', exact: true }).click()
    await page.getByText('使用邀请码注册', { exact: true }).click()
    await page.getByRole('textbox', { name: '邮箱', exact: true }).fill('fixture@example.invalid')
    await page.getByLabel('密码（至少 8 位）', { exact: true }).last().fill('fixture-password')
    await page.getByRole('textbox', { name: '邀请码', exact: true }).fill('fixture-invite')
    await page.getByRole('button', { name: '邀请码注册', exact: true }).click()
    await page.getByRole('button', { name: '创建故事', exact: true }).click()
    await page.getByRole('textbox', { name: '作品标题', exact: true }).fill('雨夜旧信')
    await page.getByRole('button', { name: /我已满 18 岁/ }).click()
    await page.getByRole('button', { name: '创建故事', exact: true }).click()
    await page.getByRole('button', { name: '重试创建同一作品', exact: true }).click()
    await page.getByRole('textbox', { name: '编辑未提交章节草稿' }).waitFor()
    assert.equal(stories.length, 1); assert.equal(creations[0].storyId, creations[1].storyId)
    const editor = page.getByRole('textbox', { name: '编辑未提交章节草稿' })
    await page.getByRole('button', { name: '生成本章 · 1 点额度', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="编辑未提交章节草稿"]')?.value.includes('旧信'))
    await page.getByRole('button', { name: '重试同一请求（不重复扣费）', exact: true }).click()
    await page.getByText(/该请求已处理/).waitFor()
    assert.equal(requests.size, 1); assert.equal(credits, 9)
    await page.reload(); await editor.waitFor()
    assert.match(await editor.inputValue(), /旧信/)
    generationMode = 'complete'
    await page.getByRole('button', { name: '接着写本章 · 1 点额度', exact: true }).click()
    await page.getByText('生成完成，请评审后保存。', { exact: true }).waitFor()
    assert.equal(requests.size, 2)
    assert.match([...requests.values()][1].continuation, /旧信/)
    draft = { id: randomUUID(), sequence: 1, prompt: '另一版本', content: '另一设备保留的正文。', revision: 1, device_id: 'other-device' }
    await page.getByRole('button', { name: '暂存草稿', exact: true }).click()
    await page.getByText('另一设备保留的正文。', { exact: true }).waitFor()
    await page.getByRole('button', { name: '使用当前版本', exact: true }).click()
    await page.getByText('草稿已暂存。', { exact: true }).waitFor()
    await page.getByRole('button', { name: '评审当前正文', exact: true }).click()
    await page.getByText('剧情尚未推进，请修改。', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: '保存已评审章节', exact: true }).isDisabled(), true)
    reviewPass = true
    await editor.fill((await editor.inputValue()) + '\n二人将核对结果交给档案馆。')
    await page.getByRole('button', { name: '评审当前正文', exact: true }).click()
    await page.getByText('评审通过，可以保存。', { exact: true }).waitFor()
    await page.getByRole('button', { name: '保存已评审章节', exact: true }).click()
    await page.getByText(/请求失败/).waitFor()
    await page.getByRole('button', { name: '刷新', exact: true }).click()
    await page.getByText(/章节已保存，可以返回书库重新打开/).waitFor()
    assert.equal(chapters.length, 1)
    assert.equal(await page.getByRole('button', { name: '开始下一章', exact: true }).count(), 0)
    await page.getByRole('button', { name: '返回书库', exact: true }).click()
    await page.getByRole('button', { name: '阅读与创作', exact: true }).click()
    await page.getByText(chapters[0].content, { exact: true }).waitFor()
    memory = 1
    await page.getByRole('button', { name: '刷新', exact: true }).click()
    await page.getByRole('button', { name: '开始下一章', exact: true }).click()
    await page.getByText('未提交草稿 · 第 2 章', { exact: true }).waitFor()
    await page.screenshot({ path: path.join(root, '.test-artifacts/mobile-reader.png'), fullPage: true })
    assert.deepEqual(errors, [])
    console.log('PASS: exported Expo UI connects, invite registers, creates idempotently, restores interrupted text, retries without duplicate charge, resolves draft CAS conflict, gates save on review, reconciles lost commit, reopens chapters and waits for memory before the next chapter.')
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
})().catch(error => { console.error(error); process.exitCode = 1 })
