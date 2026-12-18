// Exercises the real reader and SSE adapter with fixture AI and persistence.
const esbuild = require('esbuild');
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chapterStreamResponse, GenerationMessage } = require('./load-ts.cjs')('src/lib/chapter-stream.ts');
const { CRITIC_RUBRIC_VERSION } = require('./load-ts.cjs')('src/lib/eval-judge.ts');
const browserIntlFixture = require('./browser-intl-fixture.cjs')
const root = path.resolve(__dirname, '..');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const localLib = path.join(process.env.HOME || '', '.local/lib');
if (fs.existsSync(localLib)) {
  process.env.LD_LIBRARY_PATH = [localLib, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
}

async function checkSuggestRevision(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  try {
    await page.goto(origin + '?chapter=1');
    await page.getByText('已保存 2 章').waitFor();
    const chapters = await page.evaluate(() => JSON.parse(localStorage.getItem('chapters')));
    const suggestRequests = [];

    // --- Case 1: Successful suggestion with cross-chapter quotes ---
    const suggestionPayload = {
      suggestion: '第二章提前揭露了凶手身份，削弱了第三章的悬念揭晓。建议将第二章的直接揭底改为暗示，保留读者的悬念。',
      quotes: [
        { sequence: 1, text: chapters[0].content.slice(0, 30) },
        { sequence: 2, text: chapters[1].content.slice(0, 30) },
      ],
    };
    await page.route('**/api/story-revision/suggest', route => {
      suggestRequests.push(route.request().postDataJSON());
      const body = suggestRequests.length === 1
        ? suggestionPayload
        : suggestRequests.length === 2
          ? { error: 'CONTENT_TOO_LONG' }
          : { error: 'SUGGEST_FAILED' };
      const status = suggestRequests.length === 1 ? 200 : 400;
      return route.fulfill({ status, json: body });
    });

    await page.getByRole('button', { name: '全书修订', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: '全书修订' });
    const textarea = dialog.getByLabel('全局修订指令');

    // Verify suggest button exists and scan button is separate
    const suggestBtn = dialog.getByRole('button', { name: '通读后建议修改' });
    const scanBtn = dialog.getByRole('button', { name: '扫描所有章节' });
    await suggestBtn.waitFor();
    await scanBtn.waitFor();

    // Click suggest -> shows suggestion with quotes
    await suggestBtn.click();
    await dialog.getByText(suggestionPayload.suggestion).waitFor();
    assert.equal(suggestRequests.length, 1);
    assert.equal(suggestRequests[0].storyId, chapters[0].story_id || suggestRequests[0].storyId);

    // Verify quotes are displayed
    for (const q of suggestionPayload.quotes) {
      await dialog.getByText(q.text, { exact: false }).waitFor();
    }

    // "Use as directive" fills textarea, does NOT trigger scan
    await dialog.getByRole('button', { name: '用作修订要求' }).click();
    const directiveValue = await textarea.inputValue();
    assert.equal(directiveValue, suggestionPayload.suggestion);

    // Suggestion card should be dismissed after use
    assert.equal(await dialog.getByRole('button', { name: '用作修订要求' }).count(), 0);

    // Scan was not triggered — still in input phase
    await scanBtn.waitFor();

    // --- Case 2: CONTENT_TOO_LONG error ---
    await suggestBtn.click();
    await dialog.getByRole('alert').filter({ hasText: /通读上限/ }).waitFor();
    assert.equal(suggestRequests.length, 2);

    // --- Case 3: Generic failure with retry ---
    await suggestBtn.click();
    await dialog.getByRole('alert').filter({ hasText: /建议生成失败/ }).waitFor();
    assert.equal(suggestRequests.length, 3);

    // Verify existing scan flow still works with directive filled from suggestion
    assert.equal(await textarea.inputValue(), suggestionPayload.suggestion);
    await scanBtn.isEnabled();

    // Close dialog
    await page.keyboard.press('Escape');
    console.log('PASS: suggest revision — success, CONTENT_TOO_LONG, failure retry, use-as-directive fill without scan trigger');
  } finally {
    await page.close();
  }
}

async function checkStoryRevisionTimeout(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  const directive = '让对话更直接。';
  const reference = '00000000-0000-4000-8000-000000000001';
  try {
    await page.goto(origin + '?chapter=1');
    await page.getByText('已保存 2 章').waitFor();
    const chapter = await page.evaluate(() => JSON.parse(localStorage.getItem('chapters')).find(item => item.sequence === 1));
    const revised = chapter.content + '我直接说明了来意。';
    const refinements = [];
    const reviews = [];
    const writes = [];
    await page.route('**/api/story-revision/scan', route => route.fulfill({ contentType: 'application/x-ndjson', body: [
      { type: 'finding', sequence: 1, segmentId: chapter.id, affected: true }, { type: 'complete' },
    ].map(row => JSON.stringify(row) + '\n').join('') }));
    await page.route(/\/api\/stories\/[^/]+\/chapters\?after=0&limit=1$/, route => route.fulfill({ json: { chapters: [chapter] } }));
    await page.route('**/api/refine', route => {
      refinements.push(route.request().postDataJSON());
      return route.fulfill({ headers: { 'X-Request-Id': reference }, json: refinements.length === 1
        ? { error: 'REFINE_TIMEOUT' } : { content: revised } });
    });
    await page.route('**/api/evaluate', route => {
      reviews.push(route.request().postDataJSON());
      return route.fulfill({ json: reviews.length === 1 ? { reviewStatus: 'incomplete', errorCode: 'REVIEW_TIMEOUT' }
        : { reviewStatus: 'complete', requestAdherence: { followed: true }, needsRevision: false } });
    });
    await page.route('**/fixture/replace-saved', route => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true } });
    });
    await page.getByRole('button', { name: '全书修订', exact: true }).first().click();
    const dialog = page.getByRole('dialog', { name: '全书修订' });
    await dialog.getByLabel('全局修订指令').fill(directive);
    await dialog.getByRole('button', { name: '扫描所有章节' }).click();
    await dialog.getByRole('button', { name: /开始批量修订/ }).click();
    await dialog.getByRole('alert').filter({ hasText: reference }).waitFor();
    assert.match(await dialog.getByRole('alert').innerText(), /修订已超时/);
    assert.equal(await dialog.getByRole('button', { name: '采纳', exact: true }).count(), 0);
    await dialog.getByRole('button', { name: '重试本章修订', exact: true }).click();
    const adopt = dialog.getByRole('button', { name: '采纳', exact: true });
    await adopt.click();
    await dialog.getByRole('alert').filter({ hasText: 'REVIEW_TIMEOUT' }).waitFor();
    assert.equal(writes.length, 0);
    await adopt.click();
    await dialog.getByText('已采纳', { exact: true }).waitFor();
    assert.deepEqual(refinements.map(row => row.revisionInstruction), [directive, directive]);
    assert.equal(reviews[0].revisionId, reviews[1].revisionId);
    assert.deepEqual(writes.map(row => [row.newContent, row.revision]), [[revised, { id: reviews[1].revisionId, text: directive }]]);
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await page.locator('article').getByText('我直接说明了来意。', { exact: false }).waitFor();
  } finally {
    await page.close();
  }
}

async function checkWithdrawal(browser, fixtureUrl, errors) {
  const withdrawalContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const withdrawalPage = await withdrawalContext.newPage();
  withdrawalPage.on('pageerror', error => errors.push(error.stack || error.message));
  const retained = [5, 6, 7].map(sequence => ({ id: `chapter-${sequence}`, sequence, content: `第${sequence}章的合成验收正文。`, visibility_version: 0 }));
  const draft = { id: '00000000-0000-4000-8000-000000000006', sequence: 8, prompt: '保留作者指令',
    content: '保留尚未同步的草稿正文。', cloudRevision: 0, deviceId: 'withdrawal-fixture', localDirty: true, prompt_request_ids: [] };
  await withdrawalPage.addInitScript(({ retained, draft }) => {
    if (localStorage.getItem('chapters')) return;
    localStorage.setItem('chapters', JSON.stringify(retained));
    localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify(draft));
  }, { retained, draft });
  let archived;
  await withdrawalPage.route('**/api/memory?*', route => route.fulfill({
    json: { status: 'pending', pendingSequence: 7, rebuilding: true, jobStatus: 'running' },
  }));
  await withdrawalPage.route('**/api/revision-impact', async route => {
    assert.equal(route.request().postDataJSON().withdrawal, true);
    await route.fulfill({ json: { checked: 1, through: 7, partial: true, findings: [{
      chapter: 7, originalQuote: retained[1].content, laterQuote: retained[2].content, detail: '第 7 章回顾了第 6 章的事件。',
    }] } });
  });
  await withdrawalPage.route('**/chapter-withdrawals*', async route => {
    const request = route.request();
    if (request.method() === 'GET') {
      const detail = new URL(request.url()).searchParams.has('segmentId');
      return route.fulfill({ json: detail ? { chapter: archived } : { chapters: archived ? [archived] : [], legacyOutline: null } });
    }
    const submitted = request.postDataJSON();
    assert.equal(submitted.expectedContent, retained[1].content);
    assert.equal(submitted.expectedVersion, submitted.withdrawn ? 0 : 1);
    archived = submitted.withdrawn ? { ...retained[1], visibility_version: 1 } : null;
    const chapters = archived ? retained.filter(item => item.sequence !== 6) : retained;
    await withdrawalPage.evaluate(({ chapters, revision }) => {
      localStorage.setItem('chapters', JSON.stringify(chapters));
      localStorage.setItem('fixture-withdrawal-revision', String(revision));
      localStorage.setItem('fixture-withdrawal-pending', String(revision === 1));
    }, { chapters, revision: submitted.withdrawn ? 1 : 2 });
    return route.fulfill({ json: { latest_sequence: 7, rebuild_from: null } });
  });
  await withdrawalPage.route('**/api/stories/*/chapters/*/prompts', route => route.fulfill({ json: {
    history: { requests: [], legacyInstruction: '历史生成指令', incomplete: false },
  } }));
  await withdrawalPage.goto(fixtureUrl + '?chapter=6&view=chapter');
  await withdrawalPage.locator('article').getByText(retained[1].content).waitFor();
  await withdrawalPage.getByRole('button', { name: '章节菜单' }).click();
  await withdrawalPage.getByRole('menuitem', { name: '撤回此章' }).click();
  const confirmation = withdrawalPage.getByRole('alertdialog');
  await confirmation.getByText(retained[2].content).waitFor();
  assert.equal(await confirmation.getByRole('link').getAttribute('href'), '?chapter=7&view=chapter');
  await confirmation.getByRole('button', { name: '撤回此章' }).click();
  await withdrawalPage.getByRole('button', { name: '已撤回章节' }).waitFor();
  await withdrawalPage.getByText('正在重建写作记忆，完成后可继续写作和保存。').waitFor();
  assert.equal(await withdrawalPage.locator('#chapter-select option').filter({ hasText: /第\s*6\s*章/ }).count(), 0);
  await withdrawalPage.getByText(draft.content).waitFor();
  await withdrawalPage.getByRole('button', { name: '已撤回章节' }).click();
  const archiveDialog = withdrawalPage.getByRole('dialog', { name: '已撤回章节' });
  await archiveDialog.getByRole('button', { name: '预览' }).click();
  await archiveDialog.getByText(retained[1].content).waitFor();
  await archiveDialog.getByText('历史提示词').click();
  await archiveDialog.getByText('历史生成指令').waitFor();
  const archiveBox = await archiveDialog.boundingBox();
  assert(archiveBox && archiveBox.x >= 0 && archiveBox.x + archiveBox.width <= 390);
  await archiveDialog.getByRole('button', { name: '恢复原稿' }).click();
  await archiveDialog.getByRole('button', { name: '确认恢复' }).click();
  await withdrawalPage.waitForURL(url => url.searchParams.get('chapter') === '6');
  await withdrawalPage.locator('article').getByText(retained[1].content).waitFor();
  assert.equal(new URL(withdrawalPage.url()).searchParams.get('chapter'), '6');
  assert.equal(await withdrawalPage.evaluate(() => JSON.parse(localStorage.getItem('novel-draft:00000000-0000-4000-8000-000000000001')).prompt), draft.prompt);
  await withdrawalContext.close();
}

