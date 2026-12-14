const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { Readable } = require('node:stream')
const fs = require('node:fs/promises')
const { chromium } = require('playwright')
const postcss = require('postcss')
const tailwind = require('tailwindcss')
const { storyId } = require('../scripts/writing/sandbox.cjs')
const { bundleReader } = require('../scripts/writing/browser-fixture.cjs')
const { createRefillStory, contents, draftOpening, draftEnding } = require('./fixtures/refill-story.cjs')
const load = require('./load-ts.cjs')

async function main() {
  const book = await createRefillStory()
  let server
  let browser
  try {
    const [bundle, styles] = await Promise.all([
      bundleReader(), postcss([tailwind()]).process('@tailwind base; @tailwind components; @tailwind utilities;', { from: undefined }),
    ])
    const readerPage = load('src/app/[locale]/stories/[id]/page.tsx', {
      './ReaderClient': () => null, './actions': {}, '@/i18n/routing': { Link: 'a' },
      '@/utils/supabase/server': { createClient: async () => book.sandbox.client },
      'next-intl/server': { getTranslations: async () => key => key },
      'next/navigation': { notFound: () => { throw new Error('CHAPTER_PAGE_NOT_FOUND') } },
    }).default
    const routes = {
      generate: 'generate', evaluate: 'evaluate', refine: 'refine', memory: 'memoryStatus',
      chapters: 'chapters', 'generation-status': 'generationStatus', 'generation-events': 'generationEvent',
      'revision-impact': 'revisionImpact',
    }
    const actions = new Set(['getStoryShareStatus', 'getCloudDraft', 'deleteCloudDraft', 'getCommittedChapter',
      'trySaveSegment', 'resolveDraftConflict', 'listDraftConflicts', 'readDraftConflict', 'getChapterVersions'])
    const errors = []
    server = createServer(async (req, res) => {
      const url = new URL(req.url, 'http://localhost')
      const path = url.pathname
      const name = path.split('/').at(-1)
      const json = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
      try {
        if (path === '/bundle.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(bundle) }
        if (path === '/style.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(styles.css) }
        let raw = ''
        for await (const chunk of req) raw += chunk
        const input = raw ? JSON.parse(raw) : undefined
        if (path.startsWith('/writing-action/') && actions.has(name)) {
          // The browser fixture uses JSON in place of React Flight. Restore the
          // undefined optional arguments of this positional server action.
          const args = name === 'trySaveSegment' ? input.map(value => value === null ? undefined : value) : input
          return json(await book.action(name, ...args))
        }
        if (path.startsWith('/api/')) {
          const route = name === 'draft' && req.method === 'PUT' ? 'writeDraft'
            : name === 'chapter-withdrawals' ? req.method === 'POST' ? 'withdraw' : 'withdrawn'
            : name === 'chapter-plan' ? 'chapterPlan'
            : name === 'prompts' ? path.endsWith('/draft/prompts') ? 'draftPrompts' : 'chapterPrompts'
            : routes[name]
          if (!route) return json({}, 404)
          const segmentId = route === 'chapterPrompts' ? path.split('/').at(-2) : undefined
          const response = await book.call(route, input, { url: url.href, segmentId, headers: req.headers })
          res.writeHead(response.status, Object.fromEntries(response.headers))
          if (!response.body) return res.end()
          const body = Readable.fromWeb(response.body)
          res.on('close', () => body.destroy())
          body.on('error', () => res.destroy())
          return body.pipe(res)
        }
        if (path !== `/en/stories/${storyId}`) return json({}, 404)
        const page = await readerPage({
          params: Promise.resolve({ id: storyId, locale: 'en' }), searchParams: Promise.resolve(Object.fromEntries(url.searchParams)),
        })
        const props = page.props.children[1].props
        const state = JSON.stringify(props).replace(/</g, '\\u003c')
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script>window.__testLocale='en'</script><script id="reader-state" type="application/json">${state}</script><script src="/bundle.js"></script></html>`)
      } catch (error) {
        errors.push(String(error?.stack || error))
        json({ error: 'FIXTURE_ERROR' }, 500)
      }
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const endpoint = `http://127.0.0.1:${server.address().port}/en/stories/${storyId}`
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.on('pageerror', error => errors.push(error.message))
    const archive = async chapter => {
      await page.getByRole('button', { name: 'Withdrawn chapters', exact: true }).click()
      await page.getByRole('button', { name: `Refill Chapter ${chapter}`, exact: true }).click()
      await page.getByRole('heading', { name: `Refill Chapter ${chapter}`, exact: true }).waitFor()
    }
    const fillByHand = async text => {
      await page.getByRole('button', { name: 'Write by hand' }).click()
      await page.locator('#draft-editor').fill(text)
    }

    assert.equal((await book.withdraw(10)).status, 200)
    await page.goto(endpoint + '?chapter=6&view=chapter')
    await page.locator('article').getByText(contents[5]).waitFor()
    await page.getByRole('button', { name: 'Chapter menu' }).click()
    await page.getByRole('menuitem', { name: 'Withdraw this chapter' }).click()
    const confirmation = page.getByRole('alertdialog')
    await confirmation.getByRole('button', { name: 'Withdraw this chapter' }).click()
    await page.waitForURL(url => !url.search)
    await archive(6)
    const refillUrl = page.url()
    const fullDraft = draftOpening + '\n\n' + draftEnding
    await fillByHand(fullDraft)
    await page.getByRole('button', { name: 'Story menu' }).click()
    await page.getByRole('menuitem', { name: 'Professional Mode' }).click()
    assert.equal(await page.locator('#writing-actions button').isDisabled(), true)
    await page.reload()
    await page.locator('article').getByText(draftOpening).waitFor()
    await archive(10)
    const lastDraft = 'The watchman turned out the lights and shut the museum door for the evening.'
    await fillByHand(lastDraft)
    await page.getByRole('button', { name: 'Continue at book end' }).click()
    await page.locator('article').getByText(book.tailText).waitFor()
    await archive(10)
    await page.locator('article').getByText(lastDraft).waitFor()
    await archive(6)
    assert.equal(page.url(), refillUrl)
    await page.locator('article').getByText(draftOpening).waitFor()
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await fs.mkdir('.test-artifacts/refill', { recursive: true })
    await page.screenshot({ path: '.test-artifacts/refill/mobile-draft.png', fullPage: true })

    await book.memory()
    await page.reload()
    book.conflict(true)
    await page.getByRole('button', { name: 'Review Chapter 6', exact: true }).click()
    const link = page.getByRole('link', { name: 'Retained Chapter 7' })
    await link.waitFor()
    assert.match(await link.getAttribute('href'), /chapter=7/)
    assert.equal((await book.action('getCloudDraft', storyId, book.target(6))).content, fullDraft)
    book.conflict(false)
    await page.locator('#critic-panel').getByRole('button', { name: 'Review again' }).click()
    await page.getByRole('button', { name: 'Save to Chapter 6', exact: true }).first().waitFor()
    assert.equal((await book.action('getCloudDraft', storyId, book.target(6))).content, fullDraft)
    await page.getByRole('button', { name: 'Save to Chapter 6', exact: true }).first().click()
    await page.waitForURL(url => url.searchParams.get('chapter') === '6' && !url.searchParams.has('refill'))
    await page.locator('article').getByText(draftOpening).waitFor()
    assert.equal(await book.action('getCloudDraft', storyId, book.target(6)), null)
    assert.equal((await book.action('getCloudDraft', storyId)).content, book.tailText)
    assert.equal((await book.withdraw(1)).status, 200)
    await page.goto(endpoint + '?view=start')
    await page.locator('article').getByText(contents[1]).waitFor()
    await page.goto(endpoint)
    await page.locator('article').getByText(book.tailText).waitFor()
    assert.deepEqual(errors, [])
    console.log('PASS: 390px withdrawal, editing during rebuild, reload, switching between two gaps and book-end, downstream review, explicit refill save')
  } finally {
    if (browser) await browser.close()
    if (server) { server.closeAllConnections(); server.close() }
    await book.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
