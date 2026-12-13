const test = require('node:test')
const assert = require('node:assert/strict')
const { trialSegments } = require('./load-ts.cjs')('src/lib/trial-segments.ts')

test('trial pages preserve original paragraphs, then prefer sentences and Unicode fallback', () => {
  const a = '海'.repeat(410) + '\n\n'
  const b = '风'.repeat(480) + '。'
  const c = '🌊'.repeat(620)
  const pages = trialSegments(a + b + c)
  assert.equal(pages[0], a)
  assert.equal(pages[1], b)
  assert.equal(pages.join(''), a + b + c)
  assert.ok(pages.every(page => page.length <= 600 && page.isWellFormed()))
})

test('trial pages never bisect Markdown structures', () => {
  for (const block of ['**' + '字'.repeat(750) + '**', '\x60\x60\x60js\n' + 'code\n'.repeat(200) + '\x60\x60\x60', '> ' + '字'.repeat(750), '[链接](https://example.org/' + 'x'.repeat(700) + ')']) {
    const source = '起'.repeat(490) + '\n\n' + block + '\n\n' + '终'.repeat(500)
    const pages = trialSegments(source)
    assert.equal(pages.join(''), source)
    assert.ok(pages.some(page => page.includes(block)))
  }
})

test('the trial sample has distinct paragraphs and three readable pages across two visible chapters', () => {
  const fixture = require('node:fs').readFileSync('tests/trial-reader-fixture.sql', 'utf8')
  const [, first, , last] = fixture.split('$$')
  const paragraphs = [first, last].flatMap(text => text.split(/\n\n/))
  assert.equal(new Set(paragraphs).size, paragraphs.length)
  const pages = [...trialSegments(first), ...trialSegments(last)]
  assert.equal(pages.length, 3)
  assert.match(pages[1], /绿油漆/)
  assert.match(pages[2], /准你请客/)
})