(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import Reader from './src/app/[locale]/stories/[id]/ReaderClient';
    import RefreshPageButton from './src/components/RefreshPageButton';
    const memoryParam = new URL(location.href).searchParams.get('memory');
    const withdrawalRevision = Number(localStorage.getItem('fixture-withdrawal-revision') || 0);
    const withdrawalPending = localStorage.getItem('fixture-withdrawal-pending') === 'true';
    const quick = location.search === '?quick';
    const initial=quick ? [] : JSON.parse(localStorage.getItem('chapters') || '[{"id":"one","sequence":1,"content":"第一章正文。"},{"id":"two","sequence":2,"content":"第二章正文。"}]');
    const cloudDraft = new URL(location.href).searchParams.has('cloud') ? {
      id: '00000000-0000-4000-8000-000000000006', sequence: 3, prompt: '',
      content: '另一台设备已经保存的草稿。', revision: 2, device_id: 'cloud-device',
    } : null;
    localStorage.setItem('chapters',JSON.stringify(initial));
    createRoot(document.getElementById('root')).render(<><RefreshPageButton /><Reader storyId="00000000-0000-4000-8000-000000000001" title="测试小说" initialSegments={initial} memoryRevision={withdrawalRevision} initialCloudDraft={cloudDraft} premise="两位成年朋友在雨夜重逢。" initQuickStart={quick} initAutoStart={quick} initialMemoryUpdate={withdrawalPending ? {sequence:7,status:'pending',rebuilding:true} : memoryParam === 'pending' ? {sequence:2,status:'pending'} : ['failed','prior'].includes(memoryParam) ? {sequence:2,status:'failed',failedSequence:memoryParam === 'prior' ? 1 : 2} : null} initialIsPublic={localStorage.getItem('public') === 'true'} initialChapter={Number(new URL(location.href).searchParams.get('chapter')) || undefined} preferInitialChapter={new URL(location.href).searchParams.get('view') === 'chapter'}/></>);
  `, loader: 'tsx', resolveDir: root }, bundle: true, write: false, format: 'iife', jsx: 'automatic', alias: { '@': root + '/src' }, define: { 'process.env.NEXT_PUBLIC_SUPABASE_URL': '"http://127.0.0.1:54321"', 'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': '"test-key"' }, plugins: [browserIntlFixture(), { name: 'mock-save', setup(build) {
    build.onResolve({ filter: /(actions|draft-upload)$/ }, args => /(?:ReaderClient|DraftConflictHistory|StoryShareModal|StoryRevisionPanel|FeedbackDialog)\.tsx$|\/restore-reader-draft\.ts$/.test(args.importer) ? { path: 'save', namespace: 'fixture' } : undefined);
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ loader: 'js', contents: `
      export async function trySaveSegment(...args){
        try { return {ok:true,chapter:await saveSegment(...args)}; } catch(error) { return {ok:false,error:error.message}; }
      }
      export async function saveSegment(story,content,prompt,sequence,id,_refresh,_review,prompt_request_ids,instruction_state){
        await new Promise(resolve=>setTimeout(resolve,200));
        (window.saveModes ||= []).push(_review ?? 'ordinary');
        if(window.failReviewSave){window.failReviewSave=false;throw new Error('REVIEW_REQUIRED')}
        if(window.failDatabaseSave){window.failDatabaseSave=false;throw new Error('SAVE_WRITE_FAILED')}
        if(window.requireSkipConfirmation && _review!=='confirmed-unreviewed')throw new Error('REVIEW_REQUIRED');
        const all=JSON.parse(localStorage.getItem('chapters'));
        const existing=all.find(item=>item.id===id);if(existing)return existing;
        const saved={id,content,sequence,prompt,prompt_request_ids,instruction_state,review_status:_review==='confirmed-unreviewed'?'skipped':'passed'};all.push(saved);localStorage.setItem('chapters',JSON.stringify(all));localStorage.setItem('public','false');
        if(window.failAfterSave){window.failAfterSave=false;throw new Error('lost save acknowledgement')}
        return saved;
      }
      export async function replaceSavedSegment(story,id,expectedContent,newContent,adoption,selectionPatch,revision){
        const all=JSON.parse(localStorage.getItem('chapters'));
        const chapter=all.find(item=>item.id===id);
        if(!chapter||chapter.content!==expectedContent)throw new Error('SOURCE_CHANGED');
        const response=await fetch('/fixture/replace-saved',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({story,id,sequence:chapter.sequence,newContent,adoption,revision})});
        if(!response.ok)throw new Error((await response.json()).error);
        chapter.content=newContent;localStorage.setItem('chapters',JSON.stringify(all));return chapter;
      }
      export async function tryReplaceSavedSegment(...args){
        if(window.failReviewedSave){const error=window.failReviewedSave;window.failReviewedSave=null;return {ok:false,error}}
        try{return {ok:true,segment:await replaceSavedSegment(...args)}}catch(error){return {ok:false,error:error.message}}
      }
      export async function saveDraftToCloud(story,draft){
        (window.cloudUploads ||= []).push(draft.content);
        if(window.failNextCloudUpload){window.failNextCloudUpload=false;return {success:false,conflict:false}}
        if(window.holdCloudUpload){await new Promise(resolve=>{window.releaseCloudUpload=resolve})}
        return {success:true,conflict:false,revision:(draft.cloudRevision||0)+1}
      }
      export async function resolveDraftConflict(){return {success:false,draft:null}}
      export async function listDraftConflicts(){return []}
      export async function readDraftConflict(){return null}
      export async function deleteCloudDraft(){return true}
      export async function getCloudDraft(){return null}
      export async function retryMemoryUpdate(){return {status:'complete'}}
      export async function wakeStuckMemoryJob(){return {status:'pending'}}
      export async function forceSkipMemory(story,sequence){window.skippedSequence=sequence;return {status:'complete'}}
      export async function getCommittedChapter(story,id,content,sequence){
        return JSON.parse(localStorage.getItem('chapters')).find(item=>item.id===id && item.content===content.trim() && item.sequence===sequence) || null;
      }
      export async function submitFeedback(){return {success:true}}
      export async function toggleStoryPublic(story,input){const isPublic=typeof input==='boolean'?input:input.isPublic;localStorage.setItem('public',String(isPublic));return {success:true,isPublic}}
      export async function getChapterVersions(){return JSON.parse(localStorage.getItem('chapterVersions') || '[]')}
      export async function getStoryShareStatus(){const isPublic=localStorage.getItem('public')==='true';return {isPublic,reason:isPublic?'':'章节记忆更新或连续性复核尚未完成。'}}
    ` }));
  } }] });
  const chapterRefinements = [];
  const generationInputs = [];
  const pendingCandidates = [];
  const cancellations = new Set();
  let releaseCancelledResponse;
  let releaseFirstResponse;
  const firstChunkShown = new Promise(resolve => { releaseFirstResponse = resolve; });
  let mode = 'success', reviewMode = 'complete', refineMode = 'target-missing', reviewDelay = false, requests = 0, reviews = 0, lastRequest = {}, lastReviewText = '';
  let paragraphIssue = '缺少具体事件', paragraphQuote = '草稿片段需要修改', passageMode = 'success';
  let paragraphReviewMode = 'higher';
  let reviewPreferences = '', reviewPreferencesVersion = 0;
  const passageRequests = [];
  let passageInput;
  const paragraphReviewRequests = [];
  // Exercise the real request validation and replacement contract for button clicks.
  const passageRoute = require('./load-ts.cjs')('src/app/api/refine/route.ts', {
    'server-only': {},
    '@/utils/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({data: {user: {id: 'owner'}}}) },
      from(table) {
        const filters = {};
        const query = { select: () => query, eq(key,value) { filters[key] = value; return query; },
          lt: () => query, order: () => query, limit: () => query, single: () => query.maybeSingle(), async maybeSingle() {
          return { data: table === 'stories' ? { premise: '测试原始设定' }
            : filters.id ? { content: passageInput.originalText } : { content: '第一章正文。' } };
        } };
        return query;
      },
    }) },
    '@/lib/ai-provider': { getAiModel: async () => ({model: {}}) },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ok: true, release: async () => {}}) },
    ai: { generateText: async params => {
      assert.ok(params.prompt.includes(paragraphIssue));
      assert.ok(params.prompt.includes(paragraphQuote));
      if (passageInput.replacementSegmentId) assert.ok(params.prompt.includes('第一章正文。'));
      await delay(300);
      if (passageMode === 'success') reviewMode = 'complete';
      return { finishReason: 'stop', text: JSON.stringify({
        old: passageMode === 'target-missing' ? '不存在的正文片段' : '草稿片段需要修改。', replacement: '草稿片段已经修复。',
      }) };
    } },
  });
  const pendingReviews = [];
  const reviewRequests = [];
  const reviewPayload = (score = 90, feedback = '通过') => ({
    final_score: score, base_score: 100, rubricVersion: CRITIC_RUBRIC_VERSION, reviewPreferencesVersion, evaluations: [], feedback, reviewStatus: 'complete', needsRevision: false,
    literaryScores: { prose: 88, continuity: 90, plotProgress: 85 }, plotEvidence: { quote: '正文证据', resolvedPromises: [] },
  });
  const savedBlockingReport = () => ({
    ...reviewPayload(58, '第二段仍需交代时间。'), needsRevision: true,
    paragraphComments: [{ paragraph: 2, quote: '后续既定事实', issue: '缺少时间交代', suggestion: '补充日期', severity: 'blocking' }],
  });
  const revisionReceipts = new Set(), reviewInputs = new WeakMap();
  const revisionKey = input => JSON.stringify([input.storyId, input.replacementSegmentId, input.sequence, input.text.trim()]);
  let reviewedWrites = 0;
  const sendReview = (res, result) => {
    const input = reviewInputs.get(res);
    if (!result.errorCode && !result.requirementConflict && input?.purpose === 'save' && result.reviewStatus === 'complete' && result.needsRevision === false) {
      result = { ...result, saveReviewReady: true };
    }
    if (input?.replacementSegmentId && result.reviewStatus === 'complete' &&
      (result.needsRevision === false || !!input.revisionSuggestion)) revisionReceipts.add(revisionKey(input));
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result));
  };
  const server = http.createServer(async (req, res) => {
    if (req.url === '/bundle.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].text); return; }
    if (req.url === '/styles.css') {
      res.setHeader('Content-Type', 'text/css');
      const legacyCss = path.join(root, '.next/static/css/app/layout.css');
      const cssDir = path.join(root, '.next/static/css');
      if (fs.existsSync(legacyCss)) {
        res.end(fs.readFileSync(legacyCss));
      } else if (fs.existsSync(cssDir)) {
        const files = fs.readdirSync(cssDir).filter(name => name.endsWith('.css')).sort();
        res.end(files.map(name => fs.readFileSync(path.join(cssDir, name), 'utf8')).join('\n'));
      } else {
        res.end('');
      }
      return;
    }
    if (req.url === '/api/gacha/start') {
      let body = ''; for await (const chunk of req) body += chunk;
      const { batchId, requests, onDemand } = JSON.parse(body);
      assert.equal(onDemand, true);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ batchId, requests })); return;
    }
    if (/^\/api\/gacha\/[^/]+\/cancel$/.test(req.url)) {
      res.setHeader('Content-Type', 'application/json'); res.end('{"success":true,"refunded":0}'); return;
    }
    if (req.url.includes('/generation-status')) {
      const id = new URL(req.url, 'http://localhost').searchParams.get('requestId');
      const attempt = cancellations.has(id) ? { id, status: 'succeeded', cancellation: 'cancelled' } : null;
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ active: null, attempt })); return
    }
    const cancelMatch = req.url.match(/generation-requests\/([^/]+)\/cancel$/);
    if (cancelMatch) {
      const requestId = cancelMatch[1];
      assert.equal(requestId, lastRequest.requestId);
      cancellations.add(requestId);
      releaseCancelledResponse?.();
      res.setHeader('Content-Type', 'application/json');
      res.writeHead(202);
      res.end(JSON.stringify({ requestId, result: 'requested', ledgerStatus: 'running' }));
      return;
    }
    if (req.url.endsWith('/generation-events')) { res.writeHead(204); res.end(); return }
    if (req.url === '/api/generate') {
      const thisMode = mode, number = ++requests;
      if (thisMode === 'insufficient') { res.writeHead(402, { 'Content-Type': 'application/json' }); res.end('{"error":"INSUFFICIENT_CREDITS"}'); return; }
      let body = ''; for await (const chunk of req) body += chunk;
      const input = JSON.parse(body);
      lastRequest = input;
      generationInputs.push(input);
      if (thisMode === 'gacha-busy' && input.variant === 'action') {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end('{"error":"GACHA_CANDIDATE_BUSY"}'); return;
      }
      if (thisMode === 'gacha-pending' || (thisMode === 'gacha-pick' && input.variant !== 'psychology')) {
        pendingCandidates.push({ input, res });
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.flushHeaders();
        return;
      }
      if (thisMode === 'snapshot-failure' || (thisMode === 'rule-gacha' && input.variant === 'psychology')) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end('{"error":"PROMPT_SNAPSHOT_UNAVAILABLE","retryable":true}'); return;
      }
      async function* source() {
        await delay(200);
        if (thisMode === 'over-capacity') {
          yield { type: 'text-delta', text: '追加文字超出了本章的正文字数限制。' };
          yield { type: 'finish', finishReason: 'stop' }; return;
        }
        if (thisMode === 'empty') { yield { type: 'finish', finishReason: 'stop' }; return; }
        if (thisMode === 'rule-echo') {
          yield { type: 'text-delta', text: lastRequest.continuation + '\n\n雪松的冷香中，空气仿佛凝固。  \r\n她打开旧账簿。\\\n硬换行后继续。' };
          yield { type: 'finish', finishReason: 'stop' }; return;
        }
        if (thisMode === 'rule-gacha' || thisMode === 'gacha-pick') {
          yield { type: 'text-delta', text: '雪松的冷香中，空气仿佛凝固。\n\n她核对了抽屉里的回执。' };
          yield { type: 'finish', finishReason: 'stop' }; return;
        }
        yield { type: 'text-delta', text: `第${number}次请求的第一段。雨落在车站的屋檐上，两位老朋友隔着水雾认出了彼此。\n\n` };
        if (number === 1) await firstChunkShown;
        else if (thisMode === 'slow') await new Promise(resolve => { releaseCancelledResponse = resolve; });
        else await delay(700);
        if (cancellations.has(input.requestId)) {
          yield { type: 'error', error: new GenerationMessage('GENERATION_CANCELLED') };
          return;
        }
        if (res.destroyed || thisMode === 'eof') return;
        yield { type: 'text-delta', text: '第二段随后送达，不需要等待整章才开始阅读。' };
        yield { type: 'finish', finishReason: thisMode === 'length' ? 'length' : 'stop' };
      }
      const response = chapterStreamResponse(source());
      res.writeHead(200, Object.fromEntries(response.headers));
      for await (const bytes of response.body) {
        if (res.destroyed) break;
        if (thisMode === 'eof' && new TextDecoder().decode(bytes).includes('"type":"error"')) break;
        res.write(bytes);
      }
      res.end(); return;
    }
    if (req.url === '/api/suggest-plot') { res.setHeader('Content-Type', 'application/json'); res.end('[]'); return; }
    if (req.url === '/api/stories/00000000-0000-4000-8000-000000000001/settings') {
      if (req.method === 'PATCH') {
        let body = ''; for await (const chunk of req) body += chunk;
        const update = JSON.parse(body);
        assert.equal(update.reviewPreferencesVersion, reviewPreferencesVersion);
        reviewPreferences = update.reviewPreferences.trim();
        reviewPreferencesVersion++;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ premise: '两位成年朋友在雨夜重逢。', outline: '第二章揭开旧信。', reviewPreferences, reviewPreferencesVersion })); return;
    }
    if (req.url.startsWith('/api/memory?')) { res.setHeader('Content-Type', 'application/json'); res.end('{"status":"complete"}'); return; }
    if (req.url === '/fixture/replace-saved') {
      let body = ''; for await (const chunk of req) body += chunk;
      const input = JSON.parse(body);
      const approved = !input.adoption?.reviewed && input.adoption?.paragraph === 1 && input.adoption.quote === paragraphQuote || revisionReceipts.has(revisionKey({storyId:input.story,replacementSegmentId:input.id,sequence:input.sequence,text:input.newContent}));
      res.setHeader('Content-Type', 'application/json');
      if (!approved) { res.statusCode=422; res.end('{"error":"REVIEW_REQUIRED"}'); return; }
      reviewedWrites++;
      res.end('{"ok":true}'); return;
    }
    if (req.url === '/api/evaluate') {
      let body = ''; for await (const chunk of req) body += chunk;
      const input = JSON.parse(body);
      if (input.purpose === 'paragraph') {
        paragraphReviewRequests.push(input);
        const scores = score => ({ score, literaryScores: { prose: score, continuity: score, plotProgress: score }, feedback: '段落点评', blocking: [] });
        const result = { rubricVersion: CRITIC_RUBRIC_VERSION, reviewPreferencesVersion, before: scores(82) };
        if (input.paragraph.replacement) Object.assign(result, {
          after: scores(paragraphReviewMode === 'lower' ? 67 : 91), comparison: '比较了原稿和改稿。', instructionMet: true, introducedBlocking: false,
        });
        if (result.after && paragraphReviewMode === 'fact-pending') {
          result.requirementsComplete = false;
          result.after.requirementFindings = [{ id: 'fact', source: 'continuation', range: 'chapter',
            quote: '保留原有柜门编号。', status: 'unverified', factEvidenceGap: 'currentQuote',
            detail: '缺少适用正文中同时写明对象和当前值的引文。' }];
        }
        res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result)); return;
      }
      reviews++;
      lastReviewText = input.text;
      reviewRequests.push(input);
      reviewInputs.set(res, input);
      if (reviewDelay) { pendingReviews.push({ res, input }); return; }
      if (reviewMode === 'saved-blocking' && input.revisionSuggestion) { sendReview(res, savedBlockingReport()); return; }
      if (reviewMode === 'unknown') { sendReview(res, {...reviewPayload(), feedback: '待补证', errorCode:'REQUIREMENTS_UNVERIFIED'}); return; }
      if (reviewMode === 'passes') { sendReview(res, reviewPayload()); return; }
      if (reviewMode === 'lower-same-blocker') {
        sendReview(res, { ...reviewPayload(65), needsRevision: true,
          requestAdherence: { followed: false, detail: '草稿没有落实具体要求。' } });
        return;
      }
      if (reviewMode === 'preflight') {
        sendReview(res, input.purpose === 'save' ? {
          ...reviewPayload(0, '请先生成或补齐本章计划，再重新质检。'),
          reviewStatus: 'incomplete', needsRevision: true, retryable: false, errorCode: 'CHAPTER_PLAN_MISSING',
        } : reviewPayload(90, '独立点评已返回。'));
        return;
      }
      sendReview(res, reviewMode === 'complete' ? reviewPayload()
        : reviewMode === 'needs-revision' ? {
          ...reviewPayload(70, '问题片段需要修改'), needsRevision: true,
          evaluations: [{ rule: '缺乏铺垫与设定', violated: true, detail: '草稿片段需要修改', deduction: 30 }],
          paragraphComments: [{ paragraph: 1, quote: paragraphQuote, issue: paragraphIssue, suggestion: '补充事件起因', severity: 'major' }],
          paragraphScores: [{ paragraph: 1, score: 82, literaryScores: { prose: 82, continuity: 82, plotProgress: 82 } }],
          requestAdherence: { followed: false, detail: '草稿没有落实具体要求。' },
        } : { final_score: 0, base_score: 100, evaluations: [], feedback: '未完成评审，请重试。', reviewStatus: 'incomplete', needsRevision: true });
      return;
    }
    if (req.url === '/api/refine') {
      let body = ''; for await (const chunk of req) body += chunk;
      const input = JSON.parse(body);
      if (input.scope === 'passage' || input.evidence) {
        passageInput = input;
        passageRequests.push(input);
        const response = await passageRoute.POST(new Request('http://localhost/api/refine', {method: 'POST', body}));
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(await response.text());
        return;
      }
      chapterRefinements.push(input);
      assert.equal(input.scope, 'chapter');
      assert.equal(input.storyId, '00000000-0000-4000-8000-000000000001');
      assert.equal(input.sequence, 14);
      const feedback = JSON.parse(input.feedback);
      assert.equal(feedback.evaluations[0].rule, '缺乏铺垫与设定');
      assert.equal(feedback.paragraphComments[0].suggestion, '补充事件起因');
      assert.equal(feedback.requestAdherence.followed, false);
      res.setHeader('Content-Type', 'application/json');
      if (refineMode === 'target-missing') { res.statusCode = 422; res.end('{"error":"TARGET_NOT_UNIQUE"}'); }
      else {
        if (refineMode === 'success-pass') reviewMode = 'passes';
        if (refineMode === 'success-lower') reviewMode = 'lower-same-blocker';
        const updated = input.originalText.replace('草稿片段需要修改。', '草稿片段已经修复。');
        res.end(JSON.stringify({ content: updated === input.originalText ? updated + '再次修订。' : updated }));
      }
      return;
    }
    res.setHeader('Content-Type', 'text/html'); res.end('<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><body class="bg-stone-50"><main class="max-w-6xl mx-auto px-3 sm:px-4 pt-4 relative"><div id="root"></div></main><script src="/bundle.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    const _newContext = browser.newContext.bind(browser);
    browser.newContext = async (opts) => {
      const ctx = await _newContext(opts);
      if (!process.argv.includes('--immersive')) await ctx.addInitScript(() => localStorage.setItem('novel_reader_mode', 'professional'));
      return ctx;
    };
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(error.stack || error.message));
    if (process.argv.includes('--polish-only')) {
      const raw = fs.readFileSync(path.join(root, '.test-artifacts/discipline-bench/sp-live.json'));
      assert.equal(require('node:crypto').createHash('sha256').update(raw).digest('hex'),
        'ac7198feaac0a09d3eec2c720326108fa3da5ba03c9cf0d808e05402f1267f4a');
      const rows = JSON.parse(raw);
      const key = 'novel-draft:00000000-0000-4000-8000-000000000001';
      for (const row of rows) {
        const changed = !!row.result?.changed;
        const actions = changed ? ['keep', 'adopt'] : ['none'];
        if (changed && !rows.slice(0, rows.indexOf(row)).some(r => r.result?.changed)) actions.push('edit', 'pending');
        for (const action of actions) {
          const reader = await browser.newPage({ viewport: { width: action === 'adopt' ? 390 : 1100, height: 900 } });
          reader.setDefaultTimeout(6000);
          reader.on('pageerror', error => errors.push(error.message));
          await reader.route('**/api/generate', async route => {
            async function* source() {
              yield { type: 'text-delta', text: row.draftText };
              if (changed) yield { type: 'polish-candidate', text: row.result.text };
              yield { type: 'finish', finishReason: 'stop' };
            }
            const response = chapterStreamResponse(source());
            await route.fulfill({ status: 200, headers: Object.fromEntries(response.headers), body: await response.text() });
          });
          await reader.goto('http://127.0.0.1:' + server.address().port);
          await reader.getByRole('button', { name: '创作第 3 章' }).click();
          const edit = reader.getByRole('button', { name: '直接编辑草稿' });
          const editor = reader.getByRole('textbox', { name: '编辑未提交章节草稿' });
          const preview = reader.getByText('查看润色建议（当前保留初稿）');
          const stored = text => reader.waitForFunction(({key, text}) =>
            JSON.parse(localStorage.getItem(key) || 'null')?.content === text, {key, text});
          await edit.click();
          assert.equal(await editor.inputValue(), row.draftText);
          await stored(row.draftText);
          assert.equal(await preview.count(), Number(changed));
          let expected = row.draftText;
          if (changed) {
            await preview.click();
            if (action === 'edit') {
              expected += '手工更新。';
              await editor.fill(expected);
            } else if (action !== 'pending') {
              if (action === 'adopt') expected = row.result.text;
              await reader.getByRole('button', { name: action === 'adopt' ? '采用润色稿' : '保留初稿', exact: true }).click();
            }
            if (action !== 'pending') await preview.waitFor({state: 'detached'});
            assert.equal(await editor.inputValue(), expected);
            await stored(expected);
          }
          await reader.reload();
          await edit.click();
          assert.equal(await editor.inputValue(), expected);
          assert.equal(await preview.count(), 0);
          await reader.close();
          console.log('PASS', row.id, action);
        }
      }
      assert.deepEqual(errors, []);
      return;
    }
    if (process.argv.includes('--story-revision-only')) {
      await checkStoryRevisionTimeout(browser, `http://127.0.0.1:${server.address().port}`);
      console.log('PASS: whole-story revision timeout, chapter retry, and guarded candidate adoption.');
      return;
    }
    if (process.argv.includes('--withdrawal-only')) {
      await checkWithdrawal(browser, `http://127.0.0.1:${server.address().port}`, errors);
      assert.deepEqual(errors, []);
      console.log('PASS: withdrawal and restoration UI, chapter-7 impact link, archived prompt history, and unsynced draft at 390px.');
      return;
    }
    page.on('console', message => { if (message.type() === 'error') console.error('browser console:', message.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    if (process.argv.includes('--writing-flow')) {
      await require('./writing-flow-browser.cjs')(page, reviewPayload);
      assert.deepEqual(errors, []);
      return;
    }
    if (process.argv.includes('--immersive')) {
      releaseFirstResponse();
      page.setDefaultTimeout(8000);
      const button = name => page.getByRole('button', { name, exact: true }).first();
      const generate = async name => {
        const before = requests;
        await button(name).click();
        await button('取消生成').waitFor({ state: 'hidden' });
        await button('换一个').waitFor();
        assert.equal(requests, before + 1);
      };
      const save = async () => {
        await button('创作菜单').click();
        await page.getByRole('menuitem', { name: /^完成第/ }).click();
      };
      const modes = () => page.evaluate(() => window.saveModes || []);
      await generate('创作第 3 章');
      assert.equal(lastRequest.continuationLength, undefined);
      assert.equal(await button('200–400 字').count(), 0);
      await generate('继续写第 3 章');
      assert.equal(lastRequest.continuationLength, undefined);
      const base = lastRequest.continuation;
      await generate('换一个');
      assert.equal(lastRequest.continuation, base);
      await page.getByText('2 / 2', { exact: true }).last().waitFor();
      await button('上一个候选').click();
      await page.getByText(/第2次请求的第一段/).first().waitFor();
      await button('撤销上次续写').click();
      await generate('继续写第 3 章');
      assert.equal(lastRequest.continuationLength, undefined);
      assert.equal(lastRequest.continuation, base);
      assert.equal(reviews,0,'writing, switching and undo do not run chapter review');
      await save();
      await button('创作第 4 章').waitFor();
      assert.deepEqual(reviewRequests.map(req=>req.purpose),['save']);
      assert.equal(requests, 4);
      assert.deepEqual(await modes(), ['ordinary']);
      await generate('创作第 4 章');
      reviewMode = 'needs-revision';
      await save();
      await button('查看详情').waitFor();
      await generate('继续写第 4 章');
      assert.equal(await button('查看详情').count(), 0);
      await save();
      await button('跳过质检保存').click();
      await button('确认跳过并保存').waitFor();
      assert.deepEqual(await modes(), ['ordinary']);
      await button('确认跳过并保存').click();
      await button('创作第 5 章').waitFor();
      assert.deepEqual(await modes(), ['ordinary', 'confirmed-unreviewed']);
      assert.match(await page.evaluate(() => JSON.parse(localStorage.chapters).at(-1).content), /第6次请求/);
      await generate('创作第 5 章');
      reviewMode = 'unknown';
      const fixesBefore = chapterRefinements.length + passageRequests.length;
      await save();
      await button('重新质检并保存').waitFor();
      assert.equal(await button('AI 修复').count(),0);
      assert.deepEqual(await modes(), ['ordinary','confirmed-unreviewed']);
      await button('查看详情').click();
      await page.locator('#critic-toggle-btn').waitFor();
      await page.locator('#critic-re-eval-btn').waitFor();
      assert.equal(await page.locator('#critic-auto-refine-btn').count(),0);
      assert.doesNotMatch(await page.locator('body').innerText(),/修订已通过|已通过保存审核|本章质检通过/);
      assert.equal(chapterRefinements.length + passageRequests.length,fixesBefore);
      assert.deepEqual(errors, []);
      reviewMode = 'passes';
      const quick = await browser.newPage({ viewport: { width: 390, height: 800 } });
      quick.setDefaultTimeout(7000);
      const openingNumber = requests + 1;
      await quick.goto(new URL('/?quick', page.url()).href);
      await quick.getByRole('button', { name: '换一个' }).waitFor();
      assert.equal(requests, openingNumber);
      assert.equal(lastRequest.continuationLength, undefined);
      assert.equal(lastRequest.stage, undefined);
      await quick.route('**/api/suggest-plot', route => {
        assert.match(route.request().postDataJSON().draftTail, new RegExp(`第${openingNumber}次请求`));
        return route.fulfill({ json: ['旧友拿出信封'] });
      });
      await quick.getByRole('button', { name: '灵感', exact: true }).click();
      await quick.getByRole('button', { name: '旧友拿出信封' }).click();
      await quick.getByRole('button', { name: '继续写第 1 章' }).first().click();
      await quick.getByRole('button', { name: '换一个' }).waitFor();
      let selection;
      await quick.route('**/api/rewrite-selection', route => {
        selection = route.request().postDataJSON();
        return route.fulfill({ json: { replacement: '他接过信封。' } });
      });
      const response = quick.waitForResponse('**/api/rewrite-selection');
      await quick.locator('summary').filter({hasText:require('../messages/zh.json').Reader.flavorLabel}).click();
      await quick.getByRole('button', { name: /柔情/ }).click();
      await response;
      assert.equal(lastRequest.continuationLength, undefined);
      assert.match(selection.selectedText, new RegExp(`第${openingNumber + 1}次请求`));
      assert.doesNotMatch(selection.selectedText, new RegExp(`第${openingNumber}次请求`));
      await quick.close();
      const edited = await browser.newPage();
      edited.setDefaultTimeout(7000);
      await edited.goto(new URL('/?quick', page.url()).href);
      await edited.getByRole('button', { name: '换一个' }).waitFor();
      const output = requests;
      const alternate = '换个开头，先写初雪。';
      await edited.locator('#chapter-instruction').fill(alternate);
      mode = 'length';
      await edited.getByRole('button', { name: '换一个' }).click();
      await edited.getByText(new RegExp('第'+(output+1)+'次请求')).first().waitFor();
      await edited.getByText(new RegExp('第'+output+'次请求')).first().waitFor();
      assert.equal(await edited.locator('#chapter-instruction').inputValue(), alternate);
      mode = 'insufficient';
      const denied = edited.waitForResponse('**/api/generate');
      await edited.getByRole('button', { name: '换一个' }).click();
      assert.equal((await denied).status(), 402);
      await edited.getByRole('button', { name: '直接编辑草稿' }).click();
      const editor = edited.locator('#draft-editor');
      assert.match(await editor.inputValue(), new RegExp(`第${output}次请求`));
      await editor.fill('这是手动修改的正文。');
      assert.equal(await edited.getByRole('button', { name: '换一个' }).count(), 0);
      await edited.close();
      console.log('PASS: immersive continuation, candidates, undo, reviewed and confirmed saves, stale review, details');
      return;
    }
    await page.getByText('已保存 2 章').waitFor({ timeout: 10000 }).catch(async error => {
      console.error('reader did not mount:', await page.locator('body').innerText(), errors);
      throw error;
    });
    await page.locator('#story-settings-btn').click();
    const settingsPanel = page.getByRole('dialog', { name: '我的设定' });
    await settingsPanel.getByText('两位成年朋友在雨夜重逢。').waitFor();
    await settingsPanel.getByText('第二章揭开旧信。').waitFor();
    await settingsPanel.getByRole('button', { name: '关闭我的设定' }).click();
    assert.match(await page.locator('#critic-toggle-btn').innerText(), /生成逐段意见/);
    const saved = () => page.getByText('本章已保存，可以继续创作。', { exact: true }).waitFor();
    const count = () => page.evaluate(() => JSON.parse(localStorage.getItem('chapters')).length);
    const saveCurrentDraft = async () => {
      await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).click();
      await saved();
    };
    await page.getByRole('button', { name: '上一章' }).click();
    await page.reload(); await page.getByRole('heading', { name: '第 1 章', exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    const promptTrigger = page.getByRole('button', { name: '生成提示词', exact: true });
    let overviewCalls = 0, detailCalls = 0;
    const promptRecord = {
      request_id: '00000000-0000-4000-8000-000000000005', mode: 'chapter', created_at: '2026-11-19T08:00:00Z',
      stage: null, variant: null, model: 'fixture-model', is_default: true, supplemental_instruction: '',
      system_version: '0123456789abcdef', author_instruction: '默认创作指令',
    };
    await page.route('**/chapters/one/prompts*', route => {
      if (!new URL(route.request().url()).searchParams.has('requestId')) {
        overviewCalls++;
        return route.fulfill({ json: { history: { requests: [promptRecord, {
          ...promptRecord, request_id: '00000000-0000-4000-8000-000000000006', mode: 'continuation', supplemental_instruction: '把旧回执交给侦探',
        }], incomplete: false, legacyInstruction: null } } });
      }
      assert.equal(new URL(route.request().url()).searchParams.get('requestId'), '00000000-0000-4000-8000-000000000006');
      if (++detailCalls === 1) return route.fulfill({ status: 503, json: { error: 'PROMPT_SNAPSHOT_UNAVAILABLE' } });
      return route.fulfill({ json: { detail: { system_prompt: '原始系统提示', generation_prompt: '第一行\n  第二行' } } });
    });
    assert.equal(overviewCalls, 0);
    await promptTrigger.focus();
    await page.keyboard.press('Enter');
    const promptPanel = page.getByRole('dialog', { name: '生成提示词' });
    await promptPanel.getByText('系统默认', { exact: true }).waitFor();
    assert.equal(detailCalls, 0);
    assert.equal(await promptPanel.getByText('把旧回执交给侦探').count(), 0);
    await promptPanel.getByRole('combobox', { name: '生成记录' }).selectOption({ label: '第 1 次续写' });
    await promptPanel.getByText('把旧回执交给侦探').waitFor();
    await promptPanel.getByText('发送给模型的提示词', { exact: true }).focus();
    await page.keyboard.press('Enter');
    await promptPanel.getByRole('alert').filter({ hasText: '暂时无法读取提示词原文。' }).waitFor();
    await promptPanel.getByRole('button', { name: '重试' }).press('Enter');
    const context = promptPanel.getByText(/第一行\s+第二行/);
    await context.waitFor();
    assert.equal(await context.textContent(), '第一行\n  第二行');
    assert.equal(detailCalls, 2);
    const bounds = await promptPanel.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
    await page.keyboard.press('Escape');
    await promptPanel.waitFor({ state: 'hidden' });
    assert.equal(await promptTrigger.evaluate(button => document.activeElement === button), true);
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.getByRole('button', { name: /前往最新章节/ }).click();
    await page.getByRole('button', { name: '创作第 3 章' }).click();
    await page.getByText(/第1次请求的第一段/).waitFor();
    assert.equal(await page.getByRole('button', { name: '取消生成', exact: true }).isVisible(), true);
    assert.ok(!(await page.locator('article').innerText()).includes('第二段随后'));
    releaseFirstResponse();
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).waitFor();
    assert.equal(await page.getByRole('button', { name: /跳过记忆提取/ }).count(), 0);
    assert.equal(await count(), 2);
    await saveCurrentDraft(); assert.equal(await count(), 3);
    assert.equal(lastRequest.sequence, 3); assert.match(lastRequest.instruction, /继续推进剧情/);
    assert.equal(lastRequest.isDefaultInstruction, true);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('chapters')).at(-1).prompt_request_ids), [lastRequest.requestId]);

    const reviewsBeforeDisconnect = reviews;
    mode = 'eof'; await page.getByRole('button', { name: '创作第 4 章' }).click();
    await page.getByRole('button', { name: /^(接着写本章|继续写第 \d+ 章)$/ }).first().waitFor();
    assert.equal(reviews, reviewsBeforeDisconnect, 'a stream without a finish event must not start review');
    await page.locator('[data-generation-notice=ready]').filter({ hasText: '生成连接中断' }).waitFor();
    assert.equal(await count(), 3); await delay(350);
    await page.reload(); await page.getByText(/第2次请求的第一段/).waitFor(); assert.match(await page.locator('article').innerText(), /第2次请求的第一段/);
    assert.equal(requests, 2);
    const firstContinuation = lastRequest;
    mode = 'success';
    await page.locator('#chapter-instruction').fill('交代接头人的来历');
    await page.getByRole('button', { name: /^(接着写本章|继续写第 \d+ 章)$/ }).first().click();
    await saveCurrentDraft(); assert.equal(await count(), 4); assert.match(lastRequest.continuation, /第2次请求的第一段/);
    assert.equal(lastRequest.previousRequestId, firstContinuation.requestId);
    assert.equal(lastRequest.supplementalInstruction, '交代接头人的来历');
    assert.equal(lastRequest.instruction, '交代接头人的来历');
    assert.equal(lastRequest.legacyInstruction, '');
    assert.deepEqual(lastRequest.promptRequestIds, [firstContinuation.requestId]);
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('chapters')).at(-1).prompt_request_ids), [firstContinuation.requestId, lastRequest.requestId]);
    assert.match(await page.locator('article').innerText(), /第2次请求的第一段/);
    assert.match(await page.locator('article').innerText(), /第3次请求的第一段/);

    mode = 'empty'; await page.getByRole('button', { name: '创作第 5 章' }).click();
    await page.locator('[data-generation-notice=ready]').filter({ hasText: '没有收到正文' }).waitFor();
    assert.equal(await count(), 4);
    mode = 'success'; await page.getByRole('button', { name: '重试本章', exact: true }).first().click(); await saveCurrentDraft(); assert.equal(await count(), 5);

    mode = 'slow'; await page.getByRole('button', { name: '创作第 6 章' }).click();
    await page.getByText(/第6次请求的第一段/).waitFor(); await page.getByRole('button', { name: '取消生成', exact: true }).click();
    await page.locator('[data-generation-notice=ready]').filter({ hasText: '已取消生成' }).waitFor();
    assert.equal(await count(), 5); await delay(350);
    fs.mkdirSync(path.join(root, '.test-artifacts'), { recursive: true });
    await page.screenshot({ path: path.join(root, '.test-artifacts/reader-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(root, '.test-artifacts/reader-mobile.png'), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.reload(); await saveCurrentDraft(); assert.equal(await count(), 6);

    mode = 'success'; await page.evaluate(() => { window.failAfterSave = true; });
    await page.getByRole('button', { name: '创作第 7 章' }).click();
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).click();
    await saved(); assert.equal(await count(), 7);
    assert.ok(reviews > 0);
    reviewMode = 'incomplete';
    await page.getByRole('button', { name: '创作第 8 章' }).click();
    const incompleteBefore = reviews;
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).click();
    await page.getByRole('button', { name: '未完成评审' }).waitFor();
    assert.equal(reviews, incompleteBefore+1);
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).waitFor({ timeout: 15000 });
    assert.equal(await count(), 7);
    reviewMode = 'complete';
    await saveCurrentDraft(); assert.equal(await count(), 8);
    await page.getByRole('button', { name: '创作第 9 章' }).click();
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).waitFor();
    await page.evaluate(() => { window.failReviewSave = true; });
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).click();
    await page.getByRole('button', { name: '重新质检并保存' }).first().waitFor();
    const beforeRetryReviews = reviews;
    await page.getByRole('button', { name: '重新质检并保存' }).first().click();
    await saved(); assert.equal(await count(), 9); assert.ok(reviews > beforeRetryReviews);
    await page.getByRole('button', { name: '创作第 10 章' }).click();
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).waitFor();
    await page.evaluate(() => { window.failDatabaseSave = true; });
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).click();
    await page.getByText(/数据库拒绝了章节提交/).waitFor();
    assert.equal(await count(), 9);
    await page.getByRole('button', { name: '重试保存', exact: true }).first().click();
    await saved(); assert.equal(await count(), 10);
    mode = 'success'; await page.getByRole('button', { name: '创作第 11 章' }).click();
    await page.getByRole('button', { name: '直接编辑草稿' }).waitFor();
    const beforeEditReviews = reviews;
    await page.getByRole('button', { name: '直接编辑草稿' }).click();
    const draftEditor = page.getByRole('textbox', { name: '编辑未提交章节草稿' });
    await draftEditor.fill((await draftEditor.inputValue()) + '\n手工补充的转折。');
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).click();
    await saved(); assert.equal(await count(), 11);
    assert.ok(reviews > beforeEditReviews);
    assert.match(await page.evaluate(() => JSON.parse(localStorage.getItem('chapters')).at(-1).content), /手工补充的转折/);
    await page.evaluate(() => localStorage.setItem('public', 'true'));
    await page.reload();
    await page.evaluate(() => { localStorage.setItem('public', 'false'); window.dispatchEvent(new Event('focus')); });
    await page.getByRole('button', { name: '分享', exact: true }).waitFor();
    await page.evaluate(() => { localStorage.setItem('public', 'true'); window.dispatchEvent(new Event('focus')); });
    await page.getByRole('button', { name: '已公开分享' }).click();
    await page.getByText('专属分享链接').waitFor();
    await page.getByRole('button', { name: '关闭分享' }).click();
    await page.getByRole('button', { name: '创作第 12 章' }).click();
    await saveCurrentDraft(); assert.equal(await count(), 12);
    await page.getByRole('button', { name: '分享', exact: true }).click();
    await page.getByText('章节记忆更新或连续性复核尚未完成。').waitFor();
    assert.equal(await page.getByText('专属分享链接').count(), 0);
    await page.getByRole('button', { name: '关闭分享' }).click();

    await page.getByRole('button', { name: '创作第 13 章' }).click();
    await page.getByRole('button', { name: '直接编辑草稿' }).waitFor();
    await page.getByRole('button', { name: '直接编辑草稿' }).click();
    const changingDraft = page.getByRole('textbox', { name: '编辑未提交章节草稿' });
    await changingDraft.fill((await changingDraft.inputValue()) + '\n复核前的编辑。');
    reviewDelay = true;
    await page.getByRole('button', { name: /^完成第 \d+ 章$/ }).click();
    for (let i = 0; pendingReviews.length < 1 && i < 100; i++) await delay(50);
    assert.equal(pendingReviews.length, 1);
    const busyUrl = page.url();
    await page.getByRole('button', { name: '刷新', exact: true }).click();
    await page.getByText('当前操作尚未完成，请等待完成或停止生成后再刷新。').waitFor();
    assert.equal(page.url(), busyUrl);
    await changingDraft.fill((await changingDraft.inputValue()) + '\n复核期间的新编辑。');
    sendReview(pendingReviews.shift().res, reviewPayload());
    await page.getByText('复核期间草稿已改变，本次未保存。请重新质检当前正文。').waitFor();
    assert.equal(await count(), 12, 'an older reviewed snapshot must not be saved');
    assert.match(await changingDraft.inputValue(), /复核期间的新编辑/);
    reviewDelay = false;
    await saveCurrentDraft(); assert.equal(await count(), 13);
    assert.match(await page.evaluate(() => JSON.parse(localStorage.getItem('chapters')).at(-1).content), /复核期间的新编辑/);

    reviewDelay = true;
    const reviewsBeforeClose = reviews;
    await page.locator('#critic-toggle-btn').click();
    assert.equal(reviews, reviewsBeforeClose, 'closing the panel must not start another review');
    await page.locator('#critic-toggle-btn').click();
    for (let i = 0; pendingReviews.length < 1 && i < 100; i++) await delay(50);
    assert.equal(pendingReviews.length, 1);
    await page.getByRole('button', { name: '上一章' }).click();
    await page.locator('#critic-re-eval-btn').click();
    // Navigation must not start a second model request or discard a report
    // when the author returns to the chapter that is already being reviewed.
    await delay(250);
    assert.equal(pendingReviews.length, 1);
    assert.equal(pendingReviews[0].input.sequence, 13);
    await page.getByRole('button', { name: '下一章', exact: true }).click();
    await page.locator('#critic-re-eval-btn').click();
    await delay(250);
    assert.equal(pendingReviews.length, 1);
    const reviewsBeforeReuse = reviews;
    sendReview(pendingReviews.shift().res, {
      ...reviewPayload(91, '第十三章的复核'),
      literaryScores: { prose: 95, continuity: 89, plotProgress: 88 },
      literaryEvidence: { prose: { quote: '复核期间的新编辑。', detail: '这一句准确交代了编辑发生的时点。' } },
      unverifiedHighScores: ['continuity'],
      plotEvidence: { quote: '', resolvedPromises: [] },
    });
    const chapterReview = page.locator('#critic-panel');
    await chapterReview.getByText('第十三章的复核').waitFor();
    await chapterReview.getByText('点评已完成').waitFor();
    assert.doesNotMatch(await chapterReview.innerText(),/本章已通过保存审核/);
    await chapterReview.getByRole('button', { name: '高级诊断信息' }).click();
    await chapterReview.locator('blockquote').filter({ hasText: '复核期间的新编辑。' }).waitFor();
    await chapterReview.getByText('这一句准确交代了编辑发生的时点。').waitFor();
    await chapterReview.getByText('高分引文未能在本章核实。').waitFor();
    assert.equal(reviews, reviewsBeforeReuse, 'reuse the active review and skip the superseded queued review');

    await page.getByRole('button', { name: '上一章' }).click();
    await page.locator('#critic-re-eval-btn').click();
    for (let i = 0; pendingReviews.length < 1 && i < 100; i++) await delay(50);
    assert.equal(pendingReviews.length, 1);
    assert.equal(pendingReviews[0].input.sequence, 12);
    const denied = pendingReviews.shift().res;
    denied.writeHead(429, { 'Content-Type': 'application/json' });
    denied.end(JSON.stringify({ error: 'AI_CONCURRENCY_LIMITED' }));
    await page.locator('#critic-panel').getByText('已有质检或修订在进行，请等当前任务完成后再试。', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('novel_eval_00000000-0000-4000-8000-000000000001')).result.feedback), '第十三章的复核');
    assert.equal(await page.locator('#critic-panel').getByText('第十三章的复核').count(), 0);
    await page.locator('#critic-re-eval-btn').click();
    for (let i = 0; pendingReviews.length < 1 && i < 100; i++) await delay(50);
    assert.equal(pendingReviews.length, 1);
    assert.equal(pendingReviews[0].input.sequence, 12);
    sendReview(pendingReviews.shift().res, {
      ...reviewPayload(92, '当前章节的复核'), rubricIncomplete: true, needsRevision: true,
      paragraphComments: [{ paragraph: 1, quote: '正文证据', issue: '可以交代道具来源', suggestion: '补一处简短的动作', severity: 'major' }],
    });
    await page.locator('#critic-panel').getByText('待评分', { exact: true }).waitFor();
    await page.locator('#critic-panel').getByText('可以交代道具来源').waitFor();
    assert.equal(await page.locator('#critic-panel').getByText('92/100', { exact: true }).count(), 0);
    await page.locator('#critic-re-eval-btn').click();
    for (let i = 0; pendingReviews.length < 1 && i < 100; i++) await delay(50);
    sendReview(pendingReviews.shift().res, reviewPayload(92, '当前章节的复核'));
    await page.locator('#critic-panel').getByText('当前章节的复核').waitFor();
    assert.equal(await page.locator('#critic-re-eval-btn').count(), 0, 'completed review must not offer another generation for unchanged text');

    reviewDelay = false;
    reviewMode = 'needs-revision';
    await page.addInitScript(() => localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
      id: '00000000-0000-4000-8000-000000000014', sequence: 14, prompt: '测试草稿',
      content: '草稿片段需要修改。后续既定事实保持一致。', cloudRevision: 0, deviceId: 'browser-test', localDirty: true,
    })));
    await page.reload();
    await page.getByText('草稿片段需要修改。后续既定事实保持一致。').waitFor();
    await page.locator('#critic-toggle-btn').click();
    await page.locator('#critic-auto-refine-btn').waitFor();
    await page.locator('#critic-panel').getByText('缺少具体事件').waitFor();
    await page.locator('#critic-panel').getByRole('button', { name: '定位正文', exact: true }).click();
    await page.locator('#critic-auto-refine-btn').click();
    const batchPreview = page.getByRole('region', { name: '整章修订预览' });
    await batchPreview.getByText('复检完成，可查看并决定是否采纳。').waitFor();
    assert.equal(chapterRefinements.length,0);
    assert.equal(passageRequests.length,1);
    assert.equal(lastReviewText,'草稿片段已经修复。后续既定事实保持一致。');
    assert.match(await page.locator('article').innerText(),/草稿片段需要修改/);
    await batchPreview.getByRole('button',{name:'采纳修订'}).click();
    await page.locator('article').getByText('草稿片段已经修复。后续既定事实保持一致。').waitFor();
    await page.getByRole('button',{name:'撤销上次草稿修改'}).click();
    await page.locator('article').getByText('草稿片段需要修改。后续既定事实保持一致。').waitFor();
    reviewMode = 'needs-revision';
    await page.locator('#critic-re-eval-btn').click();
    await page.locator('#critic-auto-refine-btn').click();
    await batchPreview.getByRole('button',{name:'采纳修订'}).click();
    assert.equal(passageRequests.length,2);
    assert.equal(chapterRefinements.length,0);
    mode = 'insufficient';
    await page.getByRole('button', { name: /^(接着写本章|继续写第 \d+ 章)$/ }).first().click();
    await page.locator('[data-generation-notice=ready]').getByText(/创作额度不足/).waitFor();
    assert.match(await page.locator('article').innerText(), /草稿片段已经修复/);
    const blockedPage = await browser.newPage();
    await blockedPage.addInitScript(() => localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
      id: '00000000-0000-4000-8000-000000000014', sequence: 3, prompt: '测试草稿',
      content: '待续正文。', cloudRevision: 0, deviceId: 'browser-test', localDirty: true,
    })));
    await blockedPage.goto(`http://127.0.0.1:${server.address().port}?memory=failed`);
    await blockedPage.getByText('待续正文。').waitFor();
    await blockedPage.getByText('记忆更新失败', { exact: true }).first().waitFor();
    assert.equal(await blockedPage.getByRole('button', { name: '记忆更新失败' }).isDisabled(), true);
    await blockedPage.getByRole('button', { name: /重试记忆/ }).click();
    await blockedPage.getByRole('button', { name: /^(接着写本章|继续写第 \d+ 章)$/ }).first().waitFor();
    assert.equal(await blockedPage.getByRole('button', { name: /^(接着写本章|继续写第 \d+ 章)$/ }).first().isEnabled(), true);
    mode = 'success';
    await blockedPage.getByRole('button', { name: /^(接着写本章|继续写第 \d+ 章)$/ }).first().click();
    await blockedPage.getByText(/次请求的第一段/).waitFor();
    assert.match(lastRequest.continuation, /待续正文/);
    await blockedPage.close();
    const priorFailurePage = await browser.newPage();
    await priorFailurePage.addInitScript(() => localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
      id: '00000000-0000-4000-8000-000000000016', sequence: 3, prompt: '等待前章记忆',
      content: '等待前章记忆的草稿。', cloudRevision: 0, deviceId: 'browser-test', localDirty: true,
    })));
    let priorMemoryPending = true;
    await priorFailurePage.route('**/api/memory?**', route => route.fulfill({ json: { status: priorMemoryPending ? 'pending' : 'complete' } }));
    await priorFailurePage.goto(`http://127.0.0.1:${server.address().port}?memory=prior`);
    await priorFailurePage.getByRole('button', { name: '强制跳过', exact: true }).click();
    const skipDialog = priorFailurePage.getByRole('dialog', { name: '强制跳过' });
    await skipDialog.getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(await priorFailurePage.evaluate(() => window.skippedSequence), undefined);
    await priorFailurePage.getByRole('button', { name: '强制跳过', exact: true }).click();
    await skipDialog.getByRole('button', { name: '强制跳过', exact: true }).click();
    await priorFailurePage.getByRole('button', { name: '记忆更新中…', exact: true }).waitFor();
    assert.equal(await priorFailurePage.evaluate(() => window.skippedSequence), 1);
    assert.equal(await priorFailurePage.getByRole('button', { name: '记忆更新中…', exact: true }).isDisabled(), true);
    priorMemoryPending = false;
    await priorFailurePage.getByRole('button', { name: /^(接着写本章|继续写第 \d+ 章)$/ }).first().waitFor({ timeout: 10000 });
    await priorFailurePage.close();

    const rebuildingPage = await browser.newPage();
    let progress = { status: 'pending', pendingSequence: 1, jobStatus: 'running' };
    await rebuildingPage.route('**/api/memory?**', route => route.fulfill({ json: progress }));
    await rebuildingPage.goto(`http://127.0.0.1:${server.address().port}?memory=pending`);
    await rebuildingPage.getByText('正在更新第 1 章，共 2 章。', {exact: true}).waitFor();
    await rebuildingPage.evaluate(() => {
      const now = Date.now.bind(Date);
      Date.now = () => now() + 4 * 60 * 1000;
    });
    progress = { status: 'pending', pendingSequence: 2, jobStatus: 'running' };
    await rebuildingPage.getByText('正在更新第 2 章，共 2 章。', {exact: true}).waitFor();
    assert.equal(await rebuildingPage.getByText('记忆更新似乎卡住了', {exact: true}).count(), 0);
    progress = { status: 'stuck', stuckSequence: 2, pendingSequence: 2, jobStatus: 'running' };
    await rebuildingPage.getByText('更新停在第 2 章。', {exact: true}).waitFor();
    assert.equal(await rebuildingPage.getByRole('button', {name: '强制跳过', exact: true}).count(), 0);
    await rebuildingPage.close();

    const recoveredPage = await browser.newPage();
    await recoveredPage.addInitScript(() => localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
      id: '00000000-0000-4000-8000-000000000017', sequence: 3, prompt: '其他设备重试记忆',
      content: '其他设备重试记忆后的草稿。', cloudRevision: 0, deviceId: 'browser-test', localDirty: true,
    })));
    await recoveredPage.goto(`http://127.0.0.1:${server.address().port}?memory=failed`);
    await recoveredPage.getByRole('button', { name: '记忆更新失败', exact: true }).waitFor();
    await recoveredPage.getByRole('button', { name: /^(接着写本章|继续写第 \d+ 章)$/ }).first().waitFor({ timeout: 10000 });
    await recoveredPage.close();

    const refreshPage = await browser.newPage();
    await refreshPage.addInitScript(() => {
      const key = 'novel-draft:00000000-0000-4000-8000-000000000001';
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
        id: '00000000-0000-4000-8000-000000000025', sequence: 3, prompt: '测试草稿',
        content: '刷新前的完整草稿，应在刷新之后仍然保留。', cloudRevision: 0, deviceId: 'refresh-test', localDirty: true,
      }));
    });
    await refreshPage.goto(`http://127.0.0.1:${server.address().port}?view=reader#draft`);
    await refreshPage.getByRole('button', { name: '直接编辑草稿' }).click();
    await refreshPage.getByRole('textbox', { name: '编辑未提交章节草稿' }).fill('这是刚刚输入的最新正文，刷新不能丢失这段修改。');
    await Promise.all([
      refreshPage.waitForURL(url => url.searchParams.has('_refresh')),
      refreshPage.getByRole('button', { name: '刷新', exact: true }).click(),
    ]);
    assert.equal(new URL(refreshPage.url()).searchParams.get('view'), 'reader');
    assert.equal(new URL(refreshPage.url()).hash, '#draft');
    await refreshPage.locator('article').getByText('这是刚刚输入的最新正文，刷新不能丢失这段修改。').waitFor();
    await refreshPage.evaluate(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key.startsWith('novel-draft:')) throw new DOMException('Full', 'QuotaExceededError');
        original.call(this, key, value);
      };
    });
    const storedUrl = refreshPage.url();
    await refreshPage.getByRole('button', { name: '刷新', exact: true }).click();
    await refreshPage.getByText(/草稿暂存失败，为避免丢稿未刷新/).waitFor();
    assert.equal(refreshPage.url(), storedUrl);
    await refreshPage.close();

    // Long review prose used to be sent as issueCode (max 100) and evidence (max 300).
    // Verify actual card clicks, inline failures, retry, re-review, and persistence.
    paragraphIssue = '这一段遗漏了核查原始凭证的具体过程，角色发现日期错误的原因没有交代，需要结合前文补足证据链。'.repeat(4);
    paragraphQuote = '草稿片段需要修改。' + '她核对原始凭证后，把每个日期和账本上的记录逐一比对。'.repeat(15);
    assert.ok(paragraphIssue.length > 100 && paragraphQuote.length > 300);
    const adoptionSource = paragraphQuote + '\n\n后续既定事实保持一致。';
    const adoptionUpdated = adoptionSource.replace('草稿片段需要修改。', '草稿片段已经修复。');
    reviewMode = 'needs-revision';
    passageMode = 'target-missing';
    const adoptionPage = await browser.newPage();
    adoptionPage.on('pageerror', error => errors.push(error.stack || error.message));
    await adoptionPage.addInitScript(source => {
      const key = 'novel-draft:00000000-0000-4000-8000-000000000001';
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, JSON.stringify({
        id: '00000000-0000-4000-8000-000000000003', sequence: 3, prompt: '测试草稿', content: source,
        cloudRevision: 0, deviceId: 'adoption-test', localDirty: true,
      }));
    }, adoptionSource);
    await adoptionPage.goto(`http://127.0.0.1:${server.address().port}`);
    await adoptionPage.locator('#critic-toggle-btn').click();
    const manualReplacement = adoptionPage.getByRole('button', {name: '预览手动替换', exact: true});
    const patchPreview = adoptionPage.getByRole('region', {name: '预览草稿替换'});
    await manualReplacement.click();
    assert.equal(await patchPreview.getByRole('blockquote').innerText(), paragraphQuote);
    const beforeManualReviews = reviews;
    const beforeManualRefinements = passageRequests.length;
    const replacement = paragraphQuote.replace('草稿片段需要修改。', '作者确认的新句。');
    await patchPreview.locator('textarea').fill(replacement);
    await patchPreview.getByRole('button', {name: '替换选中内容'}).click();
    await adoptionPage.locator('#novel-paragraph-1').getByText(replacement, {exact: true}).waitFor();
    await adoptionPage.getByText('草稿替换已应用。需要保存时，请质检当前正文。').waitFor();
    assert.equal(reviews, beforeManualReviews);
    assert.equal(passageRequests.length, beforeManualRefinements);
    await adoptionPage.getByRole('button', {name: '撤销上次草稿修改'}).click();
    await adoptionPage.locator('#novel-paragraph-1').getByText(paragraphQuote, {exact: true}).waitFor();
    assert.equal(reviews, beforeManualReviews);
    await adoptionPage.locator('#critic-re-eval-btn').click();
    await manualReplacement.click();
    await patchPreview.locator('textarea').fill(replacement);
    await adoptionPage.getByRole('button', {name: '直接编辑草稿'}).click();
    const adoptionEditor = adoptionPage.getByRole('textbox', {name: '编辑未提交章节草稿'});
    await adoptionEditor.fill(adoptionSource + '\n新输入');
    await adoptionEditor.fill(adoptionSource);
    await patchPreview.getByRole('button', {name: '替换选中内容'}).click();
    await adoptionPage.getByRole('alert').getByText(/请重新定位后再试/).waitFor();
    assert.equal(await adoptionEditor.inputValue(), adoptionSource);
    await patchPreview.getByRole('button', {name: '取消'}).click();
    await adoptionPage.getByRole('button', {name: '完成编辑 · 请重新质检'}).click();
    await adoptionPage.locator('#critic-re-eval-btn').click();
    await adoptionPage.getByRole('button', {name: '按建议改稿', exact: true}).click();
    const applyingButton = adoptionPage.getByRole('button', {name: '正在改稿并复评…', exact: true});
    await applyingButton.waitFor();
    assert.equal(await applyingButton.isDisabled(), true);
    await adoptionPage.locator('[data-cr-paragraph="1"]').getByRole('alert').getByText(/无法唯一定位/).waitFor();
    assert.equal(await adoptionPage.locator('#novel-paragraph-1').innerText(), paragraphQuote);
    assert.equal(passageRequests.length, beforeManualRefinements + 1);
    assert.equal(passageRequests.at(-1).locale, 'zh');
    assert.deepEqual(JSON.parse(passageRequests.at(-1).feedback), {paragraph: 1, quote: paragraphQuote, issue: paragraphIssue, suggestion: '补充事件起因'});
    passageMode = 'success';
    paragraphReviewMode = 'fact-pending';
    await adoptionPage.getByRole('button', {name: '评分与修改第 1 段', exact: true}).click();
    const paragraphWorkspace = adoptionPage.getByRole('region', {name: '第 1 段评分与修改'});
    const userPrompt = '保留证据链，把开头写得简洁。';
    await paragraphWorkspace.getByRole('textbox', {name: '我的修改要求（可选）'}).fill(userPrompt);
    await paragraphWorkspace.getByRole('button', {name: '改稿并复评', exact: true}).click();
    await paragraphWorkspace.getByText('缺少适用正文中同时写明对象和当前值的引文。', {exact: true}).waitFor();
    await paragraphWorkspace.getByText('当前正文已保留。', {exact: true}).waitFor();
    assert.equal(await adoptionPage.locator('#novel-paragraph-1').innerText(), paragraphQuote);
    paragraphReviewMode = 'lower';
    await paragraphWorkspace.getByRole('button', {name: '改稿并复评', exact: true}).click();
    await paragraphWorkspace.getByText('改稿 67 分', {exact: true}).waitFor();
    await paragraphWorkspace.getByText('当前正文已保留。', {exact: true}).waitFor();
    assert.equal(await adoptionPage.locator('#novel-paragraph-1').innerText(), paragraphQuote);
    assert.equal(passageRequests.at(-1).revisionInstruction, userPrompt);
    assert.equal(paragraphReviewRequests.at(-1).paragraph.revisionInstruction, userPrompt);
    const draftStorageKey = 'novel-draft:00000000-0000-4000-8000-000000000001';
    await paragraphWorkspace.getByRole('button', {name: '采用这个版本', exact: true}).click();
    await adoptionPage.getByRole('status').getByText(/建议已采纳/).waitFor();
    await adoptionPage.waitForFunction(({key, text}) => JSON.parse(localStorage.getItem(key)).content === text, { key: draftStorageKey, text: adoptionUpdated });
    const historyStorageKey = 'novel-critic:00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000003:0';
    const storedHistory = await adoptionPage.evaluate(key => JSON.parse(localStorage.getItem(key)), historyStorageKey);
    assert.equal(storedHistory.paragraphs[1].best.text, paragraphQuote);
    assert.equal(storedHistory.paragraphSource, adoptionUpdated);
    await adoptionPage.reload();
    await adoptionPage.getByRole('button', {name: '评分与修改第 1 段', exact: true}).click({timeout:10000}).catch(async error => {
      console.error('paragraph restore after reload:', await adoptionPage.locator('body').innerText(), errors);
      throw error;
    });
    await paragraphWorkspace.getByText('历史最高 82 分', {exact: true}).waitFor();
    await paragraphWorkspace.getByRole('button', {name: '预览最高分段落', exact: true}).click();
    await paragraphWorkspace.getByRole('button', {name: '采用这个版本', exact: true}).click();
    await adoptionPage.waitForFunction(({key, text}) => JSON.parse(localStorage.getItem(key)).content === text, { key: draftStorageKey, text: adoptionSource });
    const fullReviewCount = reviews;
    await adoptionPage.getByRole('button', {name: '段落质检', exact: true}).click();
    await adoptionPage.getByRole('button', {name: '评分与修改第 2 段', exact: true}).click();
    const unflaggedParagraph = adoptionPage.getByRole('region', {name: '第 2 段评分与修改'});
    await unflaggedParagraph.getByRole('button', {name: '评分此段', exact: true}).click();
    await unflaggedParagraph.getByText('段落点评', {exact: true}).waitFor();
    assert.equal(paragraphReviewRequests.at(-1).paragraph.number, 2);
    assert.equal(reviews, fullReviewCount, 'standalone paragraph review does not request a chapter review');
    assert.equal(passageRequests.length, beforeManualRefinements + 3);
    paragraphReviewMode = 'higher';
    await adoptionPage.close();

    reviewMode = 'needs-revision';
    const savedChapterId = '00000000-0000-4000-8000-000000000032';
    const savedAdoptionPage = await browser.newPage();
    savedAdoptionPage.on('pageerror', error => errors.push(error.stack || error.message));
    await savedAdoptionPage.addInitScript(({source, chapterId}) => {
      if (!localStorage.getItem('chapters')) localStorage.setItem('chapters', JSON.stringify([
        {id: 'one', sequence: 1, content: '第一章正文。'}, {id: chapterId, sequence: 2, content: source},
      ]));
    }, {source: adoptionSource, chapterId: savedChapterId});
    await savedAdoptionPage.goto(`http://127.0.0.1:${server.address().port}`);
    await savedAdoptionPage.locator('#critic-toggle-btn').click();
    await savedAdoptionPage.getByRole('button', {name: '按建议改稿', exact: true}).waitFor();
    // A structured action failure must reach the UI instead of a generic error.
    await savedAdoptionPage.evaluate(() => { window.failReviewedSave = 'MEMORY_UPDATE_IN_PROGRESS'; });
    await savedAdoptionPage.getByRole('button', {name: '按建议改稿', exact: true}).click();
    const adoptParagraph = savedAdoptionPage.getByRole('button',{name:'采用这个版本',exact:true});
    await adoptParagraph.waitFor();
    assert.equal(reviewedWrites,0);
    await adoptParagraph.click();
    await savedAdoptionPage.getByRole('alert').filter({hasText:/章节记忆正在更新/}).first().waitFor();
    assert.equal(reviewedWrites, 0);
    assert.equal(await savedAdoptionPage.evaluate(() => JSON.parse(localStorage.getItem('chapters'))[1].content), adoptionSource);
    // Explicit adoption retries review without billing another revision.
    reviewDelay = true;
    await adoptParagraph.click();
    const isAdoptionReview = item => item.input.replacementSegmentId === savedChapterId && item.input.text === adoptionUpdated;
    for (let i=0; !pendingReviews.some(isAdoptionReview) && i<100; i++) await delay(50);
    assert.equal(pendingReviews.filter(isAdoptionReview).length,1);
    assert.equal(reviewedWrites, 0);
    const [pendingAdoption] = pendingReviews.splice(pendingReviews.findIndex(isAdoptionReview),1);
    assert.equal(pendingAdoption.input.sequence,2);
    assert.equal(pendingAdoption.input.revisionSuggestion.paragraph,1);
    assert.equal(passageRequests.at(-1).replacementSegmentId,savedChapterId);
    assert.equal(passageRequests.at(-1).sequence,2);
    reviewDelay = false;
    sendReview(pendingAdoption.res, reviewPayload(88, '已核查改后章节。'));
    await savedAdoptionPage.getByRole('status').getByText(/建议已采纳并保存/).waitFor();
    assert.equal(await savedAdoptionPage.evaluate(() => JSON.parse(localStorage.getItem('chapters'))[1].content), adoptionUpdated);
    assert.equal(await savedAdoptionPage.locator('#novel-paragraph-1').innerText(), adoptionUpdated.split('\n\n')[0]);
    assert.equal(reviewedWrites,1);
    assert.equal(passageRequests.length,beforeManualRefinements + 4);
    await savedAdoptionPage.reload();
    await savedAdoptionPage.locator('#novel-paragraph-1').getByText(/草稿片段已经修复/).waitFor();
    await savedAdoptionPage.close();

    const rulePage = await browser.newPage();
    rulePage.on('pageerror', error => errors.push(error.stack || error.message));
    const previous = '前情里的凭证已经查明，作者选择保留这一整段作为续写的上下文。'.repeat(7);
    await rulePage.addInitScript(content => {
      localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
        id: '00000000-0000-4000-8000-000000000030', sequence: 3, prompt: '续写规则测试',
        content, cloudRevision: 0, deviceId: 'rule-test', localDirty: true,
      }));
    }, previous);
    await rulePage.goto(`http://127.0.0.1:${server.address().port}`);
    mode = 'rule-echo';
    reviewMode = 'preflight';
    const beforePreflight = reviewRequests.length;
    await rulePage.getByRole('button', {name: /^(接着写本章|继续写第 \d+ 章)$/}).first().click();
    const newParagraph = rulePage.locator('#novel-paragraph-2');
    await newParagraph.getByText(/雪松的冷香中，空气仿佛凝固。/).waitFor();
    assert.equal(await newParagraph.locator('br').count(), 2, 'both Markdown hard break forms render');
    assert.equal(await rulePage.locator('#novel-paragraph-1').innerText(), previous);
    assert.equal(reviewRequests.length, beforePreflight);
    await rulePage.getByRole('button',{name:/^完成第 \d+ 章$/}).click();
    await rulePage.getByText('请先生成或补齐本章计划，再重新质检。', {exact: true}).first().waitFor();
    await delay(250);
    assert.equal(reviewRequests.length, beforePreflight + 1);
    assert.equal(reviewRequests.at(-1).purpose, 'save');
    assert.equal(reviewRequests.at(-1).instruction, '续写规则测试');
    assert.equal(lastRequest.legacyInstruction, '续写规则测试');
    assert.equal(reviewRequests.at(-1).text, previous + '\n\n雪松的冷香中，空气仿佛凝固。  \r\n她打开旧账簿。\\\n硬换行后继续。');
    await rulePage.locator('#critic-panel').getByRole('button', { name: '去续写并补齐计划' }).click();
    assert.equal(await rulePage.locator('#chapter-instruction').evaluate(el => document.activeElement === el), true);
    await rulePage.getByRole('button', { name: /^主编质检/ }).first().click();
    await rulePage.locator('#critic-re-eval-btn').click();
    await rulePage.locator('#critic-panel').getByText(/独立点评已返回/).waitFor();
    assert.equal(reviewRequests.at(-1).purpose, 'critique');
    await rulePage.getByRole('button', {name: '撤销上次草稿修改'}).click();
    await rulePage.getByText('已撤销上次草稿修改。').waitFor();
    assert.equal(await rulePage.locator('#novel-paragraph-1').innerText(), previous + previous);
    await rulePage.close();

    const gachaPage = await browser.newPage();
    gachaPage.on('pageerror', error => errors.push(error.stack || error.message));
    await gachaPage.route('**/rest/v1/generation_requests?**', route => route.fulfill({json: Array(3).fill({status: 'succeeded'})}));
    await gachaPage.goto(`http://127.0.0.1:${server.address().port}`);
    mode = 'rule-gacha';
    reviewMode = 'complete';
    const gachaReviewStart = reviewRequests.length;
    await gachaPage.getByRole('button', {name: '抽卡（消耗 1 点）'}).click();
    await gachaPage.getByRole('alert').filter({ hasText: /暂时无法保存生成提示词/ }).waitFor();
    assert.equal(await gachaPage.getByRole('button', {name: '就选这个'}).first().isDisabled(), true);
    await gachaPage.getByRole('button', {name: '换一个（剩 2 次）'}).click();
    await gachaPage.getByRole('button', {name: '换一个（剩 1 次）'}).click();
    await gachaPage.getByRole('button', {name: '就选这个'}).click({ trial: true });
    assert.equal(await gachaPage.getByRole('button', {name: /换一个/}).count(), 0);
    await gachaPage.getByRole('button', {name: '版本 2'}).click();
    await gachaPage.getByRole('button', {name: '就选这个'}).click();
    assert.deepEqual(generationInputs.slice(-3).map(item => item.variant), ['psychology', 'action', 'plot']);
    await gachaPage.locator('[data-paragraph="1"]').getByText('雪松的冷香中，空气仿佛凝固。', {exact: true}).waitFor();
    await gachaPage.waitForFunction(() => !!localStorage.getItem('novel-draft:00000000-0000-4000-8000-000000000001'));
    assert.equal(reviewRequests.length, gachaReviewStart);
    assert.equal(lastRequest.isDefaultInstruction, true);
    const chosen = generationInputs.slice(-3).find(input => input.variant === 'action');
    const adopted = await gachaPage.evaluate(() => JSON.parse(localStorage.getItem('novel-draft:00000000-0000-4000-8000-000000000001')));
    assert.equal(adopted.id, chosen.draftId);
    assert.deepEqual(adopted.prompt_request_ids, [chosen.requestId]);
    await gachaPage.getByRole('button',{name:/^完成第 \d+ 章$/}).click();
    await gachaPage.getByText('本章已保存，可以继续创作。', { exact: true }).waitFor();
    assert.equal(reviewRequests.length,gachaReviewStart+1);
    assert.equal(reviewRequests.at(-1).draftId,chosen.draftId);
    assert.equal(reviewRequests.at(-1).purpose,'save');
    await gachaPage.close();

    const continuationPage = await browser.newPage();
    continuationPage.on('pageerror', error => errors.push(error.stack || error.message));
    await continuationPage.goto(`http://127.0.0.1:${server.address().port}`);
    await continuationPage.locator('#chapter-instruction').fill('让侦探找到信封');
    mode = 'length';
    await continuationPage.getByRole('button', { name: '创作第 3 章' }).click();
    await continuationPage.locator('[data-generation-notice=ready]').filter({ hasText: '长度上限' }).waitFor();
    const original = lastRequest;
    await continuationPage.locator('#chapter-instruction').fill('检查封蜡');
    mode = 'snapshot-failure';
    const resume = continuationPage.getByRole('button', { name: /^(接着写本章|继续写第 \d+ 章)$/ }).first();
    await resume.click();
    await continuationPage.locator('[data-generation-notice=ready]').filter({ hasText: /暂时无法保存生成提示词/ }).waitFor();
    const failed = lastRequest;
    await continuationPage.waitForFunction(id => {
      const draft = JSON.parse(localStorage.getItem('novel-draft:00000000-0000-4000-8000-000000000001') || 'null');
      return draft?.prompt_request_ids?.length === 1 && draft.prompt_request_ids[0] === id;
    }, original.requestId);
    mode = 'length';
    await resume.click();
    await continuationPage.locator('[data-generation-notice=ready]').filter({ hasText: '长度上限' }).waitFor();
    const continued = lastRequest;
    assert.equal(continued.instruction, failed.instruction);
    assert.notEqual(continued.requestId, failed.requestId);
    await continuationPage.locator('#chapter-instruction').fill('对照收件日期');

    await continuationPage.route('**/draft/prompts*', route => {
      assert.equal(route.request().method(), 'POST');
      assert.deepEqual(route.request().postDataJSON(), {
        draftId: original.draftId, sequence: original.sequence, requestIds: [original.requestId, continued.requestId],
      });
      const requestId = new URL(route.request().url()).searchParams.get('requestId');
      if (requestId) {
        assert.equal(requestId, continued.requestId);
        return route.fulfill({ json: { detail: { system_prompt: '当次系统提示词', generation_prompt: '当次续写原文' } } });
      }
      return route.fulfill({ json: { history: { requests: [
        { ...promptRecord, request_id: original.requestId, is_default: false, author_instruction: '让侦探找到信封' },
        { ...promptRecord, request_id: continued.requestId, is_default: false, author_instruction: '让侦探找到信封', mode: 'continuation', supplemental_instruction: '检查封蜡' },
      ], incomplete: false, legacyInstruction: null } } });
    });
    await continuationPage.getByRole('button', { name: '生成提示词', exact: true }).click();
    const draftPromptPanel = continuationPage.getByRole('dialog', { name: '生成提示词' });
    await draftPromptPanel.getByText('检查封蜡', { exact: true }).waitFor();
    assert.equal(await draftPromptPanel.getByText('对照收件日期', { exact: true }).count(), 0);
    await draftPromptPanel.getByText('发送给模型的提示词', { exact: true }).press('Enter');
    await draftPromptPanel.getByText('当次续写原文', { exact: true }).waitFor();
    const draftPromptRecords = draftPromptPanel.getByRole('combobox', { name: '生成记录' });
    await draftPromptRecords.selectOption({ label: '第 1 次生成' });
    assert.equal(await draftPromptPanel.getByText('检查封蜡', { exact: true }).count(), 0);
    assert.equal(await draftPromptPanel.getByText('当次续写原文', { exact: true }).count(), 0);
    await draftPromptPanel.getByRole('button', { name: '关闭', exact: true }).focus();
    await continuationPage.keyboard.press('Escape');
    await draftPromptPanel.waitFor({ state: 'hidden' });

    mode = 'success';
    await resume.click();
    await continuationPage.getByRole('button', { name: /^完成第 \d+ 章$/ }).click();
    await continuationPage.getByText('本章已保存，可以继续创作。', { exact: true }).waitFor();
    assert.equal(lastRequest.supplementalInstruction, '对照收件日期');
    assert.equal(lastRequest.instruction, '对照收件日期');
    assert.equal(lastRequest.legacyInstruction, '让侦探找到信封');
    assert.deepEqual(lastRequest.promptRequestIds, [original.requestId, continued.requestId]);
    assert.equal(reviewRequests.at(-1).instructionState.ranges[continued.requestId].start, continued.continuation.length);
    assert.equal(reviewRequests.at(-1).instructionState.ranges[lastRequest.requestId].start, lastRequest.continuation.length);
    assert.deepEqual(await continuationPage.evaluate(() => JSON.parse(localStorage.getItem('chapters')).at(-1).prompt_request_ids),
      [original.requestId, continued.requestId, lastRequest.requestId]);
    await continuationPage.close();

    const preferencesPage = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    preferencesPage.on('pageerror', error => errors.push(error.stack || error.message));
    const fixtureUrl = `http://127.0.0.1:${server.address().port}`;
    await preferencesPage.addInitScript(() => localStorage.setItem('chapters', JSON.stringify([
      { id: 'two', sequence: 1, content: '他翻开窗台上的账本，发现签名和旧记录对不上。' },
    ])));
    await preferencesPage.goto(fixtureUrl);
    reviewMode = 'complete';
    await preferencesPage.locator('#critic-toggle-btn').click();
    await preferencesPage.locator('#critic-panel').getByText('通过', {exact: true}).waitFor();
    const oldHistory = 'novel-critic:00000000-0000-4000-8000-000000000001:two:0';
    await preferencesPage.waitForFunction(key => JSON.parse(localStorage.getItem(key) || 'null')?.chapter?.score === 90, oldHistory);
    await preferencesPage.locator('#critic-toggle-btn').click();
    await preferencesPage.locator('#story-settings-btn').click();
    const preferencesDialog = preferencesPage.getByRole('dialog', { name: '我的设定' });
    const field = preferencesDialog.getByLabel('质检偏好', {exact: true});
    await field.fill('关注人物动机和剧情张力。');
    await preferencesDialog.getByRole('button', { name: '保存质检偏好' }).click();
    await preferencesDialog.getByRole('status').filter({ hasText: '质检偏好已保存' }).waitFor();
    await preferencesDialog.getByRole('button', { name: '关闭我的设定' }).click();
    assert.match(await preferencesPage.locator('#critic-toggle-btn').innerText(), /生成逐段意见/);
    await preferencesPage.locator('#critic-toggle-btn').click();
    await preferencesPage.locator('#critic-panel').getByText('通过', {exact: true}).waitFor();
    const newHistory = oldHistory.replace(/:0$/, ':1');
    await preferencesPage.waitForFunction(key => JSON.parse(localStorage.getItem(key) || 'null')?.chapter?.score === 90, newHistory);
    await preferencesPage.reload();
    await preferencesPage.locator('#story-settings-btn').click();
    await preferencesDialog.getByText('当前长期大纲').waitFor();
    await preferencesPage.waitForFunction(() => document.querySelector('#story-review-preferences')?.value === '关注人物动机和剧情张力。');
    await field.clear();
    await preferencesDialog.getByRole('button', { name: '保存质检偏好' }).click();
    await preferencesDialog.getByRole('status').filter({ hasText: '质检偏好已保存' }).waitFor();
    assert.equal(reviewPreferences, '');
    assert.equal(reviewPreferencesVersion, 2);
    await preferencesPage.close();

    const staleRewritePage = await browser.newPage();
    staleRewritePage.on('pageerror', error => errors.push(error.stack || error.message));
    let requestStarted, releaseRewrite;
    const rewriteStarted = new Promise(resolve => { requestStarted = resolve; });
    const delayedRewrite = new Promise(resolve => { releaseRewrite = resolve; });
    await staleRewritePage.route('**/api/rewrite-selection', async route => {
      requestStarted();
      await delayedRewrite;
      await route.fulfill({ json: { replacement: '这是旧章节的改写。' } }).catch(() => {});
    });
    await staleRewritePage.goto(fixtureUrl + '?chapter=1');
    await staleRewritePage.locator('article .prose p').first().evaluate(paragraph => {
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await staleRewritePage.locator('#revision-instruction').fill('缩短正文');
    await staleRewritePage.getByRole('button', { name: '修订选中片段' }).click();
    await rewriteStarted;
    await staleRewritePage.locator('#chapter-select').selectOption('two');
    releaseRewrite();
    await staleRewritePage.locator('article').getByText(/第二章正文/).first().waitFor();
    assert.equal(await staleRewritePage.locator('#revision-instruction').inputValue(),'');
    await staleRewritePage.locator('#revision-instruction').fill('改写第二章');
    await staleRewritePage.getByRole('button', { name: '修订整章' }).locator(':scope:enabled').waitFor();
    assert.equal(await staleRewritePage.getByRole('region', { name: '局部改写预览' }).count(), 0);
    assert.match(await staleRewritePage.locator("article").innerText(), /第二章正文/);
    await staleRewritePage.locator('#chapter-select').selectOption('one');
    await staleRewritePage.waitForFunction(()=>document.querySelector('#revision-instruction')?.value==='缩短正文');
    await staleRewritePage.close();

    const revisionPage = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    revisionPage.on('pageerror', error => errors.push(error.stack || error.message));
    const originalPassage = '医生在病历中记录了排便情况，也记下了每天排尿的次数。';
    const rejectedPassage = '医生详细记录了排便情况，也问她一天解几次小手。';
    const repairedPassage = '医生详细记录了排便情况，并让她下次带来排便记录。';
    const middle = '两人坐回桌边，窗外的雨还在下。';
    const last = '她道别后离开。';
    const newLast = '她把病历收进包里，才起身道别。';
    const chapter = (passage, ending) => [passage, middle, ending].join('\n\n');
    const originalRevisionDraft = chapter(originalPassage, last);
    const rejectedDraft = chapter(rejectedPassage, newLast);
    const revisedDraft = chapter(repairedPassage, newLast);
    const extensivelyRevisedDraft = '新段落。'.repeat(1000);
    await revisionPage.addInitScript(content => localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
      id: '00000000-0000-4000-8000-000000000003', sequence: 3, content, prompt: '', deviceId: 'revision-test', cloudRevision: 0, localDirty: true,
    })), originalRevisionDraft);
    const instruction = '只管大便排泄，不要管小便。';
    let revisionAttempts = 0;
    let repairs = 0;
    let releaseRevision;
    const revisionResponse = new Promise(resolve => { releaseRevision = resolve; });
    let startCancelledRequest, finishCancelledRequest;
    const cancelledRequestStarted = new Promise(resolve => { startCancelledRequest = resolve; });
    const cancelledResponse = new Promise(resolve => { finishCancelledRequest = resolve; });
    let testCancellation = false;
    await revisionPage.route('**/api/refine', async route => {
      const body = route.request().postDataJSON();
      assert.equal(body.revisionInstruction, instruction);
      if (body.scope === 'passage') {
        repairs++;
        assert.equal(body.originalText, rejectedDraft);
        assert.equal(body.paragraph, 1);
        assert.equal(body.evidence, '一天解几次小手');
        if (repairs === 1) return route.fulfill({ json: { old: newLast, replacement: '这一处没有要求改动。' } });
        return route.fulfill({ json: { old: rejectedPassage, replacement: repairedPassage, start: 0, end: rejectedPassage.length } });
      }
      assert.equal(route.request().headers()['x-refine-keepalive'], '1');
      assert.equal(body.originalText, revisionAttempts === 3 ? revisedDraft : originalRevisionDraft);
      if (testCancellation) {
        startCancelledRequest();
        await cancelledResponse;
        return route.fulfill({ json: { content: revisedDraft } }).catch(() => {});
      }
      if (++revisionAttempts === 1) {
        await revisionResponse;
        return route.fulfill({ body: '\n{"error":"REFINE_TIMEOUT"}', contentType: 'application/json' });
      }
      if (revisionAttempts === 2) return route.fulfill({ body: '\n{"error":"NO_CHANGE"}', contentType: 'application/json' });
      const content = revisionAttempts === 3 ? rejectedDraft : extensivelyRevisedDraft;
      return route.fulfill({ body: '\n\n' + JSON.stringify({ content }), contentType: 'application/json' });
    });
    let reviewAttempts = 0;
    await revisionPage.route('**/api/evaluate', async route => {
      const body = route.request().postDataJSON();
      assert.equal(body.revisionScope, 'chapter');
      assert.equal(body.instruction, instruction);
      assert.equal(body.revisionOriginal, reviewAttempts === 6 ? revisedDraft : originalRevisionDraft);
      reviewAttempts++;
      if (reviewAttempts === 1) return route.fulfill({ json: { reviewStatus: 'incomplete', needsRevision: true } });
      if (reviewAttempts <= 3 || reviewAttempts === 5) {
        assert.equal(body.text, rejectedDraft);
        return route.fulfill({ json: { reviewStatus: 'complete', needsRevision: true,
          requestAdherence: { followed: false, detail: '改稿仍用“解小手”描写排尿。' },
          requirementFindings: [{ id: 'exclusion', quote: instruction, status: 'unmet', detail: '改稿仍用“解小手”描写排尿。', evidence: '一天解几次小手' }],
        } });
      }
      if (reviewAttempts === 7) {
        assert.equal(body.text, extensivelyRevisedDraft);
        return route.fulfill({ json: { reviewStatus: 'incomplete', needsRevision: true,
          continuityIssues: [{ code: 'REVIEW_FAILED', detail: '质检超时。', blocking: true }],
        } });
      }
      assert.equal(body.text, revisedDraft);
      return route.fulfill({ json: { reviewStatus: 'complete', needsRevision: false,
        requestAdherence: { followed: true, detail: '改稿保留了排便，并删去了排尿情节。' } } });
    });
    await revisionPage.goto(fixtureUrl);
    const revisionField = revisionPage.locator('#revision-instruction');
    const reviseChapter = revisionPage.getByRole('button', { name: '修订整章' });
    await revisionField.fill(instruction);
    await reviseChapter.click();
    const inView = element => {
      const { top, bottom } = element.getBoundingClientRect();
      return top >= 0 && bottom <= window.innerHeight;
    };
    try {
      const progress = revisionPage.getByRole('status').filter({ hasText: '正在修订整章' });
      assert.equal(await progress.evaluate(inView), true, 'progress is visible where the author submitted the revision');
    } finally {
      releaseRevision();
    }
    const revisionFailure = revisionPage.getByRole('alert').filter({ hasText: '整章修订已超时' });
    assert.equal(await revisionFailure.evaluate(inView), true, 'failure is visible without scrolling');
    assert.equal(await revisionField.inputValue(), instruction);
    testCancellation = true;
    await reviseChapter.click();
    await cancelledRequestStarted;
    await revisionPage.getByRole('button', { name: '停止修订', exact: true }).click();
    await revisionPage.getByRole('alert').filter({ hasText: '已停止等待改稿' }).waitFor();
    finishCancelledRequest();
    testCancellation = false;
    assert.equal(await revisionField.inputValue(), instruction);
    assert.equal(await revisionPage.getByRole('region', { name: '整章修订预览' }).count(), 0);
    await reviseChapter.click();
    await revisionPage.getByRole('alert').filter({ hasText: '模型返回的内容与原文相同' }).waitFor();
    await reviseChapter.click();
    const revisionPreview = revisionPage.getByRole('region', { name: '整章修订预览' });
    const applyRevision = revisionPreview.getByRole('button', { name: '采纳修订' });
    const reviewRevision = revisionPreview.getByRole('button', { name: '重试质检' });
    const changes = revisionPreview.locator('[data-revision-change]');
    await revisionPreview.getByText('2 处修改').waitFor();
    assert.equal(await changes.count(), 2);
    assert.equal(await revisionPreview.getByText(middle, { exact: true }).first().isVisible(), false);
    await revisionPreview.getByRole('button', { name: '下一处' }).click();
    assert.equal(await changes.first().evaluate(element => element === document.activeElement), true);
    await revisionPreview.getByRole('button', { name: '下一处' }).click();
    assert.equal(await changes.last().evaluate(element => element === document.activeElement), true);
    await changes.first().getByText('展开前后文').click();
    assert.equal(await revisionPreview.getByText(middle, { exact: true }).first().isVisible(), true);
    await revisionPreview.getByText('评审未完成，请重试。').waitFor();
    assert.equal(await applyRevision.isDisabled(), true);
    await reviewRevision.click();
    await revisionPreview.getByText('改稿仍用“解小手”描写排尿。').waitFor();
    assert.equal(await applyRevision.isDisabled(), true);
    assert.equal(await revisionPage.locator('article').getByText(originalPassage).count(), 1);
    await revisionPreview.getByRole('button', { name: '稍后处理' }).click();
    await revisionPage.reload();
    await revisionPage.getByRole('button', { name: '继续上次修订' }).click();
    const repair = revisionPreview.getByRole('button', { name: '让 AI 修这一处' });
    await revisionPreview.getByRole('button', { name: '定位到该段' }).click();
    await revisionPreview.locator('#revision-located-paragraph').getByText(rejectedPassage).waitFor();
    await repair.click();
    await revisionPage.locator('#repair-steps').getByText('选择要修的段落').waitFor();
    assert.equal(await applyRevision.isDisabled(), true);
    await repair.click();
    await revisionPreview.getByText('评审已确认本次修改要求已落实。').waitFor();
    await revisionPreview.getByRole('button', { name: '换回上一版改稿' }).click();
    await revisionPreview.getByText('改稿仍用“解小手”描写排尿。').waitFor();
    await revisionPreview.getByRole('button', { name: '手动编辑该段' }).click();
    await revisionPreview.getByRole('textbox', { name: '手动编辑该段' }).fill(repairedPassage);
    await revisionPreview.getByRole('button', { name: '应用并重新质检' }).click();
    await revisionPreview.getByText('评审已确认本次修改要求已落实。').waitFor();
    await applyRevision.click();
    await revisionPage.locator('article').getByText(repairedPassage).waitFor();
    await revisionField.fill(instruction);
    await reviseChapter.click();
    await revisionPreview.getByText(extensivelyRevisedDraft, { exact: true }).waitFor();
    assert.equal(await revisionPreview.locator('del').count(), 0);
    await revisionPreview.getByText('质检超时。').waitFor();
    assert.equal(await revisionPreview.getByRole('button', { name: '选择要修的段落' }).count(), 0);
    assert.equal(reviewAttempts, 7);
    await revisionPreview.getByRole('button', { name: '放入草稿继续编辑' }).click();
    await revisionPage.locator('#draft-editor').waitFor();
    assert.equal(await revisionPage.locator('#draft-editor').inputValue(), extensivelyRevisedDraft);
    assert.equal(await revisionPage.evaluate(() => window.saveModes?.length ?? 0), 0);
    await revisionPage.close();

    const repairPage = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    repairPage.on('pageerror', error => errors.push(error.stack || error.message));
    const firstPassage = '林晚把退回的信放回桌上，心里很不踏实。';
    const secondPassage = '天亮以后，信使仍坐在门外，等她开口。';
    const source = `${firstPassage}\n\n${secondPassage}`;
    const firstRepair = '林晚把退回的信放回桌上，用台灯照亮被刮去的地址。';
    const repairedOnce = `${firstRepair}\n\n${secondPassage}`;
    const repairedBoth = `${firstRepair}\n\n天亮以后，信使仍坐在门外。林晚把信递给他，请他带她去原地址。`;
    const draftKey = 'novel-draft:00000000-0000-4000-8000-000000000001';
    await repairPage.addInitScript(({ key, content }) => localStorage.setItem(key, JSON.stringify({
      id: '00000000-0000-4000-8000-000000000037', sequence: 3, prompt: '', content,
      deviceId: 'review-issue-test', cloudRevision: 0, localDirty: true,
    })), { key: draftKey, content: source });
    const firstFinding = { paragraph: 1, quote: firstPassage, issue: '开头的担忧缺少具体缘由', suggestion: '让信件上的细节引出她的担忧。', severity: 'minor' };
    const plotIssue = { code: 'PLAN_NOT_FULFILLED', detail: '交代林晚决定去原地址查看。', blocking: true };
    const repairReviewPayload = () => ({ ...reviewPayload(), reviewPreferencesVersion: 0 });
    let repairAttempts = 0;
    const repairReviews = [];
    await repairPage.route('**/api/refine', route => {
      const body = route.request().postDataJSON();
      assert.equal(body.singleIssue, true);
      assert.equal(body.revisionInstruction, undefined);
      ++repairAttempts;
      if (repairAttempts <= 2) {
        assert.equal(body.originalText, source);
        assert.equal(body.scope, 'passage');
        assert.equal(body.paragraph, 1);
        assert.equal(body.evidence, firstPassage);
        assert.equal(JSON.parse(body.feedback).issue, firstFinding.issue);
        assert.ok(!body.feedback.includes(plotIssue.detail));
        // A patch targeting the other paragraph must fail without changing the draft.
        return route.fulfill({ json: { old: repairAttempts === 1 ? secondPassage : firstPassage, replacement: firstRepair } });
      }
      assert.equal(body.originalText, repairedOnce);
      assert.equal(body.scope, 'passage');
      assert.equal(body.paragraph, 2);
      assert.equal(body.feedback, plotIssue.detail);
      assert.equal(body.scope, 'passage');
      assert.equal(body.paragraph, 2);
      return route.fulfill({ json: { old: secondPassage, replacement: repairedBoth.split('\n\n')[1] } });
    });
    await repairPage.route('**/api/evaluate', async route => {
      const body = route.request().postDataJSON();
      repairReviews.push(body.text);
      if (body.text !== source) {
        assert.equal(body.purpose, 'save');
        assert.equal(body.revisionOriginal, undefined);
        assert.equal(body.instruction, '');
      }
      return route.fulfill({ json: {
        ...repairReviewPayload(), needsRevision: body.text !== repairedBoth, saveReviewReady: body.text === repairedBoth,
        paragraphComments: body.text === source ? [firstFinding] : [],
        continuityIssues: body.text === repairedBoth ? [] : [plotIssue],
      } });
    });
    await repairPage.goto(fixtureUrl);
    await repairPage.locator('article').getByText(firstPassage, { exact: true }).waitFor();
    await repairPage.locator('#critic-toggle-btn').click();
    const issuePanel = repairPage.locator('#critic-panel');
    await issuePanel.getByText(firstFinding.issue, { exact: true }).waitFor();
    const paragraphIssues = issuePanel.getByRole('region', { name: '逐段质检意见' });
    await paragraphIssues.getByRole('button', { name: /^第 1 段/ }).click();
    const fixParagraphIssue = paragraphIssues.getByRole('button', { name: '让 AI 修这一处' });
    await fixParagraphIssue.click();
    await repairPage.locator('#repair-steps').getByText('选择要修的段落').waitFor();
    const storedDraft = () => repairPage.evaluate(key => JSON.parse(localStorage.getItem(key)), draftKey);
    assert.equal((await storedDraft()).content, source);
    await repairPage.getByRole('button', {name:'只修这一项'}).click();
    const fixedPreview = repairPage.getByRole('region', { name: '整章修订预览' });
    await fixedPreview.getByText('改稿第 1 段', { exact: true }).waitFor();
    assert.equal(await fixedPreview.locator('[data-revision-change]').count(), 1);
    await fixedPreview.getByText('评审发现需要处理的问题，请查看意见并决定如何继续。').waitFor();
    assert.equal((await storedDraft()).content, source);
    assert.equal(await fixedPreview.getByRole('button', { name: '采纳修订' }).isDisabled(),true);
    await fixedPreview.getByRole('button', { name: '让 AI 修这一处' }).click();
    await repairPage.getByRole('spinbutton',{name:'起始段'}).fill('2');
    await repairPage.getByRole('button',{name:'只修这一项'}).click();
    await fixedPreview.getByText('复检完成，可查看并决定是否采纳。').waitFor();
    await fixedPreview.getByRole('button', { name: '采纳修订' }).click();
    await repairPage.waitForFunction(({ key, text }) => JSON.parse(localStorage.getItem(key)).content === text, { key: draftKey, text: repairedBoth });
    assert.equal((await storedDraft()).instruction_state?.revisions?.length ?? 0, 0);
    assert.equal(await repairPage.evaluate(() => window.saveModes?.length ?? 0), 0);
    assert.deepEqual(repairReviews, [source, repairedOnce, repairedBoth]);
    await repairPage.close();

    const savedRepairPage = await browser.newPage();
    savedRepairPage.on('pageerror', error => errors.push(error.stack || error.message));
    await savedRepairPage.addInitScript(chapters => localStorage.setItem('chapters', JSON.stringify(chapters)), [
      { id: 'one', sequence: 1, content: '第一章正文。' },
      { id: savedChapterId, sequence: 2, content: repairedOnce },
    ]);
    await savedRepairPage.route('**/api/refine', route => {
      const body = route.request().postDataJSON();
      assert.equal(body.replacementSegmentId, savedChapterId);
      assert.equal(body.originalText, repairedOnce);
      assert.equal(body.singleIssue, true);
      assert.equal(body.scope, 'passage');
      assert.equal(body.paragraph, 2);
      return route.fulfill({ json: { old: secondPassage, replacement: repairedBoth.split('\n\n')[1] } });
    });
    let savedRepairReviews = 0;
    await savedRepairPage.route('**/api/evaluate', route => {
      const body = route.request().postDataJSON();
      assert.equal(body.replacementSegmentId, savedChapterId);
      if (body.text === repairedOnce) return route.fulfill({ json: {
        ...repairReviewPayload(), needsRevision: true, continuityIssues: [plotIssue],
      } });
      assert.equal(body.text, repairedBoth);
      assert.equal(body.revisionId, undefined);
      assert.equal(body.instruction, '');
      if (++savedRepairReviews === 1) return route.fulfill({ json: { ...repairReviewPayload(), reviewStatus: 'incomplete' } });
      revisionReceipts.add(revisionKey(body));
      return route.fulfill({ json: repairReviewPayload() });
    });
    await savedRepairPage.goto(fixtureUrl + '?chapter=2');
    await savedRepairPage.locator('#critic-toggle-btn').click();
    await savedRepairPage.locator('#critic-panel').getByRole('button', { name: '让 AI 修这一处' }).click();
    await savedRepairPage.getByRole('spinbutton',{name:'起始段'}).fill('2');
    await savedRepairPage.getByRole('button',{name:'只修这一项'}).click();
    const savedRepairPreview = savedRepairPage.getByRole('region', { name: '整章修订预览' });
    const adoptSavedRepair = savedRepairPreview.getByRole('button', { name: '采纳修订' });
    await savedRepairPreview.getByText('评审未完成，请重试。').waitFor();
    assert.equal(await adoptSavedRepair.isDisabled(), true);
    assert.equal(await savedRepairPage.evaluate(() => JSON.parse(localStorage.getItem('chapters'))[1].content), repairedOnce);
    await savedRepairPreview.getByRole('button', { name: '重试质检' }).click();
    await adoptSavedRepair.click();
    await savedRepairPreview.waitFor({ state: 'hidden' });
    assert.equal(await savedRepairPage.evaluate(() => JSON.parse(localStorage.getItem('chapters'))[1].content), repairedBoth);
    await savedRepairPage.close();

    const impactPage = await browser.newPage();
    impactPage.on('pageerror', error => errors.push(error.stack || error.message));
    const impactChapterId = '00000000-0000-4000-8000-000000000034';
    const setup = '林晚从叔父那里拿到了库房唯一的钥匙。';
    const revisedSetup = '叔父把库房唯一的钥匙留在了老宅。';
    const laterPassage = '林晚掏出叔父给她的钥匙，打开了库房。';
    await impactPage.addInitScript(chapters => localStorage.setItem('chapters', JSON.stringify(chapters)), [
      { id: impactChapterId, sequence: 1, content: setup },
      { id: 'two', sequence: 2, content: laterPassage },
    ]);
    await impactPage.route('**/api/refine', route => route.fulfill({ json: { content: revisedSetup } }));
    let impactReviews = 0;
    await impactPage.route('**/api/evaluate', async route => {
      const input = route.request().postDataJSON();
      assert.equal(input.replacementSegmentId, impactChapterId);
      assert.equal(input.text, revisedSetup);
      if (++impactReviews === 1) return route.fulfill({ json: { reviewStatus: 'incomplete', needsRevision: true } });
      revisionReceipts.add(revisionKey(input));
      return route.fulfill({ json: { ...reviewPayload(), requestAdherence: { followed: true, detail: '钥匙留在了老宅。' } } });
    });
    let impactChecks = 0;
    await impactPage.route('**/api/revision-impact', async route => {
      assert.deepEqual(route.request().postDataJSON(), {
        storyId: '00000000-0000-4000-8000-000000000001', segmentId: impactChapterId, expectedContent: setup, text: revisedSetup, locale: 'zh',
      });
      impactChecks++;
      await route.fulfill({ json: { findings: [
        { chapter: 2, originalQuote: setup, revisedQuote: revisedSetup, laterQuote: laterPassage, detail: '改稿删去了林晚拿到钥匙的情节。' },
      ], checked: 1, through: 2, partial: false } });
    });
    await impactPage.goto(fixtureUrl + '?chapter=1');
    assert.equal(await impactPage.getByRole('button', { name: '系列初步诊断' }).count(), 0);
    await impactPage.locator('#revision-instruction').fill('改成叔父把钥匙留在老宅。');
    await impactPage.getByRole('button', { name: '修订整章' }).click();
    const impactPreview = impactPage.getByRole('region', { name: '整章修订预览' });
    await impactPreview.getByText(laterPassage, { exact: true }).waitFor();
    assert.equal(impactChecks, 1);
    assert.equal(await impactPreview.getByRole('button', { name: '采纳修订' }).isDisabled(), true);
    const laterPage = await Promise.all([
      impactPage.waitForEvent('popup'),
      impactPreview.getByRole('link', { name: '打开第 2 章（新标签页）' }).click(),
    ]).then(([popup]) => popup);
    await laterPage.locator('article').getByText(laterPassage).waitFor();
    assert.equal(new URL(laterPage.url()).searchParams.get('chapter'), '2');
    await laterPage.close();
    assert.equal(await impactPreview.isVisible(), true);
    assert.equal(await impactPreview.getByRole('button', { name: '放入草稿继续编辑' }).count(), 0);
    const adoptOldChapter = impactPreview.getByRole('button', { name: '采纳修订' });
    const retryOldChapterReview = impactPreview.getByRole('button', { name: '重试质检' });
    await retryOldChapterReview.click();
    await impactPreview.getByText('评审已确认本次修改要求已落实。').waitFor();
    await impactPage.evaluate(() => { window.failReviewedSave = 'REVIEW_REQUIRED'; });
    await adoptOldChapter.click();
    await retryOldChapterReview.waitFor();
    assert.equal(await adoptOldChapter.isDisabled(), true);
    await impactPage.locator('article').getByText(setup).waitFor();
    await retryOldChapterReview.click();
    await impactPreview.getByText('评审已确认本次修改要求已落实。').waitFor();
    await adoptOldChapter.click();
    await impactPreview.waitFor({ state: 'hidden' });
    await impactPage.locator('article').getByText(revisedSetup).waitFor();
    assert.equal(impactReviews, 3);
    await impactPage.close();

    const staleCandidatePage = await browser.newPage();
    staleCandidatePage.on('pageerror', error => errors.push(error.stack || error.message));
    await staleCandidatePage.addInitScript(content => localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
      id: '00000000-0000-4000-8000-000000000036', sequence: 3, content, prompt: '', deviceId: 'stale-candidate', cloudRevision: 0, localDirty: true,
    })), originalRevisionDraft);
    await staleCandidatePage.route('**/api/refine', route => route.fulfill({ json: { content: rejectedDraft } }));
    await staleCandidatePage.route('**/api/evaluate', route => route.fulfill({ json: { reviewStatus: 'incomplete', needsRevision: true } }));
    await staleCandidatePage.goto(fixtureUrl);
    await staleCandidatePage.locator('#revision-instruction').fill(instruction);
    await staleCandidatePage.getByRole('button', { name: '修订整章' }).click();
    const stalePreview = staleCandidatePage.getByRole('region', { name: '整章修订预览' });
    await stalePreview.getByRole('button', { name: '编辑修订稿' }).click();
    const candidateEditor = stalePreview.getByRole('textbox', { name: '编辑修订稿' });
    await candidateEditor.fill(revisedDraft);
    await staleCandidatePage.getByRole('button', { name: '直接编辑草稿' }).click();
    await staleCandidatePage.locator('#draft-editor').fill('原草稿现在已经被另一轮编辑修改。');
    await stalePreview.getByRole('button', { name: '应用并重新质检' }).click();
    await staleCandidatePage.getByRole('alert').filter({ hasText: /原文/ }).waitFor();
    assert.equal(await candidateEditor.inputValue(), revisedDraft);
    await staleCandidatePage.close();

    reviewPreferencesVersion = 0;
    reviewPreferences = '';
    const checklistPage = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    checklistPage.on('pageerror', error => errors.push(error.stack || error.message));
    const missingRequirement = '请在最后一幕交代为何退信。';
    await checklistPage.addInitScript(prompt => localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
      id: '00000000-0000-4000-8000-000000000031', sequence: 3, prompt,
      content: '她把信封放在窗边，最后决定原样退回。\n\n门外有人在等她答复。', deviceId: 'requirements-test', cloudRevision: 0, localDirty: true,
    })), missingRequirement);
    const checklistVersion = '1'.repeat(64);
    const requirementRequests = [];
    let reportMode = 'requirement';
    await checklistPage.route('**/api/evaluate', async route => {
      const body = route.request().postDataJSON();
      requirementRequests.push(body);
      assert.equal(body.purpose, 'save');
      assert.equal(body.instruction, missingRequirement);
      if (reportMode === 'preflight') return route.fulfill({ json: { reviewStatus: 'incomplete', needsRevision: true,
        errorCode: 'DETERMINISTIC_BLOCKED', retryable: false, feedback: '请处理下列正文问题，再重新质检。',
        continuityIssues: [{ code: 'EXACT_DUPLICATE', detail: '删去重复正文。', blocking: true }], reviewPreferencesVersion: 0 } });
      if (reportMode === 'conflict') return route.fulfill({ json: { ...reviewPayload(), reviewStatus: 'incomplete', needsRevision: true, retryable: false,
        requirementConflict: { quotes: [missingRequirement, '把退信原因留到下一章。'], question: '这章交代退信原因，还是留到下一章？' } } });
      if (reportMode === 'recovered') return route.fulfill({ json: { ...reviewPayload(), saveReviewReady: true } });
      return route.fulfill({ json: { ...reviewPayload(80, '还没有写明退信的原因。'), needsRevision: true, reviewPreferencesVersion: 0,
        requirementSources: { version: checklistVersion, sources: [{ key: 'chapter', kind: 'chapter', range: 'chapter', text: missingRequirement }] },
        requirementFindings: [{ id: 'missing', quote: missingRequirement, status: 'unmet', detail: '还没有写明退信的原因。' }],
      } });
    });
    await checklistPage.goto(fixtureUrl);
    const checklistSave = checklistPage.getByRole('button', { name: /^完成第 \d+ 章$/ });
    const report = checklistPage.locator('#critic-panel');
    const checklist = checklistPage.getByRole('dialog', { name: '补充漏检要求' });
    const requirement = report.getByRole('button', { name: new RegExp(missingRequirement) });
    await checklistSave.click();
    await requirement.waitFor();
    assert.equal(await checklist.count(), 0);
    assert.equal(requirementRequests.length, 1);
    assert.equal(requirementRequests[0].requirementConfirmation, undefined);
    assert.equal(await checklistPage.evaluate(() => JSON.parse(localStorage.getItem('chapters')).length), 2);
    await requirement.click();
    assert.equal(await report.getByRole("button", {name:"按这条要求修订"}).count(),0);
    await requirement.click();
    await report.getByRole('button', { name: '按这条要求修订' }).click();
    assert.equal(await checklistPage.locator('#revision-instruction').inputValue(), missingRequirement);
    assert.equal(await checklistPage.locator('#revision-instruction').evaluate(el => document.activeElement === el), true);
    await checklistSave.click();
    await report.getByRole('button', { name: '补充漏检要求' }).click();
    await checklist.getByLabel('遗漏的要求原文').fill(missingRequirement);
    assert.equal(await checklist.getByRole('button', { name: '重新质检' }).isEnabled(), false);
    await checklist.getByRole('button', { name: '加入清单' }).click();
    await checklist.getByRole('button', { name: '重新质检' }).click();
    await requirement.waitFor();
    assert.deepEqual(requirementRequests.at(-1).requirementConfirmation, {
      version: checklistVersion, items: [{ sourceKey: 'chapter', quote: missingRequirement }],
    });

    reportMode = 'conflict';
    await report.getByRole('button', { name: '关闭主编面板' }).click();
    await checklistSave.click();
    await report.getByText('这章交代退信原因，还是留到下一章？').waitFor();
    await report.getByRole('button', { name: '填写你的决定' }).click();
    assert.equal(await checklistPage.locator('#revision-instruction').evaluate(el => document.activeElement === el), true);

    reportMode = 'preflight';
    await checklistPage.getByRole('button', { name: '选择分章位置' }).click();
    await checklistPage.getByRole('button', { name: '从此处另起一章' }).click();
    const splitPreview = checklistPage.getByRole('alertdialog', { name: '预览分章' });
    await splitPreview.getByRole('button', { name: '质检并确认分章' }).press('Enter');
    await splitPreview.getByText('删去重复正文。').waitFor();
    await splitPreview.getByRole('button', { name: '直接编辑草稿' }).press('Enter');
    await checklistPage.getByRole('textbox', { name: '编辑未提交章节草稿' }).waitFor();
    assert.equal(await checklistPage.evaluate(() => JSON.parse(localStorage.getItem('chapters')).length), 2);

    await checklistSave.click();
    await report.getByText('删去重复正文。').waitFor();
    await report.getByRole('button', { name: '打开草稿编辑器' }).click();
    const recoveryEditor = checklistPage.getByRole('textbox', { name: '编辑未提交章节草稿' });
    await checklistPage.waitForFunction(() => document.activeElement?.id === 'draft-editor');
    await recoveryEditor.fill('信封上标着查无此人，她只能将信退回。');
    reportMode = 'recovered';
    await checklistSave.click();
    await checklistPage.waitForFunction(() => JSON.parse(localStorage.getItem('chapters')).length === 3);
    assert.equal(requirementRequests.at(-1).text, '信封上标着查无此人，她只能将信退回。');
    await checklistPage.close();

    reviewMode = 'complete';
    reviewPreferencesVersion = 0;
    reviewPreferences = '';
    const storageKey = 'novel-draft:00000000-0000-4000-8000-000000000001';
    const seedDraft = (target, content) => target.addInitScript(({key,content}) => localStorage.setItem(key, JSON.stringify({
      id: '00000000-0000-4000-8000-000000000005', sequence: 3, prompt: '', content,
      cloudRevision: 0, deviceId: 'fixture', localDirty: true, prompt_request_ids: [],
    })), { key: storageKey, content });
    const cloudPage = await browser.newPage();
    await cloudPage.addInitScript(key => localStorage.setItem(key, '{invalid'), storageKey);
    await cloudPage.goto(fixtureUrl + '?cloud=1');
    await cloudPage.getByText('另一台设备已经保存的草稿。', {exact: true}).waitFor();
    await cloudPage.waitForFunction(key => {
      try { return JSON.parse(localStorage.getItem(key))?.cloudRevision === 2; }
      catch { return false; }
    }, storageKey);
    await cloudPage.close();

    const syncPage = await browser.newPage();
    const unsynced = '跨设备暂存失败后应自动重试。';
    await seedDraft(syncPage, unsynced);
    await syncPage.addInitScript(() => { window.failNextCloudUpload = true; });
    await syncPage.goto(fixtureUrl);
    await syncPage.locator('[data-draft-checkpoint]').getByText(/云端同步失败/).waitFor();
    await syncPage.waitForFunction(key => JSON.parse(localStorage.getItem(key)).localDirty === false, storageKey);
    assert.deepEqual(await syncPage.evaluate(() => window.cloudUploads), [unsynced, unsynced]);
    await syncPage.evaluate(() => { window.holdCloudUpload = true; });
    await syncPage.getByRole('button', {name:'直接编辑草稿'}).click();
    const syncEditor = syncPage.getByRole('textbox', {name:'编辑未提交章节草稿'});
    await syncEditor.fill('第一版上传仍在等待。');
    await syncPage.waitForFunction(() => typeof window.releaseCloudUpload === 'function');
    await syncEditor.fill('第二版应在上一请求结束后自动上传。');
    await delay(3300);
    await syncPage.evaluate(() => { window.holdCloudUpload = false; window.releaseCloudUpload(); });
    await syncPage.waitForFunction(key => JSON.parse(localStorage.getItem(key)).localDirty === false &&
      window.cloudUploads.at(-1) === '第二版应在上一请求结束后自动上传。', storageKey);
    await syncPage.close();

    const bypassPage = await browser.newPage();
    await seedDraft(bypassPage, '作者已经确认跳过质检的完整草稿。');
    await bypassPage.addInitScript(() => { window.failDatabaseSave = true; window.requireSkipConfirmation = true; });
    await bypassPage.goto(fixtureUrl);
    await bypassPage.getByRole('button', {name:'跳过质检保存', exact:true}).first().click();
    await bypassPage.getByRole('button', {name:'确认跳过并保存'}).press('Enter');
    await bypassPage.getByRole('button', {name:'重试保存', exact:true}).first().click();
    await bypassPage.getByText('未经质检通过', {exact:true}).waitFor();
    assert.deepEqual(await bypassPage.evaluate(() => window.saveModes), ['confirmed-unreviewed', 'confirmed-unreviewed']);
    await bypassPage.evaluate(() => {
      const chapters = JSON.parse(localStorage.getItem('chapters'));
      chapters.at(-1).review_status = 'unverified';
      localStorage.setItem('chapters', JSON.stringify(chapters));
    });
    await bypassPage.reload();
    await bypassPage.getByRole('status').getByText('未经质检通过', { exact: true }).waitFor();
    await bypassPage.close();

    const recoveryPage = await browser.newPage();
    await seedDraft(recoveryPage, '档案员已核对签收单，准备提交这一版草稿。');
    const recoveredReviews = [];
    await recoveryPage.route('**/api/evaluate', async route => {
      recoveredReviews.push(route.request().postDataJSON());
      return route.fulfill({ json: recoveredReviews.length === 1 ? {
        ...reviewPayload(0, '模型调用失败，可以重新质检。'),
        reviewStatus: 'incomplete', errorCode: 'REVIEW_PROVIDER_ERROR', retryable: true, needsRevision: true,
      } : { ...reviewPayload(), saveReviewReady: true } });
    });
    await recoveryPage.goto(fixtureUrl);
    await recoveryPage.locator('#critic-toggle-btn').click();
    await recoveryPage.getByText('模型调用失败，可以重新质检。', { exact: true }).waitFor();
    assert.equal(recoveredReviews.length, 1, 'the browser must show the server outcome without starting another review');
    await recoveryPage.locator('#critic-re-eval-btn').click();
    await recoveryPage.locator('#critic-accept-save-btn').click();
    await recoveryPage.getByText('本章已保存，可以继续创作。', { exact: true }).waitFor();
    assert.deepEqual(recoveredReviews.map(request => request.purpose), ['critique', 'save']);
    await recoveryPage.close();

    const normalSavePage = await browser.newPage();
    await seedDraft(normalSavePage, '这份正稿先尝试跳过评审，随后改走普通保存。');
    await normalSavePage.goto(fixtureUrl);
    await normalSavePage.locator('#critic-toggle-btn').click();
    const ordinarySave = normalSavePage.locator('#critic-accept-save-btn');
    await ordinarySave.waitFor();
    await normalSavePage.locator('#critic-toggle-btn').click();
    await normalSavePage.evaluate(() => { window.failDatabaseSave = true; });
    await normalSavePage.getByRole('button', {name:'跳过质检保存', exact:true}).first().click();
    await normalSavePage.getByRole('button', {name:'确认跳过并保存'}).press('Enter');
    await normalSavePage.getByRole('button', {name:'重试保存', exact:true}).first().waitFor();
    await normalSavePage.evaluate(() => { window.failDatabaseSave = true; });
    await normalSavePage.locator('#critic-toggle-btn').click();
    await ordinarySave.click();
    await normalSavePage.locator('#critic-toggle-btn').click();
    await normalSavePage.getByRole('button', {name:'重试保存', exact:true}).first().click();
    await normalSavePage.getByText('本章已保存，可以继续创作。', {exact:true}).waitFor();
    assert.deepEqual(await normalSavePage.evaluate(() => window.saveModes), ['confirmed-unreviewed', 'ordinary', 'ordinary']);
    await normalSavePage.close();

    const pendingPage = await browser.newPage();
    await pendingPage.route('**/rest/v1/generation_requests?**', route => route.fulfill({json: Array(3).fill({status:'refunded'})}));
    await pendingPage.goto(fixtureUrl);
    mode = 'gacha-pending';
    await pendingPage.getByRole('button', {name:'抽卡（消耗 1 点）'}).click();
    for (let tries = 0; pendingCandidates.length < 1 && tries < 100; tries++) await delay(50);
    assert.equal(pendingCandidates.length, 1);
    const cancellation = pendingPage.waitForResponse(response => response.url().endsWith('/cancel') && response.ok());
    await pendingPage.getByRole('button', {name:'放弃本次抽卡'}).click();
    await cancellation;
    for (let tries = 0; pendingCandidates.some(({res}) => !res.destroyed) && tries < 100; tries++) await delay(50);
    assert.ok(pendingCandidates.every(({res}) => res.destroyed), 'closing the batch must abort every in-flight candidate');
    assert.equal(pendingCandidates.length, 1, 'one HTTP request per candidate');
    await pendingPage.close();

    const gachaPickPage = await browser.newPage();
    await gachaPickPage.route('**/rest/v1/generation_requests?**', route => route.fulfill({json: Array(3).fill({status:'refunded'})}));
    await gachaPickPage.goto(fixtureUrl);
    mode = 'gacha-pick';
    const beforePick = pendingCandidates.length;
    await gachaPickPage.getByRole('button', {name:'抽卡（消耗 1 点）'}).click();
    await gachaPickPage.getByRole('button', {name: '就选这个'}).click({ trial: true });
    mode = 'gacha-busy';
    await gachaPickPage.getByRole('button', {name: '换一个（剩 2 次）'}).click();
    await gachaPickPage.getByRole('alert').filter({hasText:'创作服务繁忙'}).waitFor();
    const blockedId = lastRequest.requestId;
    mode = 'gacha-pick';
    await gachaPickPage.getByRole('button', {name: '换一个（剩 2 次）'}).click();
    for (let tries = 0; pendingCandidates.length - beforePick < 1 && tries < 100; tries++) await delay(50);
    const siblings = pendingCandidates.slice(beforePick);
    assert.equal(siblings.length, 1);
    assert.equal(siblings[0].input.requestId, blockedId);
    assert.ok(await gachaPickPage.getByRole('button', {name: /换一个/}).isDisabled());
    await gachaPickPage.getByRole('button', {name: '版本 1'}).click();
    const pickCleanup = gachaPickPage.waitForResponse(response =>
      response.url().endsWith(`/api/gacha/${siblings[0].input.reservationId}/cancel`) && response.ok());
    await gachaPickPage.getByRole('button', {name:'就选这个'}).first().click();
    await pickCleanup;
    for (let tries = 0; siblings.some(({res}) => !res.destroyed) && tries < 100; tries++) await delay(50);
    assert.ok(siblings.every(({res}) => res.destroyed), 'selection must abort unfinished siblings and request reservation cleanup');
    await gachaPickPage.close();

    const incompletePage = await browser.newPage();
    await incompletePage.route('**/rest/v1/generation_requests?**', route => route.fulfill({json: Array(3).fill({status:'succeeded'})}));
    await incompletePage.goto(fixtureUrl);
    mode = 'eof';
    const beforeIncompleteGacha = generationInputs.length;
    await incompletePage.getByRole('button', {name:'抽卡（消耗 1 点）'}).click();
    await incompletePage.getByRole('alert').filter({hasText:'此候选未完整生成'}).waitFor();
    for (const choice of await incompletePage.getByRole('button', {name:'就选这个'}).all()) assert.ok(await choice.isDisabled());
    assert.equal(generationInputs.length - beforeIncompleteGacha, 1);
    await incompletePage.close();

    const capacityPage = await browser.newPage();
    await seedDraft(capacityPage, '她'.repeat(49995));
    mode = 'over-capacity';
    await capacityPage.goto(fixtureUrl);
    const beforeCapacity = generationInputs.length;
    await capacityPage.getByRole('button', {name: /^(接着写本章|继续写第 \d+ 章)$/}).first().click();
    await capacityPage.locator('[data-generation-notice=ready]').filter({hasText:'本章已达到字数上限'}).waitFor();
    await capacityPage.waitForFunction(key => JSON.parse(localStorage.getItem(key)).content.length === 50000, storageKey);
    await capacityPage.getByRole('button', {name: /^(接着写本章|继续写第 \d+ 章)$/}).first().click();
    assert.equal(generationInputs.length - beforeCapacity, 1);
    await capacityPage.getByRole('button', {name: /^完成第 \d+ 章$/}).click();
    await capacityPage.getByText('本章已保存，可以继续创作。', {exact:true}).waitFor();
    assert.equal(await capacityPage.evaluate(() => JSON.parse(localStorage.getItem('chapters')).at(-1).content.length), 50000);
    await capacityPage.close();

    const scopePage = await browser.newPage();
    scopePage.on('pageerror', error => errors.push(error.stack || error.message));
    const continuationKey = '00000000-0000-4000-8000-000000000071';
    const prefix = '她核对了最后一份凭证，前文在这里收住。';
    const scopedProse = '她把剩下的账册全部封存。';
    await scopePage.addInitScript(({ content, key }) => localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
      id: '00000000-0000-4000-8000-000000000032', sequence: 3, prompt: '', content, prompt_request_ids: [key],
      instruction_state: { ranges: { [key]: null } }, deviceId: 'range-test', cloudRevision: 0, localDirty: true,
    })), { content: prefix + '\r\n\r\n' + scopedProse, key: continuationKey });
    let scopedRequest;
    await scopePage.route('**/api/evaluate', route => {
      const body = route.request().postDataJSON();
      const range = body.instructionState.ranges[continuationKey];
      if (range) {
        scopedRequest = body;
        return route.fulfill({ json: { ...reviewPayload(), saveReviewReady: true, reviewPreferencesVersion: 0 } });
      }
      return route.fulfill({ json: { ...reviewPayload(), reviewStatus: 'incomplete', needsRevision: true, reviewPreferencesVersion: 0,
        requirementFindings: [{ id: 'scope', sourceKey: continuationKey, source: 'continuation', range: null,
          quote: '接下来封存账册。', status: 'unverified', detail: '' }],
      } });
    });
    await scopePage.goto(fixtureUrl);
    const scopeSave = scopePage.getByRole('button', { name: /^完成第 \d+ 章$/ });
    await scopeSave.click();
    await scopePage.getByRole('button', { name: '重新定位范围' }).click();
    const scopePicker = scopePage.getByRole('dialog', { name: '重新定位范围' });
    const input = scopePicker.getByLabel('选择适用正文');
    await input.focus();
    await input.evaluate((element, size) => element.setSelectionRange(element.value.length - size, element.value.length), scopedProse.length);
    await input.press('Shift');
    await scopePicker.getByRole('button', { name: '使用所选范围' }).click();
    await scopePage.getByText('已更新指令范围，请重新质检。').waitFor();
    await scopeSave.click();
    await scopePage.getByText('本章已保存，可以继续创作。', { exact: true }).waitFor();
    const newRange = scopedRequest.instructionState.ranges[continuationKey];
    assert.deepEqual(newRange, { start: prefix.length + 4, end: scopedRequest.text.length });
    assert.equal(scopedRequest.text.slice(newRange.start, newRange.end), scopedProse);
    await scopePage.close();

    const softPage = await browser.newPage();
    softPage.on('pageerror', error => errors.push(error.stack || error.message));
    const natural = '我对完凭证才发现，两个账本上记的是同一笔钱。';
    await softPage.addInitScript(content => localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify({
      id: '00000000-0000-4000-8000-000000000033', sequence: 3, prompt: '', content, deviceId: 'soft-test', cloudRevision: 0, localDirty: true,
    })), '经过核查确认，账本所载两笔款项实际为同一项付款。');
    await softPage.route('**/api/refine', route => route.fulfill({ body: '\n\n' + JSON.stringify({ content: natural }), contentType: 'application/json' }));
    await softPage.route('**/api/evaluate', async route => {
      await delay(350);
      return route.fulfill({ json: { ...reviewPayload(), reviewPreferencesVersion: 0,
        revisionGoal: { status: 'met', evidence: natural, detail: '把核查结论改成了更自然的第一人称叙述。' }, revisionAdoptionReady: true,
      } });
    });
    await softPage.goto(fixtureUrl);
    await softPage.locator('#revision-instruction').fill('让语气更自然一点');
    await softPage.getByRole('button', { name: '修订整章' }).click();
    const polishPreview = softPage.getByRole('region', { name: '整章修订预览' });
    const adoptPolish = polishPreview.getByRole('button', { name: '采纳修订' });
    assert.equal(await adoptPolish.isEnabled(), false);
    await polishPreview.getByText('把核查结论改成了更自然的第一人称叙述。').waitFor();
    await adoptPolish.click();
    await softPage.locator('article').getByText(natural).waitFor();
    await softPage.close();

    const mobileContext = await browser.newContext({ viewport: { width: 320, height: 720 } });
    const mobilePage = await mobileContext.newPage();
    mobilePage.on('pageerror', error => errors.push(error.stack || error.message));
    let mobileGenCalls = 0;
    await mobilePage.route('**/api/generate', async route => {
      mobileGenCalls += 1;
      const delta = mobileGenCalls === 1
        ? '移动端首段测试正文。\\n\\n第二段推动冲突继续发展。'
        : '第三段雨水敲打着窗棂，两人终于亮明底牌。';
      return route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
        body: [
          `data: {"type":"text-start","id":"m${mobileGenCalls}"}\n\n`,
          `data: {"type":"text-delta","id":"m${mobileGenCalls}","delta":"${delta}"}\n\n`,
          `data: {"type":"text-end","id":"m${mobileGenCalls}"}\n\n`,
          'data: {"type":"finish","finishReason":"stop"}\n\n',
          'data: [DONE]\n\n',
        ].join(''),
      });
    });
    let mobileEvalCalls = 0;
    await mobilePage.route('**/api/evaluate', async route => {
      mobileEvalCalls += 1;
      assert.equal(route.request().postDataJSON().purpose,'save');
      return route.fulfill({
        json: {
          ...reviewPayload(70, '需要补充人物动机'),
          needsRevision: true,
          reviewPreferencesVersion: 0,
          evaluations: [{ rule: '动机铺垫', violated: true, detail: '缺乏动机交代', deduction: 30 }],
          paragraphComments: [{ paragraph: 1, quote: '移动端首段测试正文。', issue: '开场略急', suggestion: '补充主角停顿原因', severity: 'major' }],
          requestAdherence: { followed: false, detail: '尚缺停顿原因。' },
        },
      });
    });
    await mobilePage.goto(fixtureUrl);
    await mobilePage.getByText('已保存 2 章').waitFor();
    assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    assert.equal(await mobilePage.locator('button.fixed[aria-label="我的设定"]').isVisible(), false);
    assert.equal(await mobilePage.locator('#story-settings-btn').isVisible(), true);
    const primarySlot = mobilePage.locator('[data-studio-primary-action]');
    assert.equal(await primarySlot.getAttribute('data-studio-primary-action'), 'startChapter');
    assert.equal(await primarySlot.locator('button').count(), 1);
    const instrBox320 = await mobilePage.locator('#chapter-instruction').boundingBox();
    const primaryBox320 = await primarySlot.locator('button').boundingBox();
    assert.ok(instrBox320 && primaryBox320);
    assert.ok(instrBox320.width >= 230, `expected full-row instruction width >= 230 at 320px, got ${instrBox320.width}`);
    assert.ok(primaryBox320.y >= instrBox320.y + instrBox320.height - 1, 'primary action must stack below instruction input');

    await primarySlot.locator('button').click();
    await mobilePage.getByText('移动端首段测试正文。').waitFor();
    await mobilePage.locator('[data-studio-primary-action="completeChapter"]').waitFor();
    assert.equal(await primarySlot.locator('button').count(), 1);
    assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

    await mobilePage.locator('#chapter-instruction').fill('接着写下雨夜摊牌');
    await mobilePage.locator('[data-studio-primary-action="continueChapter"]').waitFor();
    assert.equal(await primarySlot.locator('button').count(), 1);
    await mobilePage.locator('#chapter-instruction').fill('');
    await mobilePage.locator('[data-studio-primary-action="completeChapter"]').waitFor();

    await mobilePage.locator('#chapter-instruction').fill('接着写下雨夜摊牌');
    await primarySlot.locator('button').click();
    await mobilePage.getByText('第三段雨水敲打着窗棂').waitFor();
    await mobilePage.locator('[data-studio-primary-action="completeChapter"]').waitFor();
    assert.equal(mobileEvalCalls,0);
    await primarySlot.locator('button').click();
    await mobilePage.locator('[data-studio-primary-action="reviewChapter"]').waitFor();
    assert.equal(mobileEvalCalls,1);
    await mobilePage.locator('#critic-close-btn').click();
    assert.equal(await primarySlot.locator('button').count(), 1);
    assert.match(await primarySlot.locator('button').innerText(), /处理质检意见/);
    assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

    await primarySlot.locator('button').click();
    await mobilePage.locator('#critic-panel').waitFor({ state: 'visible' });
    const criticBox320 = await mobilePage.locator('#critic-panel').boundingBox();
    assert.ok(criticBox320 && criticBox320.x >= -1 && criticBox320.x + criticBox320.width <= 321);
    assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await mobilePage.locator('#critic-close-btn').click();

    await mobilePage.setViewportSize({ width: 390, height: 844 });
    assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    const instrBox390 = await mobilePage.locator('#chapter-instruction').boundingBox();
    const primaryBox390 = await primarySlot.locator('button').boundingBox();
    assert.ok(instrBox390 && primaryBox390);
    assert.ok(instrBox390.width >= 300, `expected full-row instruction width >= 300 at 390px, got ${instrBox390.width}`);
    assert.ok(primaryBox390.y >= instrBox390.y + instrBox390.height - 1);
    await mobileContext.close();

    const versionContext = await browser.newContext();
    const versionPage = await versionContext.newPage();
    versionPage.on('pageerror', error => errors.push(error.stack || error.message));
    await versionPage.addInitScript(() => localStorage.setItem('chapterVersions', JSON.stringify([
      { id: 'ver-old-1', content: '这是旧版本正文，包含被删掉的旧线索。', created_at: '2026-12-01T10:00:00.000Z' },
    ])));
    await versionPage.goto(fixtureUrl);
    await versionPage.getByText('已保存 2 章').waitFor();
    await versionPage.getByRole('button', { name: '查看历史版本' }).click();
    await versionPage.getByRole('button', { name: '对比差异' }).waitFor();
    assert.equal(await versionPage.getByRole('region', { name: '整章修订预览' }).count(), 0);
    await versionPage.getByRole('button', { name: '对比差异' }).click();
    await versionPage.getByRole('button', { name: '收起差异' }).waitFor();
    await versionPage.getByText(/\d+ 处修改/).waitFor();
    await versionPage.getByText('包含被删掉的旧线索').waitFor();
    assert.equal(await versionPage.getByRole('region', { name: '整章修订预览' }).count(), 0);
    await versionPage.getByRole('button', { name: '收起差异' }).click();
    await versionPage.getByRole('button', { name: '对比差异' }).waitFor();
    await versionPage.getByRole('button', { name: '将此版本作为修订稿' }).click();
    await versionPage.getByRole('region', { name: '整章修订预览' }).waitFor();
    await versionContext.close();

    // --- Dual-tab checkpoint guard regression ---
    const tabGuardDraft = {
      id: '00000000-0000-4000-8000-000000000099', sequence: 2, prompt: '双标签测试',
      content: '标签A的旧正文。', cloudRevision: 0, deviceId: 'tab-guard-test',
      localDirty: false, prompt_request_ids: [],
    };
    const tabGuardContext = await browser.newContext();
    const tabA = await tabGuardContext.newPage();
    tabA.on('pageerror', error => errors.push(error.stack || error.message));
    await tabA.addInitScript(draft => {
      localStorage.setItem('novel-draft:00000000-0000-4000-8000-000000000001', JSON.stringify(draft));
    }, tabGuardDraft);
    await tabA.goto(fixtureUrl);
    await tabA.getByText('标签A的旧正文。').waitFor();

    const tabB = await tabGuardContext.newPage();
    tabB.on('pageerror', error => errors.push(error.stack || error.message));
    await tabB.goto(fixtureUrl);
    await tabB.getByText('标签A的旧正文。').waitFor();

    // Let both tabs settle their initial idle checkpoints
    await delay(500);

    // Simulate a write from another tab without checkpoint metadata.
    await tabB.evaluate(() => {
      const key = 'novel-draft:00000000-0000-4000-8000-000000000001';
      const draft = JSON.parse(localStorage.getItem(key));
      draft.content = '标签B的全新正文。';
      draft.localDirty = true;
      localStorage.setItem(key, JSON.stringify(draft));
    });

    // Verify Tab B's content is stored
    const afterTabB = await tabB.evaluate(() =>
      JSON.parse(localStorage.getItem('novel-draft:00000000-0000-4000-8000-000000000001')));
    assert.equal(afterTabB.content, '标签B的全新正文。');

    // Wait for any pending idle timers to settle before the visibility change
    await delay(500);

    // Tab A goes hidden — trigger visibilitychange with document.hidden = true
    await tabA.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, writable: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await delay(300);

    // The critical assertion: Tab B's content must still be in localStorage, not overwritten by Tab A
    const afterTabAHidden = await tabA.evaluate(() =>
      JSON.parse(localStorage.getItem('novel-draft:00000000-0000-4000-8000-000000000001')));
    assert.equal(afterTabAHidden.content, '标签B的全新正文。',
      'stale tab must not overwrite a newer checkpoint from another tab');
    await tabGuardContext.close();
    console.log('PASS: dual-tab checkpoint guard prevents stale overwrite');

    await checkWithdrawal(browser, fixtureUrl, errors);
    await checkSuggestRevision(browser, fixtureUrl);
    await checkStoryRevisionTimeout(browser, fixtureUrl);

    assert.deepEqual(errors, []);
    console.log('PASS: reader flow, stale review isolation, review preferences, edits during review, local patches and undo, save preflight, Markdown/echo preservation, suggest revision, and draft/saved suggestion adoption. Fixture AI and persistence.');
  } finally { if (browser) await browser.close(); server.closeAllConnections(); server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
