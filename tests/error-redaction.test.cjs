const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')
const { redactLogDetails, redactLogText } = loadTS('src/lib/error-classify.ts')

test('long prose in error messages is truncated with an explicit marker', () => {
  const prose = '她推开门，'.repeat(80)
  const message = redactLogText(prose)
  assert.ok(message.length < 300)
  assert.match(message, /REDACTED \d+ chars/)
  assert.ok(!message.includes(prose.slice(0, 200)))
})

test('prose-like detail fields are removed recursively', () => {
  const redacted = redactLogDetails({
    prompt: '私有提示词',
    nested: { content: '正文', safe: 'mode' },
    list: [{ draftContent: '草稿' }],
    stack: 'Error: boom',
  })
  assert.deepEqual(redacted, {
    prompt: '[REDACTED]',
    nested: { content: '[REDACTED]', safe: 'mode' },
    list: [{ draftContent: '[REDACTED]' }],
    stack: 'Error: boom',
  })
})
