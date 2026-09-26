const esbuild = require('esbuild')
const { chromium } = require('playwright')
const http = require('node:http')
const path = require('node:path')
const assert = require('node:assert/strict')

const root = path.resolve(__dirname, '..')
process.env.LD_LIBRARY_PATH = [path.join(process.env.HOME || '', '.local/lib'), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':')

;(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `
    import React from 'react'; import { createRoot } from 'react-dom/client';
    import StorySetupForm from './src/app/[locale]/stories/new/StorySetupForm';
    createRoot(document.getElementById('root')).render(<StorySetupForm />);
  `, loader: 'tsx', resolveDir: root }, bundle: true, write: false, format: 'iife', jsx: 'automatic',
  alias: { '@': root + '/src' },
  plugins: [{ name: 'creation-fixtures', setup(build) {
    build.onResolve({ filter: /next-intl$/ }, () => ({ path: 'intl', namespace: 'fixture' }))
    build.onLoad({ filter: /^intl$/, namespace: 'fixture' }, () => ({ loader: 'js', contents: `export const useLocale = () => 'zh';` }))
    build.onResolve({ filter: /i18n\/routing$/ }, () => ({ path: 'routing', namespace: 'fixture' }))
    build.onLoad({ filter: /^routing$/, namespace: 'fixture' }, () => ({ loader: 'js', contents: `
      export const useRouter = () => ({ push: path => { window.pushedPath = path } });
    ` }))
    build.onResolve({ filter: /stories\/new\/actions$|^\.\/actions$/ }, args => args.importer.endsWith('QuickStoryForm.tsx') || args.importer.endsWith('AdvancedStoryForm.tsx') ? { path: 'actions', namespace: 'fixture' } : undefined)
    build.onLoad({ filter: /^actions$/, namespace: 'fixture' }, () => ({ loader: 'js', contents: `
      export async function createStoryForGeneration(data) {
        window.submitted = Object.fromEntries(data.entries());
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
    await page.getByRole('tab', { name: '快速创作' }).waitFor({ timeout: 5000 }).catch(async error => {
      console.error('Creation form failed to mount:', await page.locator('body').innerText(), errors)
      throw error
    })
    await page.getByLabel('补充偏好（可选）').fill('请让角色主动道歉。')
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: /开启创作之旅/ }).click()
    await page.waitForFunction(() => window.pushedPath === '/stories/story-id?init=multi')
    assert.equal(await page.evaluate(() => window.submitted.creationMode), 'quick')
    assert.equal(await page.evaluate(() => window.submitted.notes), '请让角色主动道歉。')
    await page.reload()
    await page.getByRole('tab', { name: '进阶创作' }).click()
    await page.getByLabel('世界观与剧情设定（可选）').fill('自定义城市。')
    await page.getByLabel('角色卡（可直接修改预设）').fill('成年角色甲，31岁。')
    await page.getByLabel('开场要求（可直接修改预设）').fill('车站坦白。')
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: /开启创作之旅/ }).click()
    await page.waitForFunction(() => window.pushedPath === '/stories/story-id?init=multi')
    assert.deepEqual(await page.evaluate(() => [window.submitted.creationMode, window.submitted.premise, window.submitted.characterCards, window.submitted.opening]),
      ['advanced', '自定义城市。', '成年角色甲，31岁。', '车站坦白。'])
    assert.deepEqual(errors, [])
    console.log('PASS: quick and advanced creation submit custom settings into the same staged first chapter')
  } finally { if (browser) await browser.close(); server.closeAllConnections(); server.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
