const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const base = 'http://127.0.0.1:3317',
  id = '61213000-0000-4000-8000-000000000001'
const url = base + '/zh/read/' + id
const shot = (p, name) => p.screenshot({ path: '.test-artifacts/s2/' + name + '.png' })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function run(browser) {
  for (const n of [1, 2, 3, 4]) {
    const p = await browser.newPage({
      viewport: n === 3 ? { width: 1280, height: 900 } : { width: 390, height: 844 },
    })
    p.setDefaultTimeout(10000)
    p.on('pageerror', (e) => {
      throw e
    })
    p.on('response', (r) => {
      if (r.url().includes('/api/')) console.log(n, r.status(), r.url().split('/api/')[1])
    })
    const response = await p.goto(url)
    assert.equal(response.status(), 200)
    assert.ok(!(await response.text()).includes('蓝色的信'))
    await p.locator('.trial-reader form').waitFor()
    await wait(750)
    if (n === 1) {
      await shot(p, 'gate')
      assert.equal((await p.request.get(base + '/api/share/' + id + '/chapters')).status(), 403)
      await p.close()
      continue
    }
    await p.locator('.trial-reader form button').click()
    await p.locator('article').waitFor()
    assert.ok(!(await p.locator('header').isVisible()))
    await wait(500)
    if (n === 4) {
      await shot(p, 'mobile')
      await p.getByText('我也想写', { exact: true }).click()
      await p.locator('[name=email]').waitFor()
      await shot(p, 'signup')
    } else {
      if (n === 3) await shot(p, 'desktop')
      if (n === 2) {
        await p.reload()
        await p.locator('article').waitFor()
      }
      await p.locator('article div.h-px').scrollIntoViewIfNeeded()
      await wait(8500)
      if (n === 3) {
        await p.getByText('继续阅读', { exact: true }).click()
        await p
          .getByText(/绿油漆/)
          .first()
          .waitFor()
        await p.getByText('继续阅读', { exact: true }).click()
        await p.getByText('已读完当前内容').scrollIntoViewIfNeeded()
        assert.match(await p.locator('article').innerText(), /回信/)
        await shot(p, 'end')
      }
    }
    await wait(600)
    await p.close()
  }
}
chromium.launch().then(async (b) => {
  try {
    await run(b)
  } finally {
    await b.close()
  }
})
