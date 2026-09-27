const { test } = require('node:test')
const assert = require('node:assert/strict')
const { paragraphHashes } = require('./load-ts.cjs')('src/lib/paragraph-summary.ts')

test('paragraph fingerprints ignore line ending and indentation differences', () => {
  const paragraph = '这段文字用来验证跨设备编辑后的段落摘要保持一致。'.repeat(4)
  assert.deepEqual(paragraphHashes(`\r\n\t${paragraph}\t\r\n\t\r\n第二段很短`), paragraphHashes(`\n${paragraph}\n\n第二段很短`))
  assert.equal(paragraphHashes(paragraph).length, 1)
})
