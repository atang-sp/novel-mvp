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
    import BalanceBadge from './src/components/BalanceBadge';
    import { watchBatchCredits } from './src/lib/credits-client';
    window.watchBatchCredits = watchBatchCredits;
    createRoot(document.getElementById('root')).render(<BalanceBadge initialCredits={10} />);
  `, loader: 'tsx', resolveDir: root }, bundle: true, write: false, format: 'iife', jsx: 'automatic',
  alias: { '@': root + '/src' },
  plugins: [browserIntlFixture(), { name: 'balance-fixture', setup(build) {
    build.onResolve({ filter: /utils\/supabase\/client$/ }, () => ({ path: 'client', namespace: 'fixture' }))
    build.onLoad({ filter: /^client$/, namespace: 'fixture' }, () => ({ loader: 'js', contents: `
      window.testCredits = 10;
      window.batchStatuses = ['reserved', 'reserved', 'reserved'];
      window.batchStatusReads = 0;
      export function createClient() { return {
        auth: { getUser: async () => ({ data: { user: { id: 'owner' } } }) },
        from: table => ({ select: () => ({ eq: () => ({
          single: async () => ({ data: { credits: window.testCredits } }),
          abortSignal() { return this },
          then: resolve => {
            window.batchStatusReads++;
            return Promise.resolve({ data: window.batchStatuses.map(status => ({ status })) }).then(resolve);
          }
        }) }) })
      } }
    ` }))
    build.onResolve({ filter: /i18n\/routing$/ }, () => ({ path: 'routing', namespace: 'fixture' }))
    build.onLoad({ filter: /^routing$/, namespace: 'fixture' }, () => ({ loader: 'jsx', resolveDir: root, contents: `
      import React from 'react'; export const Link = ({ href, children, ...props }) => <a href={href} {...props}>{children}</a>;
    ` }))
  } }] })
  const server = http.createServer((req, res) => {
    if (req.url === '/bundle.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].text); return }
    res.setHeader('Content-Type', 'text/html'); res.end('<div id="root"></div><script src="/bundle.js"></script>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
    const page = await browser.newPage()
    const errors = []; page.on('pageerror', error => errors.push(error.message))
    await page.goto(`http://127.0.0.1:${server.address().port}`)
    await page.getByText('可用 10 点').waitFor()
    await page.evaluate(() => {
      window.testCredits = 7
      window.dispatchEvent(new CustomEvent('credits-changed', { detail: { phase: 'reserved' } }))
    })
    await page.getByText('可用 7 点').waitFor()
    await page.getByText('结算中').waitFor()
    await page.evaluate(() => {
      window.testCredits = 8
      window.dispatchEvent(new CustomEvent('credits-changed', { detail: { phase: 'settled' } }))
    })
    await page.getByText('可用 8 点').waitFor()
    assert.equal(await page.getByText('结算中').count(), 0)
    await page.evaluate(() => {
      window.testCredits = 5
      window.dispatchEvent(new CustomEvent('credits-changed', { detail: { phase: 'reserved' } }))
      window.watchBatchCredits('batch-1')
      window.watchBatchCredits('batch-1')
    })
    await page.getByText('可用 5 点').waitFor()
    await page.getByText('结算中').waitFor()
    await page.evaluate(() => {
      window.testCredits = 6
      window.batchStatuses = ['succeeded', 'refunded', 'succeeded']
    })
    await page.getByText('可用 6 点').waitFor({ timeout: 10000 })
    await page.getByText('结算中').waitFor({ state: 'detached', timeout: 10000 })
    assert.equal(await page.evaluate(() => window.batchStatusReads), 2, 'one poller per batch')
    assert.deepEqual(errors, [])
    console.log('PASS: balance refreshes after reservation and final settlement')
  } finally { if (browser) await browser.close(); server.closeAllConnections(); server.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
