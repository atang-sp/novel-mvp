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
    import LorebookPanel from './src/app/[locale]/stories/[id]/LorebookPanel';
    createRoot(document.getElementById('root')).render(<LorebookPanel storyId="00000000-0000-4000-8000-000000000001" onClose={() => {}} />);
  `, loader: 'tsx', resolveDir: root }, bundle: true, write: false, format: 'iife', jsx: 'automatic',
  alias: { '@': root + '/src' },
  plugins: [browserIntlFixture(), { name: 'mock-supabase', setup(build) {
    build.onResolve({ filter: /utils\/supabase\/client$/ }, () => ({ path: 'client', namespace: 'fixture' }))
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ loader: 'js', contents: `
      const cards = [{ id: 'one', name: '沈见微', aliases: [], category: 'character', content: '冷静，守规矩。', pinned: false, entity_state: {} }];
      window.testCards = cards;
      const client = { from() { return {
        select: () => ({ eq: () => ({ order: async () => ({ data: [...cards], error: null }) }) }),
        update: values => ({ eq: (field, id) => ({ eq: () => ({ select: () => ({ single: async () => {
          const card = cards.find(item => item.id === id); Object.assign(card, values);
          return { data: { ...card }, error: null };
        } }) }) }) }),
        insert: rows => ({ select: () => ({ single: async () => {
          const card = { ...rows[0], id: 'two', entity_state: {} }; cards.unshift(card);
          return { data: card, error: null };
        } }) }),
        delete: () => ({ eq: (field, id) => ({ then: resolve => {
          const index = cards.findIndex(card => card.id === id); if (index >= 0) cards.splice(index, 1);
          return Promise.resolve({ error: null }).then(resolve);
        } }) }),
      } } };
      export function createClient() { return client; }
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
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const errors = []; page.on('pageerror', error => errors.push(error.message))
    await page.goto(`http://127.0.0.1:${server.address().port}`)
    const removeButton = page.getByRole('button', { name: '删除设定卡：沈见微' })
    await removeButton.waitFor()
    assert.equal(await removeButton.isVisible(), true)
    await page.getByRole('button', { name: '编辑设定卡：沈见微' }).click()
    await page.getByPlaceholder('描述具体设定，越具体越好…').fill('冷静，而且愿意解释规则。')
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.getByText('冷静，而且愿意解释规则。').waitFor()
    await page.getByRole('button', { name: '全局常驻：沈见微' }).click()
    const pinned = page.getByRole('button', { name: '取消常驻：沈见微' })
    await pinned.waitFor()
    assert.equal(await pinned.getAttribute('aria-pressed'), 'true')
    await page.getByRole('button', { name: '新增设定卡片' }).click()
    await page.getByPlaceholder('如：张三').fill('林澈')
    await page.getByPlaceholder('描述具体设定，越具体越好…').fill('第一人称主角。')
    await page.getByRole('checkbox').check()
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.getByRole('button', { name: '取消常驻：林澈' }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.testCards.map(card => [card.name, card.pinned])), [['林澈', true], ['沈见微', true]])
    page.on('dialog', dialog => dialog.accept())
    await page.getByRole('button', { name: '删除设定卡：沈见微' }).click()
    await page.getByRole('button', { name: '删除设定卡：沈见微' }).waitFor({ state: 'detached' })
    assert.deepEqual(await page.evaluate(() => window.testCards.map(card => card.name)), ['林澈'])
    assert.deepEqual(errors, [])
    console.log('PASS: existing role pin toggles and new role can be pinned at creation')
  } finally { if (browser) await browser.close(); server.closeAllConnections(); server.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
