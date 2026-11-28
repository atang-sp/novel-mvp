const esbuild = require('esbuild')
const { chromium } = require('playwright')
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const browserIntlFixture = require('./browser-intl-fixture.cjs')
const root = path.resolve(__dirname, '..')
const localLib = path.join(process.env.HOME || '', '.local/lib')
process.env.LD_LIBRARY_PATH = [localLib, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':')
const id = '00000000-0000-4000-8000-000000000001'
const chapters = Array.from({ length: 1201 }, (_, index) => ({ id: `chapter-${index + 1}`, sequence: index + 1, title: `标题${index + 1}`, content: `第${index + 1}章唯一正文。` }))

;(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `
    import React from 'react'; import { createRoot } from 'react-dom/client';
    import PrivateReader from './src/app/[locale]/stories/[id]/ReaderClient';
    import PublicReader from './src/app/[locale]/share/[id]/PublicReaderClient';
    const chapters = Array.from({length:1201},(_,index)=>({id:'chapter-'+(index+1),sequence:index+1,title:'标题'+(index+1),content:index===0?'第1章唯一正文。':index===1200?'第1201章唯一正文。':''}));
    const isPublic=new URL(location.href).pathname.includes('/share/');
    createRoot(document.getElementById('root')).render(isPublic
      ? <PublicReader storyId="${id}" title="长篇测试" segments={chapters.slice(0,200).map((item,index)=>({...item,content:index===0?item.content:''}))} chapterCount={1201} latestSequence={1201}/>
      : <PrivateReader storyId="${id}" title="长篇测试" initialSegments={chapters.slice(-200).map((item,index)=>({...item,content:index===199?item.content:''}))} initialChapterCount={1201} initialLatestSequence={1201} premise="测试"/>);
  `, loader: 'tsx', resolveDir: root }, bundle: true, write: false, format: 'iife', jsx: 'automatic', alias: { '@': root + '/src' },
  define: { 'process.env.NEXT_PUBLIC_SUPABASE_URL': '"http://127.0.0.1:54321"', 'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': '"test-key"' },
  plugins: [browserIntlFixture(), { name: 'routing', setup(build) {
    build.onResolve({ filter: /^@\/i18n\/routing$/ }, () => ({ path: 'routing', namespace: 'fixture' }))
    build.onLoad({ filter: /^routing$/, namespace: 'fixture' }, () => ({ loader: 'jsx', resolveDir: root, contents: "import React from 'react'; export const Link=({href,children,...props})=><a href={href} {...props}>{children}</a>" }))
  } }, { name: 'actions', setup(build) {
    build.onResolve({ filter: /actions$/ }, args => args.importer.endsWith('ReaderClient.tsx') || args.importer.endsWith('StoryShareModal.tsx') ? { path: 'actions', namespace: 'fixture' } : undefined)
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ loader: 'js', contents: `
      export async function getChapterVersions(){return []}
      export async function getSeriesDiagnosis(){return {findings:[],truncated:false,memoryPending:false}}
      export async function getStoryShareStatus(){return {isPublic:false,reason:''}}
      export async function toggleStoryPublic(){return {success:true,isPublic:false}}
      export async function trySaveSegment(...args){
        try { return {ok:true,chapter:await saveSegment(...args)}; } catch(error) { return {ok:false,error:error.message}; }
      }
      export async function saveSegment(){throw new Error('not used')}
      export async function replaceSavedSegment(){throw new Error('not used')}
      export async function tryReplaceSavedSegment(){throw new Error('not used')}
      export async function getCommittedChapter(){return null}
      export async function getCloudDraft(){return null}
      export async function saveDraftToCloud(){return {success:true,conflict:false,revision:1}}
      export async function replaceConflictedDraft(){return {success:true,conflict:false,revision:1}}
      export async function deleteCloudDraft(){return true}
      export async function submitFeedback(){return {success:true}}
      export async function retryMemoryUpdate(){return {status:'complete'}}
      export async function wakeStuckMemoryJob(){return {status:'pending'}}
      export async function forceSkipMemory(story,sequence){window.skippedSequence=sequence;return {status:'complete'}}
    ` }))
  } }] })
  const calls = []
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].text); return }
    if (req.url.startsWith('/api/') && req.url.includes('/chapters?')) {
      const url = new URL(req.url, 'http://localhost')
      const after = Number(url.searchParams.get('after')), limit = Number(url.searchParams.get('limit'))
      calls.push({ path: url.pathname, after, limit })
      assert.ok(limit <= 200 && limit >= 1)
      res.setHeader('Content-Type', 'application/json')
      const before = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : Infinity
      const directory = url.searchParams.get('directory') === '1'
      const matching = chapters.filter(item => item.sequence > after && item.sequence < before)
      const batch = (before === Infinity ? matching : matching.reverse()).slice(0, limit)
      res.end(JSON.stringify({ chapters: (before === Infinity ? batch : batch.reverse()).map(item => directory ? { id: item.id, sequence: item.sequence, title: item.title } : item) }))
      return
    }
    res.setHeader('Content-Type', 'text/html')
    res.end('<html lang="zh-CN"><meta charset="utf-8"><div id="root"></div><script src="/bundle.js"></script></html>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
    for (const mode of ['private', 'share']) {
      const context = await browser.newContext({ acceptDownloads: true })
      const page = await context.newPage()
      const errors = []; page.on('pageerror', error => { errors.push(error.message); console.error('page error:', error.stack) })
      page.on('console', message => { if (message.type() === 'error') console.error('console:', message.text()) })
      await page.goto(`http://127.0.0.1:${server.address().port}/${mode}/`)
      const selector = mode === 'private' ? '#chapter-select' : '#public-chapter-select'
      await page.locator(selector).waitFor()
      assert.equal(await page.locator(`${selector} option`).count(), 200)
      await page.getByRole('spinbutton', { name: /跳转章节号|Chapter number/ }).fill('1001')
      await page.getByRole('button', { name: /跳转|Go/, exact: true }).click()
      await page.getByText('第1001章唯一正文。').waitFor()
      assert.ok(calls.some(call => call.after === 1000 && call.limit === 1))
      await page.getByRole('button', { name: /导出/ }).first().click()
      const downloadPromise = page.waitForEvent('download')
      await page.getByRole('button', { name: /TXT|纯文本/ }).click()
      const download = await downloadPromise
      const exported = fs.readFileSync(await download.path(), 'utf8')
      assert.match(exported, /第1章唯一正文。/)
      assert.match(exported, /第1001章唯一正文。/)
      assert.match(exported, /第1201章唯一正文。/)
      assert.equal((exported.match(/唯一正文。/g) || []).length, 1201)
      assert.deepEqual(errors, [])
      await context.close()
    }
    console.log('PASS: private and public readers navigate 1201 chapters and export every chapter in 200-chapter batches')
  } finally { if (browser) await browser.close(); server.closeAllConnections(); server.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
