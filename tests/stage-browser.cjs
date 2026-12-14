const esbuild = require('esbuild')
const { chromium } = require('playwright')
const http = require('node:http')
const path = require('node:path')
const assert = require('node:assert/strict')
const browserIntlFixture = require('./browser-intl-fixture.cjs')

const root = path.resolve(__dirname, '..')
const localLib = path.join(process.env.HOME || '', '.local/lib')
process.env.LD_LIBRARY_PATH = [localLib, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':')

;(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `
    import React from 'react'; import { createRoot } from 'react-dom/client';
    import Reader from './src/app/[locale]/stories/[id]/ReaderClient';
    const cloud=JSON.parse(localStorage.getItem('cloudDraft') || 'null');
    const query=new URL(location.href).searchParams;
    const library=query.has('library');
    const advanced=query.has('advanced');
    const manual=query.has('manual');
    const saved=query.has('split') && JSON.parse(localStorage.getItem('savedChapter') || 'null');
    createRoot(document.getElementById('root')).render(<Reader storyId="00000000-0000-4000-8000-000000000001" title="三阶段测试" initialSegments={saved ? [saved] : []} initialCloudDraft={cloud} premise="成年人在办公室对峙。" initMultiStage={!library&&!manual} initAutoStart={library && !saved} advanced={advanced} />);
  `, loader: 'tsx', resolveDir: root }, bundle: true, write: false, format: 'iife', jsx: 'automatic',
  alias: { '@': root + '/src' },
  define: { 'process.env.NEXT_PUBLIC_SUPABASE_URL': '"http://127.0.0.1:54321"', 'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': '"test-key"' },
  plugins: [browserIntlFixture(), { name: 'mock-actions', setup(build) {
    build.onResolve({ filter: /(actions|draft-upload)$/ }, args => /(?:ReaderClient|DraftConflictHistory|StoryShareModal|StoryRevisionPanel|FeedbackDialog)\.tsx$|\/restore-reader-draft\.ts$/.test(args.importer) ? { path: 'actions', namespace: 'fixture' } : undefined)
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ loader: 'js', contents: `
      import { partitionChapter } from '@/lib/chapter-boundary'
      export async function trySaveSegment(...args){
        try { return {ok:true,chapter:await saveSegment(...args)}; } catch(error) { return {ok:false,error:error.message}; }
      }
      export async function saveSegment(story, content, prompt, sequence, id, _refresh, confirmation, prompt_request_ids, instruction_state, revision, split) {
        const parts = split && partitionChapter(split.content, sequence, split.offset, split.promptRequestIds, split.state)
        const nextDraft = parts ? {
          id: split.nextId, content: parts.next,
          prompt: '', sequence: sequence + 1, revision: 1, device_id: split.deviceId, prompt_request_ids: [],
          instruction_state: { splitFromChapterId: id },
        } : undefined;
        const saved = { id, content, sequence, prompt, prompt_request_ids, instruction_state, review_status: confirmation ? 'skipped' : 'passed' };
        localStorage.setItem('savedChapter', JSON.stringify(saved));
        if (nextDraft) localStorage.setItem('cloudDraft', JSON.stringify(nextDraft));
        return { ...saved, nextDraft };
      }
      export async function replaceSavedSegment(story, id, expectedContent, newContent) {
        const saved = JSON.parse(localStorage.getItem('savedChapter'));
        if (saved.id !== id || saved.content !== expectedContent) throw new Error('章节已变化');
        saved.content = newContent; localStorage.setItem('savedChapter', JSON.stringify(saved));
        return { id, content: newContent, sequence: saved.sequence };
      }
      export async function tryReplaceSavedSegment(...args) {
        try { return { ok: true, segment: await replaceSavedSegment(...args) }; }
        catch { return { ok: false, error: 'SOURCE_CHANGED' }; }
      }
      export async function saveDraftToCloud(story, draft) {
        const cloud=JSON.parse(localStorage.getItem('cloudDraft') || 'null');
        if(cloud && (cloud.revision!==draft.cloudRevision || cloud.id!==draft.id)) return {success:false,conflict:true,serverDraft:cloud};
        if(!cloud && draft.cloudRevision!==0) return {success:false,conflict:true};
        const saved={id:draft.id,content:draft.content,prompt:draft.prompt,sequence:draft.sequence,prompt_request_ids:draft.prompt_request_ids,instruction_state:draft.instruction_state,revision:(cloud?.revision || 0)+1,device_id:draft.deviceId};
        localStorage.setItem('cloudDraft',JSON.stringify(saved));
        return {success:true,conflict:false,revision:saved.revision};
      }
      export async function resolveDraftConflict(story, expectedCloudId, expectedRevision, operationId, draft, resolution) {
        const cloud=JSON.parse(localStorage.getItem('cloudDraft') || 'null');
        if(window.rejectConflictArchive) throw new Error('storage unavailable');
        if(!cloud || cloud.id!==expectedCloudId || cloud.revision!==expectedRevision) return {success:false,draft:cloud};
        const local={id:draft.id,content:draft.content,prompt:draft.prompt,sequence:draft.sequence,prompt_request_ids:draft.prompt_request_ids,instruction_state:draft.instruction_state,revision:draft.cloudRevision,device_id:draft.deviceId};
        const snapshots=JSON.parse(localStorage.getItem('conflictArchives') || '[]');
        snapshots.unshift({id:operationId,created_at:new Date().toISOString(),local_draft:local,cloud_draft:cloud});
        localStorage.setItem('conflictArchives',JSON.stringify(snapshots));
        if(resolution==='cloud') return {success:true,draft:cloud};
        if(resolution==='clear') {
          localStorage.removeItem('cloudDraft');
          return {success:true,draft:null};
        }
        const saved={...local,revision:cloud.revision+1};
        localStorage.setItem('cloudDraft',JSON.stringify(saved));
        return {success:true,draft:saved};
      }
      export async function listDraftConflicts() { return JSON.parse(localStorage.getItem('conflictArchives') || '[]'); }
      export async function readDraftConflict(story,id) {
        return JSON.parse(localStorage.getItem('conflictArchives') || '[]').find(item => item.id===id);
      }
      export async function deleteCloudDraft(story,id,revision) { const cloud=JSON.parse(localStorage.getItem('cloudDraft') || 'null'); if(!cloud || cloud.id!==id || cloud.revision!==revision)return false; localStorage.removeItem('cloudDraft'); return true; }
      export async function getCloudDraft() { return JSON.parse(localStorage.getItem('cloudDraft') || 'null'); }
      export async function retryMemoryUpdate() { return { status: 'complete' }; }
      export async function wakeStuckMemoryJob() { return { status: 'pending' }; }
      export async function forceSkipMemory(story,sequence){window.skippedSequence=sequence;return {status:'complete'}}
      export async function getCommittedChapter(story,id,content,sequence) {
        const saved=JSON.parse(localStorage.getItem('savedChapter') || 'null');
        return saved && saved.id===id && saved.content===content.trim() && saved.sequence===sequence ? saved : null;
      }
      export async function submitFeedback() { return { success: true }; }
      export async function toggleStoryPublic() { return { success: true, isPublic: false }; }
      export async function getChapterVersions(){return []}
      export async function getStoryShareStatus() { return { isPublic: false, reason: '章节记忆更新尚未完成。' }; }
    ` }))
  } }] })
  const requests = []
  const chapterRequests = []
  const rewriteModes = []
  let reviewRequests = 0
  const reviewed = []
  let stageTwoAttempts = 0
  let echoStageThreeAttempts = 0
  let suggestionCalls = 0
  let suggestionMode = 'normal'
  let splitReviewBlocked = false
  const server = http.createServer(async (req, res) => {
    if (req.url === '/bundle.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].text); return }
    if (req.url.includes('/generation-status')) {
      res.setHeader('Content-Type', 'application/json'); res.end('{"active":null,"attempt":null}'); return
    }
    if (req.url.endsWith('/generation-events')) { res.writeHead(204); res.end(); return }
    if (req.url === '/api/generate') {
      let body = ''; for await (const chunk of req) body += chunk
      const input = JSON.parse(body)
      chapterRequests.push(input)
      const output = input.supplementalInstruction === '推进到港口场景。'
        ? '## 第二章 潮汐\n\n我沿着港口石阶走到灯下，看到值夜人挥手。'
        : input.supplementalInstruction ? `新正文，${input.supplementalInstruction}` : '我走进灯塔，听见阵阵潮声。'
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' })
      for (const event of [
        { type: 'start' }, { type: 'text-start', id: '1' },
        { type: 'text-delta', id: '1', delta: output },
        { type: 'text-end', id: '1' }, { type: 'finish', finishReason: 'stop' },
      ]) res.write('data: ' + JSON.stringify(event) + '\n\n')
      res.end('data: [DONE]\n\n'); return
    }
    if (req.url === '/api/generate/stage') {
      let body = ''; for await (const chunk of req) body += chunk
      const input = JSON.parse(body); requests.push(input)
      if (input.stage === 2 && ++stageTwoAttempts === 2) {
        res.writeHead(503, { 'Content-Type': 'application/json' })
        res.end('{"error":"PROMPT_SNAPSHOT_UNAVAILABLE","retryable":true}'); return
      }
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      const event = item => res.write(`${JSON.stringify(item)}\n`)
      if (input.stage === 1) {
        event({ type: 'delta', text: input.instruction === '分阶段标题测试。'
          ? '开场的正文已经完成。\n\n## 第二章潮汐\n\n她走过港口的石阶。' : '铺垫。' })
        event({ type: 'finish' })
      }
      if (input.stage === 2) {
        if (stageTwoAttempts === 1) { event({ type: 'delta', text: '对峙前半。' }); await new Promise(resolve => setTimeout(resolve, 250)); event({ type: 'error', code: 'GENERATION_CONNECTION_INTERRUPTED' }) }
        else if (input.partial.includes('分段回显旧稿')) { event({ type: 'delta', text: input.partial + '\n\n对峙后半。' }); event({ type: 'finish' }) }
        else { event({ type: 'delta', text: '对峙后半。' }); event({ type: 'finish' }) }
      }
      if (input.stage === 3) {
        if (input.context.includes('分段回显旧稿') && ++echoStageThreeAttempts === 1) {
          event({ type: 'delta', text: '清算前半。' }); event({ type: 'error', code: 'GENERATION_CONNECTION_INTERRUPTED' })
        } else {
          await new Promise(resolve => setTimeout(resolve, 3800)); event({ type: 'delta', text: '清算。' }); event({ type: 'finish' })
        }
      }
      res.end(); return
    }
    if (req.url === '/api/rewrite-selection') {
      let body = ''; for await (const chunk of req) body += chunk
      const input = JSON.parse(body); rewriteModes.push(input.mode)
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ replacement: `${input.mode}${rewriteModes.length}改写后的动作。` })); return
    }
    if (req.url === '/api/suggest-plot') { suggestionCalls++; res.setHeader('Content-Type', 'application/json'); if (suggestionMode === 'failed') { res.writeHead(503); res.end('{\"status\":\"failed\"}'); } else if (suggestionCalls === 1) { res.writeHead(202); res.end('{\"status\":\"generating\"}'); } else res.end('{\"status\":\"complete\",\"suggestions\":[\"下一步核对证据\",\"询问负责人\",\"追查回执\"]}'); return }
    if (req.url.startsWith('/api/memory?')) { res.setHeader('Content-Type', 'application/json'); res.end('{"status":"complete"}'); return }
    if (req.url === '/api/evaluate') {
      reviewRequests++
      let body = ''; for await (const chunk of req) body += chunk
      reviewed.push(JSON.parse(body))
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ final_score: 90, base_score: 100, evaluations: [], feedback: splitReviewBlocked ? '请先补足前半章的过渡。' : '通过', reviewStatus: 'complete', needsRevision: splitReviewBlocked, saveReviewReady: JSON.parse(body).purpose === 'save' && !splitReviewBlocked }))
      return
    }
    res.setHeader('Content-Type', 'text/html'); res.end('<html lang="zh-CN"><meta charset="utf-8"><style>[role="toolbar"]{position:fixed;background:white;z-index:40}[data-slot="alert-dialog-content"],[data-slot="dialog-content"]{position:fixed;top:8%;left:5%;width:90%;max-height:84%;overflow:auto;padding:24px;background:white;z-index:10000}[data-slot="alert-dialog-overlay"],[data-slot="dialog-overlay"]{position:fixed;inset:0;z-index:9999}</style><div id="root"></div><script src="/bundle.js"></script></html>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
    const _newContext = browser.newContext.bind(browser)
    browser.newContext = async (opts) => {
      const ctx = await _newContext(opts)
      await ctx.addInitScript(() => localStorage.setItem('novel_reader_mode', 'professional'))
      return ctx
    }
    const page = await browser.newPage()
    const errors = []; page.on('pageerror', error => errors.push(error.message))
    const firstChapterInstruction = '用第三人称写，最后一句保留“灯灭了。”'
    await page.goto(`http://127.0.0.1:${server.address().port}/?manual`)
    await page.locator('#chapter-instruction').fill(firstChapterInstruction)
    await page.getByRole('button', { name: '开始第一章（三阶段）', exact: true }).click()
    await page.getByText('已完成 1/3 阶段；当前为第 2 阶段。').waitFor({ timeout: 10000 })
    await page.locator('[data-generation-notice=ready]').filter({ hasText: '生成连接中断' }).waitFor({ timeout: 10000 })
    assert.equal(requests.length, 2)
    assert.equal(requests[0].length, 'initial')
    assert.equal(requests[1].context, '铺垫。\n\n')
    assert.equal(await page.locator('article').innerText().then(text => text.includes('对峙前半')), true)
    await page.locator('article .prose p').nth(1).scrollIntoViewIfNeeded()
    await page.evaluate(() => {
      const node = document.querySelectorAll('article .prose p')[1].firstChild
      const range = document.createRange(); range.selectNodeContents(node)
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    })
    await page.getByRole('button', { name: '补充感官细节', exact: true }).click()
    await page.getByRole('button', { name: '采纳并替换' }).click()
    await page.waitForFunction(() => (localStorage.getItem('novel-draft:00000000-0000-4000-8000-000000000001') || '').includes('sensory1改写后的动作。'))
    await page.reload()
    await page.getByRole('button', { name: '继续当前阶段' }).first().click()
    await page.locator('[data-generation-notice=ready]').filter({ hasText: /暂时无法保存生成提示词/ }).waitFor()
    const draftBeforeRetry = await page.evaluate(() => JSON.parse(localStorage.getItem('novel-draft:00000000-0000-4000-8000-000000000001')))
    assert.equal(draftBeforeRetry.prompt, firstChapterInstruction)
    assert.equal(draftBeforeRetry.instruction_state.stage.number, 2)
    assert.deepEqual(draftBeforeRetry.prompt_request_ids, requests.slice(0, 2).map(item => item.requestId))
    const throughEnd = '从现在直到本章结束都不要引入新角色。'
    await page.locator('#chapter-instruction').fill(throughEnd)
    assert.equal(await page.getByLabel('此要求持续到本章结束').isChecked(), true)
    await page.getByRole('button', { name: '继续当前阶段' }).first().click()
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('cloudDraft') || 'null')?.revision >= 1, null, { timeout: 10000 })
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).waitFor({ timeout: 10000 })
    assert.equal(requests[3].supplementalInstruction, throughEnd)
    assert.deepEqual(requests[4].instructionState.continuationThroughEnd, [requests[3].requestId])
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('cloudDraft') || 'null')?.content.includes('清算。'), null, { timeout: 10000 })
    await page.waitForFunction(() => {
      const local=JSON.parse(localStorage.getItem('novel-draft:00000000-0000-4000-8000-000000000001') || 'null');
      const cloud=JSON.parse(localStorage.getItem('cloudDraft') || 'null');
      return local && cloud && local.cloudRevision===cloud.revision && !local.localDirty;
    }, null, { timeout: 10000 })
    await page.addInitScript(() => {
      const key='novel-draft:00000000-0000-4000-8000-000000000001';
      const local=JSON.parse(localStorage.getItem(key));
      local.content += '补充。'; local.cloudRevision=0; local.localDirty=true;
      localStorage.setItem(key,JSON.stringify(local));
    })
    await page.reload()
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).waitFor({ timeout: 10000 })
    assert.equal(await page.getByRole('heading', { name: '草稿版本冲突' }).count(), 0)
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('cloudDraft') || 'null')?.content.includes('清算。补充。'), null, { timeout: 10000 })
    assert.equal(await page.getByRole('heading', { name: '草稿版本冲突' }).count(), 0)
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).click()
    await page.getByText('本章已保存，可以继续创作。', { exact: true }).waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: '下一步核对证据' }).waitFor({ timeout: 10000 })
    assert.ok(suggestionCalls >= 2)
    suggestionMode = 'failed'
    const callsBeforeFailure = suggestionCalls
    await page.getByRole('button', { name: '剧情走向' }).click()
    await page.getByRole('button', { name: '剧情走向' }).waitFor({ timeout: 5000 })
    await page.waitForTimeout(1800)
    assert.equal(suggestionCalls, callsBeforeFailure + 1, 'an explicit failure must stop suggestion polling')
    assert.equal(await page.evaluate(() => localStorage.getItem('cloudDraft')), null)
    assert.deepEqual(requests.map(item => item.stage), [1, 2, 2, 2, 3])
    assert.ok(requests.every(item => item.instruction === firstChapterInstruction))
    assert.equal(reviewed.at(-1).instruction, firstChapterInstruction)
    assert.equal(reviewed.at(-1).instructionState.stage, undefined)
    assert.equal(reviewed.at(-1).draftId, draftBeforeRetry.id)
    assert.equal(requests[2].partial, 'sensory1改写后的动作。')
    assert.equal(requests[3].partial, requests[2].partial)
    assert.notEqual(requests[3].requestId, requests[2].requestId)
    assert.match(requests[4].context, /对峙后半/)
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('savedChapter')))
    assert.equal(saved.sequence, 1)
    assert.deepEqual(saved.prompt_request_ids, [0, 1, 3, 4].map(index => requests[index].requestId))
    assert.ok(requests.every(item => item.draftId === saved.id))
    assert.match(saved.content, /铺垫。.*sensory1改写后的动作。.*对峙后半。.*清算。/s)
    for (const [mode, label] of [['pressure', '加重压迫感'], ['sensory', '补充感官细节'], ['show', '用具体描写呈现情绪']]) {
      await page.locator('article .prose p').first().scrollIntoViewIfNeeded()
      await page.evaluate(() => {
        const node = document.querySelector('article .prose p').firstChild
        const range = document.createRange(); range.selectNodeContents(node)
        const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range)
        document.dispatchEvent(new Event('selectionchange'))
      })
      await page.getByRole('toolbar', { name: '划线改写工具栏' }).waitFor()
      await page.getByRole('button', { name: label, exact: true }).click()
      const preview = page.getByRole('region', { name: '局部改写预览' })
      await preview.waitFor()
      const beforeApply = await page.evaluate(() => JSON.parse(localStorage.getItem('savedChapter')).content)
      const beforeReviewRequests = reviewRequests
      assert.equal(await preview.getByRole('button', { name: '评审修订稿' }).count(), 0)
      assert.equal(await preview.getByRole('button', { name: '采纳并替换' }).isEnabled(), true)
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('savedChapter')).content), beforeApply)
      await preview.getByRole('button', { name: '采纳并替换' }).click()
      await page.getByText('选中片段已替换。').waitFor()
      assert.equal(reviewRequests, beforeReviewRequests)
      assert.match(await page.evaluate(() => JSON.parse(localStorage.getItem('savedChapter')).content), new RegExp(`${mode}${rewriteModes.length}改写后的动作`))
    }
    assert.deepEqual(rewriteModes, ['sensory', 'pressure', 'sensory', 'show'])

    let customAttempts = 0
    const beforeCustomReviews = reviewRequests
    await page.route('**/api/rewrite-selection', route => {
      const { mode, instruction, selectedText } = route.request().postDataJSON()
      assert.equal(mode, 'custom')
      assert.equal(instruction, customAttempts < 2 ? '把句子写得简洁些' : '保留动作，缩短句子')
      return route.fulfill({ json: { replacement: customAttempts++ === 0 ? selectedText : '核对完毕。' } })
    })
    await page.locator('article .prose p').first().evaluate(paragraph => {
      const range = document.createRange()
      range.selectNodeContents(paragraph)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
    })
    const revisionField = page.locator('#revision-instruction')
    const reviseSelection = page.getByRole('button', { name: '修订选中片段' })
    const selectionPreview = page.getByRole('region', { name: '局部改写预览' })
    await revisionField.fill('把句子写得简洁些')
    await reviseSelection.click()
    await page.getByRole('alert').filter({ hasText: '模型返回的内容与原文相同' }).waitFor()
    assert.equal(await selectionPreview.count(), 0)
    await reviseSelection.click()
    await selectionPreview.waitFor()
    await selectionPreview.locator(':scope:focus').waitFor()
    await selectionPreview.getByRole('button', { name: '返回调整要求' }).click()
    await page.locator('#revision-instruction:focus').waitFor()
    assert.equal(await revisionField.inputValue(), '把句子写得简洁些')
    await revisionField.fill('保留动作，缩短句子')
    await reviseSelection.click()
    await selectionPreview.getByRole('button', { name: '采纳并替换' }).click()
    await page.getByText('选中片段已替换。').waitFor()
    assert.equal(reviewRequests, beforeCustomReviews)
    assert.equal(await page.locator('article .prose p').first().innerText(), '核对完毕。')

    const echoContext = await browser.newContext()
    const earlyStage = '早先完成的阶段。\n\n'
    const stagePartial = '分段回显旧稿保留已经核对的凭证和原来的叙事顺序。'.repeat(10)
    await echoContext.addInitScript(({ earlyStage, stagePartial }) => {
      localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
        id: '00000000-0000-4000-8000-000000000015', sequence: 1, cloudRevision: 0, deviceId: 'echo-fixture',
        prompt: `MULTI_STAGE:2:${earlyStage.length}`, content: earlyStage + stagePartial, localDirty: true,
      }))
    }, { earlyStage, stagePartial })
    const echoPage = await echoContext.newPage()
    await echoPage.goto(`http://127.0.0.1:${server.address().port}`)
    await echoPage.getByRole('button', { name: '继续当前阶段' }).first().click()
    await echoPage.locator('[data-generation-notice=ready]').filter({ hasText: '生成连接中断' }).waitFor()
    assert.equal(requests.at(-1).context, earlyStage + stagePartial + '\n\n对峙后半。\n\n')
    await echoPage.getByRole('button', { name: '撤销上次草稿修改' }).click()
    await echoPage.getByText('已撤销上次草稿修改。').waitFor()
    await echoPage.getByRole('button', { name: '继续当前阶段' }).first().click()
    await echoPage.getByRole('button', { name: /^完成第 \d+ 章$/ }).waitFor({ timeout: 10000 })
    assert.equal(requests.at(-1).context, earlyStage + stagePartial + stagePartial + '\n\n对峙后半。\n\n')
    assert.equal(requests.at(-1).partial, '清算前半。')
    await echoContext.close()

    const libraryContext = await browser.newContext()
    const libraryPage = await libraryContext.newPage()
    const beforeLibrary = requests.length
    await libraryPage.goto(`http://127.0.0.1:${server.address().port}/?library`)
    await libraryPage.getByRole('button', { name: /^完成第 \d+ 章$/ }).waitFor({ timeout: 12000 })
    assert.deepEqual(requests.slice(beforeLibrary).map(item => item.stage), [1, 2, 3])
    await libraryContext.close()
    const advancedContext = await browser.newContext()
    const advancedPage = await advancedContext.newPage()
    const beforeAdvanced = requests.length
    await advancedPage.goto(`http://127.0.0.1:${server.address().port}/?library&advanced`)
    await advancedPage.getByRole('button', { name: /^完成第 \d+ 章$/ }).waitFor({ timeout: 12000 })
    assert.equal(chapterRequests.length, 1)
    assert.equal(chapterRequests[0].sequence, 1)
    assert.equal(chapterRequests[0].length, 'initial')
    assert.equal(chapterRequests[0].instruction, '')
    assert.equal(chapterRequests[0].isDefaultInstruction, true)
    assert.equal(requests.length, beforeAdvanced)
    await advancedContext.close()

    const recoveryContext = await browser.newContext()
    const recoveryPage = await recoveryContext.newPage()
    await recoveryPage.addInitScript(() => {
      localStorage.setItem('cloudDraft', JSON.stringify({
        id: '00000000-0000-4000-8000-000000000055', content: '现有的高级小说草稿。',
        prompt: '继续用第一人称。', instruction_state: { stage: { number: 1, offset: 0 } },
        sequence: 1, revision: 1, device_id: 'other', prompt_request_ids: [],
      }))
    })
    await recoveryPage.goto(`http://127.0.0.1:${server.address().port}/?advanced`)
    await recoveryPage.getByRole('button', { name: '接着写本章' }).click()
    await recoveryPage.getByRole('button', { name: /^完成第 \d+ 章$/ }).waitFor({ timeout: 12000 })
    assert.deepEqual(requests.slice(beforeAdvanced).map(item => item.stage), [1])
    assert.equal(requests.at(-1).partial, '现有的高级小说草稿。')
    assert.equal(requests.at(-1).instruction, '继续用第一人称。')
    await recoveryPage.locator('#critic-toggle-btn').click()
    await recoveryPage.getByText('通过', {exact:true}).last().waitFor()
    assert.equal(reviewed.at(-1).instruction, '继续用第一人称。')
    await recoveryContext.close()
    const continuationsContext = await browser.newContext()
    const continuations = await continuationsContext.newPage()
    await continuations.goto(`http://127.0.0.1:${server.address().port}/?library&advanced`)
    await continuations.getByRole('button', { name: /^完成第 \d+ 章$/ }).waitFor({ timeout: 12000 })
    for (const instruction of ['后续只能描写海雾。', '后续不要出现船。']) {
      const priorGeneration = chapterRequests.length
      await continuations.locator('#chapter-instruction').fill(instruction)
      await continuations.getByRole('button', { name: /^(接着写本章|继续写第 \d+ 章)$/ }).last().click()
      await continuations.waitForFunction(() => document.querySelector('#chapter-instruction')?.value === '')
      await continuations.waitForFunction(() => !document.querySelector('#chapter-instruction')?.disabled)
      assert.equal(chapterRequests.length, priorGeneration + 1)
      assert.equal(chapterRequests.at(-1).supplementalInstruction, instruction)
    }
    assert.equal(reviewed.at(-1).instruction, '继续用第一人称。', 'continuations must not start a review')
    await continuations.locator('#critic-toggle-btn').click()
    await continuations.getByText('通过', {exact:true}).last().waitFor()
    const scopedReview = reviewed.at(-1)
    const [first, second] = chapterRequests.slice(-2)
    const ranges = scopedReview.instructionState.ranges
    assert.equal(ranges[first.requestId].start, first.continuation.length)
    assert.equal(ranges[second.requestId].start, second.continuation.length)
    assert.equal(ranges[first.requestId].end, ranges[second.requestId].start)
    await continuations.getByRole('button', { name: '跳过质检保存', exact: true }).last().click()
    const confirmation = continuations.getByRole('alertdialog')
    await confirmation.getByRole('button', { name: '取消' }).click()
    assert.equal(await continuations.evaluate(() => localStorage.getItem('savedChapter')), null)
    await continuations.getByRole('button', { name: '跳过质检保存', exact: true }).last().click()
    await confirmation.getByRole('button', { name: '确认跳过并保存' }).click()
    await continuations.getByText('未经质检通过', { exact: true }).waitFor()
    assert.equal(await continuations.evaluate(() => JSON.parse(localStorage.getItem('savedChapter')).review_status), 'skipped')
    await continuationsContext.close()

    const clearedGoalContext = await browser.newContext()
    const clearedGoalPage = await clearedGoalContext.newPage()
    await clearedGoalContext.addInitScript(() => {
      const key = 'novel-draft:00000000-0000-4000-8000-000000000001'
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
        id: '00000000-0000-4000-8000-000000000079', content: '灯塔的石阶上还留着海水褪去的痕迹。',
        prompt: '整章写车站。', sequence: 1, cloudRevision: 0, deviceId: 'clear-goal',
        localDirty: true, prompt_request_ids: ['00000000-0000-4000-8000-000000000080'],
      }))
    })
    await clearedGoalPage.goto(`http://127.0.0.1:${server.address().port}/?manual&advanced`)
    await clearedGoalPage.getByRole('button', { name: /当前生效约束摘要/ }).click()
    await clearedGoalPage.getByRole('button', { name: '清除旧章目标', exact: true }).click()
    await clearedGoalPage.waitForFunction(() => JSON.parse(localStorage.getItem('cloudDraft') || '{}')
      .instruction_state?.chapterGoalCleared === true)
    await clearedGoalPage.reload()
    const beforeClearedReview = reviewRequests
    await clearedGoalPage.getByRole('button', { name: /^(接着写本章|继续写第 \d+ 章)$/ }).last().click()
    await clearedGoalPage.waitForFunction(() => /我走进灯塔/.test(document.querySelector('article')?.textContent || ''))
    assert.equal(reviewRequests, beforeClearedReview)
    await clearedGoalPage.locator('#critic-toggle-btn').click()
    await clearedGoalPage.getByText('通过', { exact: true }).last().waitFor()
    assert.ok(reviewRequests > beforeClearedReview)
    assert.equal(chapterRequests.at(-1).instructionState.chapterGoalCleared, true)
    assert.equal(reviewed.at(-1).instruction, undefined)
    assert.equal(reviewed.at(-1).instructionState.chapterGoalCleared, true)
    await clearedGoalContext.close()

    const seedConflict = () => {
      const localId='00000000-0000-4000-8000-0000000000b1'
      localStorage.setItem('cloudDraft', JSON.stringify({id:'00000000-0000-4000-8000-0000000000a1',content:'云端初版',prompt:'',sequence:1,revision:1,device_id:'other',prompt_request_ids:['00000000-0000-4000-8000-0000000000a2']}))
      localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({id:localId,content:'本地保留的章节',prompt:'',sequence:1,cloudRevision:0,deviceId:'current',localDirty:true,prompt_request_ids:['00000000-0000-4000-8000-0000000000b2']}))
    }
    const conflictContext = await browser.newContext()
    await conflictContext.addInitScript(seedConflict)
    const conflictPage = await conflictContext.newPage()
    await conflictPage.goto(`http://127.0.0.1:${server.address().port}`)
    await conflictPage.getByRole('heading', { name: '草稿版本冲突' }).waitFor()
    await conflictPage.evaluate(() => {
      const cloud=JSON.parse(localStorage.getItem('cloudDraft'))
      cloud.revision=2; cloud.content='云端第二版'; localStorage.setItem('cloudDraft',JSON.stringify(cloud))
    })
    await conflictPage.getByRole('button', { name: '保留当前版本' }).click()
    await conflictPage.getByText('云端第二版').waitFor()
    await conflictPage.evaluate(() => {
      const cloud=JSON.parse(localStorage.getItem('cloudDraft'))
      cloud.id='00000000-0000-4000-8000-0000000000c1'; cloud.revision=1; cloud.content='另一设备的新草稿'; localStorage.setItem('cloudDraft',JSON.stringify(cloud))
    })
    await conflictPage.getByRole('button', { name: '保留当前版本' }).click()
    await conflictPage.getByText('另一设备的新草稿').waitFor()
    await conflictPage.getByRole('button', { name: '保留当前版本' }).click()
    await conflictPage.waitForFunction(() => JSON.parse(localStorage.getItem('cloudDraft') || 'null')?.id === '00000000-0000-4000-8000-0000000000b1')
    assert.equal(await conflictPage.getByRole('heading', { name: '草稿版本冲突' }).count(), 0)
    assert.deepEqual(await conflictPage.evaluate(() => JSON.parse(localStorage.getItem('cloudDraft')).prompt_request_ids), ['00000000-0000-4000-8000-0000000000b2'])
    await conflictContext.close()
    const adoptCloudContext = await browser.newContext()
    await adoptCloudContext.addInitScript(seedConflict)
    const adoptCloudPage = await adoptCloudContext.newPage()
    await adoptCloudPage.goto(`http://127.0.0.1:${server.address().port}`)
    await adoptCloudPage.getByRole('heading', { name: '草稿版本冲突' }).waitFor()
    await adoptCloudPage.evaluate(() => { window.rejectConflictArchive = true })
    await adoptCloudPage.getByRole('button', { name: '使用另一版本' }).click()
    await adoptCloudPage.getByRole('alert').getByText('暂存两份草稿失败，请重试。').waitFor()
    assert.deepEqual(await adoptCloudPage.evaluate(() => [
      JSON.parse(localStorage.getItem('cloudDraft')).content,
      JSON.parse(localStorage.getItem('novel-draft:00000000-0000-4000-8000-000000000001')).content,
    ]), ['云端初版', '本地保留的章节'])
    await adoptCloudPage.evaluate(() => { window.rejectConflictArchive = false })
    await adoptCloudPage.getByRole('button', { name: '使用另一版本' }).click()
    await adoptCloudPage.locator('article').getByText('云端初版').waitFor()
    await adoptCloudPage.waitForFunction(() => {
      const draft = JSON.parse(localStorage.getItem('novel-draft:00000000-0000-4000-8000-000000000001') || 'null')
      return draft?.prompt_request_ids?.join() === '00000000-0000-4000-8000-0000000000a2'
    })
    const cloudOnly = await adoptCloudPage.evaluate(() => Object.fromEntries(
      ['cloudDraft', 'conflictArchives'].map(key => [key, localStorage.getItem(key)])))
    await adoptCloudContext.close()

    const recoveredContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
    await recoveredContext.addInitScript(cloudState => {
      if (!sessionStorage.getItem('seeded')) {
        for (const [key, value] of Object.entries(cloudState)) localStorage.setItem(key, value)
        sessionStorage.setItem('seeded', '1')
      }
    }, cloudOnly)
    const recoveredPage = await recoveredContext.newPage()
    await recoveredPage.goto(`http://127.0.0.1:${server.address().port}/?manual`)
    await recoveredPage.getByRole('button', { name: '草稿冲突记录' }).click()
    const history = recoveredPage.getByRole('dialog', { name: '草稿冲突记录' })
    await history.getByRole('listitem').getByRole('button').click()
    assert.equal(await history.getByRole('textbox', { name: '当时的本机草稿' }).inputValue(), '本地保留的章节')
    assert.equal(await history.getByRole('textbox', { name: '当时的云端草稿' }).inputValue(), '云端初版')
    await history.getByRole('button', { name: '取回当时的本机草稿' }).click()
    await recoveredPage.getByRole('button', { name: '取回这个版本' }).click()
    await recoveredPage.locator('article').getByText('本地保留的章节').waitFor()
    assert.deepEqual(await recoveredPage.evaluate(() => JSON.parse(localStorage.getItem('cloudDraft')).prompt_request_ids),
      ['00000000-0000-4000-8000-0000000000b2'])
    await recoveredContext.close()
    const deletedContext = await browser.newContext()
    await deletedContext.addInitScript(() => {
      localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
        id: '00000000-0000-4000-8000-0000000000d1', content: '云端删除后留下的本地正文', prompt: '', sequence: 1,
        cloudRevision: 2, deviceId: 'current', localDirty: true,
      }))
    })
    const deletedPage = await deletedContext.newPage()
    await deletedPage.goto(`http://127.0.0.1:${server.address().port}`)
    await deletedPage.getByText('云端草稿已删除，本地正文仍保留。请选择重新保存或放弃。').waitFor()
    assert.equal(await deletedPage.getByRole('heading', { name: '草稿版本冲突' }).count(), 0)
    await deletedPage.getByRole('button', { name: '重试保存', exact: true }).first().click()
    await deletedPage.waitForFunction(() => JSON.parse(localStorage.getItem('cloudDraft') || 'null')?.content === '云端删除后留下的本地正文')
    await deletedContext.close()
    const savedConflictContext = await browser.newContext()
    await savedConflictContext.addInitScript(() => {
      localStorage.setItem('cloudDraft', JSON.stringify({ id: '00000000-0000-4000-8000-0000000000e2', content: '另一标签页的新草稿', prompt: '', sequence: 2, revision: 3, device_id: 'other' }))
      localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
        id: '00000000-0000-4000-8000-0000000000e1', content: '已经保存的本地正文', prompt: '', sequence: 1,
        cloudRevision: 2, deviceId: 'current', localDirty: false, cleanupPending: true, syncChoiceRequired: true,
      }))
    })
    const savedConflictPage = await savedConflictContext.newPage()
    await savedConflictPage.goto(`http://127.0.0.1:${server.address().port}`)
    await savedConflictPage.getByText('已经保存的本地正文').waitFor()
    await savedConflictPage.getByText('章节正文已保存，但云端草稿已有新版本。').waitFor()
    assert.equal(await savedConflictPage.getByRole('heading', { name: '草稿版本冲突' }).count(), 0)
    await savedConflictContext.close()
    const vanishedContext = await browser.newContext()
    await vanishedContext.addInitScript(() => {
      localStorage.setItem('cloudDraft', JSON.stringify({ id: '00000000-0000-4000-8000-0000000000f2', content: '云端其他正文', prompt: '', sequence: 1, revision: 2, device_id: 'other' }))
      localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
        id: '00000000-0000-4000-8000-0000000000f1', content: '冲突中的本地正文', prompt: '', sequence: 1,
        cloudRevision: 1, deviceId: 'current', localDirty: true,
      }))
    })
    const vanishedPage = await vanishedContext.newPage()
    await vanishedPage.goto(`http://127.0.0.1:${server.address().port}`)
    await vanishedPage.getByRole('heading', { name: '草稿版本冲突' }).waitFor()
    await vanishedPage.evaluate(() => localStorage.removeItem('cloudDraft'))
    await vanishedPage.getByRole('button', { name: '保留当前版本' }).click()
    await vanishedPage.getByText('云端草稿已删除，本地正文仍保留。请选择重新保存或放弃。').waitFor()
    assert.equal(await vanishedPage.getByRole('heading', { name: '草稿版本冲突' }).count(), 0)
    await vanishedPage.getByText('冲突中的本地正文').waitFor()
    await vanishedContext.close()

    const sameProseContext = await browser.newContext()
    const sameProse = '雨点打在站台铁皮棚上，两个人站在钟表底下谁都没有先开口。' + '风从铁轨尽头吹过来，带着铁锈和潮湿的煤烟气。'.repeat(3)
    await sameProseContext.addInitScript(({ content }) => {
      localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
        id: '00000000-0000-4000-8000-000000000041',
        sequence: 3,
        prompt: '写甲在雨夜交付回执',
        content,
        instruction_state: { chapterGoalCleared: true },
        deviceId: 'dev-local-diff-goal',
        cloudRevision: 1,
        localDirty: true,
      }))
      localStorage.setItem('cloudDraft', JSON.stringify({
        id: '00000000-0000-4000-8000-000000000041',
        sequence: 3,
        prompt: '写乙在港口质问真相',
        content,
        device_id: 'dev-cloud-diff-goal',
        revision: 2,
        updated_at: '2026-12-02T09:00:00.000Z',
      }))
    }, { content: sameProse })
    const sameProsePage = await sameProseContext.newPage()
    await sameProsePage.goto(`http://127.0.0.1:${server.address().port}`)
    const sameProseDialog = sameProsePage.getByRole('dialog')
    await sameProseDialog.getByRole('heading', { name: '草稿版本冲突' }).waitFor()
    const sameProseDiffs = sameProseDialog.getByRole('region', { name: '实际差异对比' })
    await sameProseDiffs.getByText('两份草稿正文内容完全一致').waitFor()
    await sameProseDiffs.getByText('本章目标指令不同').waitFor()
    await sameProseDiffs.getByText(/写甲在雨夜交付回执/).waitFor()
    await sameProseDiffs.getByText(/写乙在港口质问真相/).waitFor()
    await sameProseContext.close()

    const tailDiffContext = await browser.newContext()
    const longPrefix = '第一段已经写得足够长，用来确保前缀远远超过一百二十个字的截断阈值。'.repeat(4) + '\n\n' + '第二段同样保持两份草稿完全一致，验证差异只出现在后文末尾段落。'.repeat(4)
    await tailDiffContext.addInitScript(({ prefix }) => {
      localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
        id: '00000000-0000-4000-8000-000000000042',
        sequence: 3,
        prompt: '',
        content: prefix + '\n\n本地第三段结尾。',
        deviceId: 'dev-local-tail',
        cloudRevision: 1,
        localDirty: true,
      }))
      localStorage.setItem('cloudDraft', JSON.stringify({
        id: '00000000-0000-4000-8000-000000000042',
        sequence: 3,
        prompt: '',
        content: prefix + '\n\n云端第三段结尾。',
        device_id: 'dev-cloud-tail',
        revision: 2,
        updated_at: '2026-12-02T09:05:00.000Z',
      }))
    }, { prefix: longPrefix })
    const tailDiffPage = await tailDiffContext.newPage()
    await tailDiffPage.goto(`http://127.0.0.1:${server.address().port}`)
    const tailDiffDialog = tailDiffPage.getByRole('dialog')
    await tailDiffDialog.getByRole('heading', { name: '草稿版本冲突' }).waitFor()
    await tailDiffDialog.getByText('本地第三段结尾。').waitFor()
    await tailDiffDialog.getByText('云端第三段结尾。').waitFor()
    await tailDiffContext.close()

    const splitContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const splitPage = await splitContext.newPage()
    const splitUrl = `http://127.0.0.1:${server.address().port}/?library&advanced&split`
    await splitPage.goto(splitUrl)
    const finish = splitPage.getByRole('button', { name: '完成第 1 章', exact: true })
    await finish.waitFor({ timeout: 12000 })
    const continueFromDraft = async () => {
      await splitPage.getByLabel('本次续写要求（可选）').fill('推进到港口场景。')
      await splitPage.getByRole('button', { name: '继续写第 1 章', exact: true }).click()
      await splitPage.getByRole('heading', { name: '第二章 潮汐' }).waitFor()
    }
    await continueFromDraft()
    assert.equal(chapterRequests.at(-1).sequence, 1)
    assert.equal(await finish.isEnabled(), false)
    await splitPage.getByRole('button', { name: '去掉标题，留在第 1 章' }).click()
    assert.equal(await splitPage.getByRole('heading', { name: '第二章 潮汐' }).count(), 0)
    const harbor = '我沿着港口石阶走到灯下，看到值夜人挥手。'
    await splitPage.locator('article').getByText(harbor, { exact: true }).waitFor()
    await splitPage.getByRole('button', { name: '选择分章位置' }).click()
    await splitPage.getByRole('button', { name: '从此处另起一章' }).click()
    const splitDialog = splitPage.getByRole('alertdialog', { name: '预览分章' })
    await splitDialog.getByText(harbor, { exact: true }).waitFor()
    await splitDialog.getByRole('button', { name: '取消', exact: true }).click()
    assert.equal(await splitPage.evaluate(() => localStorage.getItem('savedChapter')), null)
    await continueFromDraft()
    await splitPage.getByRole('button', { name: '从这里分到第 2 章' }).click()
    await splitDialog.getByText(/正文中的章标题会移除/).waitFor()
    splitReviewBlocked = true
    await splitDialog.getByRole('button', { name: '质检并确认分章' }).click()
    await splitDialog.getByText('请先补足前半章的过渡。').waitFor()
    await splitDialog.getByRole('button', { name: '跳过质检保存', exact: true }).click()
    await splitDialog.getByText(/未经质检通过/).waitFor()
    await splitDialog.getByRole('button', { name: '取消', exact: true }).click()
    assert.equal(await splitPage.evaluate(() => localStorage.getItem('savedChapter')), null)
    splitReviewBlocked = false
    const generationCount = chapterRequests.length
    await splitDialog.getByRole('button', { name: '质检并确认分章' }).click()
    await splitPage.getByText('已分章，后半段已保留为第 2 章草稿。').waitFor()
    const splitSaved = await splitPage.evaluate(() => JSON.parse(localStorage.getItem('savedChapter')))
    assert.equal(splitSaved.sequence, 1)
    assert.match(splitSaved.content, /听见阵阵潮声/)
    assert.doesNotMatch(splitSaved.content, /第二章/)
    const next = await splitPage.evaluate(() => JSON.parse(localStorage.getItem('cloudDraft')))
    assert.equal(next.sequence, 2)
    assert.equal(next.content, harbor)
    assert.equal(next.instruction_state.splitFromChapterId, splitSaved.id)
    assert.equal(chapterRequests.length, generationCount)
    await splitPage.reload()
    await splitPage.locator('article').getByText(harbor, { exact: true }).waitFor()
    await splitPage.getByRole('button', { name: '继续写第 2 章' }).waitFor()
    await splitPage.getByRole('button', { name: '完成第 2 章', exact: true }).click()
    await splitPage.waitForFunction(() => JSON.parse(localStorage.getItem('savedChapter'))?.sequence === 2)
    assert.equal(chapterRequests.length, generationCount)
    await splitContext.close()

    const stageHeadingContext = await browser.newContext()
    const stageHeadingPage = await stageHeadingContext.newPage()
    const beforeStageHeading = requests.length
    await stageHeadingPage.goto('http://127.0.0.1:' + server.address().port + '/?manual')
    await stageHeadingPage.locator('#chapter-instruction').fill('分阶段标题测试。')
    await stageHeadingPage.getByRole('button', { name: '开始第一章（三阶段）', exact: true }).click()
    await stageHeadingPage.getByRole('heading', { name: '第二章潮汐', exact: true }).waitFor()
    const resumeNextStage = stageHeadingPage.getByRole('button', { name: '继续当前阶段', exact: true })
    await resumeNextStage.waitFor()
    assert.equal(await resumeNextStage.isEnabled(), false)
    assert.deepEqual(requests.slice(beforeStageHeading).map(item => item.stage), [1])
    await stageHeadingPage.getByRole('button', { name: '去掉标题，留在第 1 章' }).click()
    await resumeNextStage.click()
    await stageHeadingPage.getByLabel('本次续写要求（可选）').waitFor({ timeout: 12000 })
    await stageHeadingPage.getByRole('button', { name: '完成第 1 章', exact: true }).waitFor({ timeout: 12000 })
    assert.deepEqual(requests.slice(beforeStageHeading).map(item => item.stage), [1, 2, 3])
    await stageHeadingContext.close()

    assert.deepEqual(errors, [])
    console.log('PASS: staged recovery, chapter splits, selection actions, saved chapter replacement, and repeated cross-ID draft conflicts')
  } finally { if (browser) await browser.close(); server.closeAllConnections(); server.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
