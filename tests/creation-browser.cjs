const esbuild = require('esbuild')
const { chromium } = require('playwright')
const http = require('node:http')
const path = require('node:path')
const assert = require('node:assert/strict')
const browserIntlFixture = require('./browser-intl-fixture.cjs')

const root = path.resolve(__dirname, '..')
process.env.LD_LIBRARY_PATH = [path.join(process.env.HOME || '', '.local/lib'), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':')

;(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `
    import React from 'react'; import { createRoot } from 'react-dom/client';
    import StorySetupForm from './src/app/[locale]/stories/new/StorySetupForm';
    import QuickStoryForm from './src/app/[locale]/stories/new/QuickStoryForm';
    import AdvancedStoryForm from './src/app/[locale]/stories/new/AdvancedStoryForm';
    const mode = new URL(location.href).searchParams.get('mode');
    createRoot(document.getElementById('root')).render(mode === 'quick' ? <QuickStoryForm /> : mode === 'advanced' ? <AdvancedStoryForm /> : <StorySetupForm />);
  `, loader: 'tsx', resolveDir: root }, bundle: true, write: false, format: 'iife', jsx: 'automatic',
  alias: { '@': root + '/src' }, define: { 'process.env.NEXT_PUBLIC_SUPABASE_URL': '"https://fixture.supabase.co"', 'process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': '"fixture"' },
  plugins: [browserIntlFixture(), { name: 'creation-fixtures', setup(build) {
    build.onResolve({ filter: /i18n\/routing$/ }, () => ({ path: 'routing', namespace: 'fixture' }))
    build.onLoad({ filter: /^routing$/, namespace: 'fixture' }, () => ({ loader: 'js', contents: `
      export const useRouter = () => ({ push: path => { window.pushedPath = path } });
    ` }))
    build.onResolve({ filter: /stories\/new\/actions$|^\.\/actions$/ }, args => args.importer.endsWith('QuickStoryForm.tsx') || args.importer.endsWith('AdvancedStoryForm.tsx') || args.importer.endsWith('TagStoryForm.tsx') ? { path: 'actions', namespace: 'fixture' } : undefined)
    build.onLoad({ filter: /^actions$/, namespace: 'fixture' }, () => ({ loader: 'js', contents: `
      export async function createStoryForGeneration(data) {
        window.submitted = Object.fromEntries(data.entries());
        window.submittedTags = data.getAll('tagIds');
        return { id: 'story-id' };
      }
    ` }))
  } }] })
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].text); return }
    res.setHeader('Content-Type', 'text/html'); res.end('<html lang="zh-CN"><meta charset="utf-8"><div id="root"></div><script src="/bundle.js"></script></html>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
    const page = await browser.newPage()
    const errors = []; page.on('pageerror', error => errors.push(error.message))
    await page.goto(`http://127.0.0.1:${server.address().port}`)
    await page.getByRole('heading', { name: '快速捏脸' }).waitFor()
    assert.equal(await page.getByRole('tab').count(), 2)
    await page.getByLabel('现代职场', { exact: true }).check()
    await page.getByLabel('冷酷禁欲', { exact: true }).check()
    await page.getByRole('button', { name: '自定义' }).first().click()
    await page.getByPlaceholder('用你自己的文字描述这个维度的设定……').fill('海边城市')
    await page.getByLabel('补充偏好（可选）').fill('加入一场对话')
    await page.locator('input[name="adult_terms"]').check()
    await page.getByRole('button', { name: /开启创作之旅/ }).click()
    await page.waitForFunction(() => window.pushedPath === '/stories/story-id?init=multi')
    assert.equal(await page.evaluate(() => window.submitted.creationMode), 'tag')
    assert.deepEqual(await page.evaluate(() => window.submittedTags), ['modern_corp', 'cold'])
    assert.equal(await page.evaluate(() => window.submitted.customTag_world), '海边城市')
    assert.equal(await page.evaluate(() => window.submitted.notes), '加入一场对话')
    await page.goto(`http://127.0.0.1:${server.address().port}/?mode=quick`)
    await page.getByLabel('补充偏好（可选）').fill('请让角色主动道歉。')
    await page.locator('input[name="adult_terms"]').check()
    await page.getByRole('button', { name: /开启创作之旅/ }).click()
    await page.waitForFunction(() => window.pushedPath === '/stories/story-id?init=multi')
    assert.equal(await page.evaluate(() => window.submitted.creationMode), 'quick')
    assert.equal(await page.evaluate(() => window.submitted.notes), '请让角色主动道歉。')
    await page.goto(`http://127.0.0.1:${server.address().port}/?mode=advanced`)
    assert.equal(await page.getByLabel('创作要求').inputValue(), '')
    await page.locator('input[name="adult_terms"]').check()
    await page.getByRole('button', { name: /开启创作之旅/ }).click()
    assert.equal(await page.getByRole('alert').textContent(), '请输入创作要求。')
    await page.getByLabel('创作要求').fill('成年角色甲和乙在自定义城市相遇。')
    await page.getByLabel('篇幅').selectOption('short')
    await page.getByRole('button', { name: /开启创作之旅/ }).click()
    await page.waitForFunction(() => window.pushedPath === '/stories/story-id?init=multi')
    assert.equal(await page.evaluate(() => window.submitted.creationMode), 'advanced')
    assert.equal(await page.evaluate(() => window.submitted.premise), '成年角色甲和乙在自定义城市相遇。')
    assert.equal(await page.evaluate(() => window.submitted.title), '未命名故事')
    assert.equal(await page.evaluate(() => window.submitted.storyLength), 'short')
    assert.equal(await page.evaluate(() => window.submitted.characterCards), undefined)
    assert.equal(await page.evaluate(() => window.submitted.opening), undefined)
    assert.deepEqual(errors, [])
    console.log('PASS: quick setup and advanced creation submit custom settings into the staged first chapter')
  } finally { if (browser) await browser.close(); server.closeAllConnections(); server.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
