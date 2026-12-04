const { test } = require('node:test')
const assert = require('node:assert/strict')
const load = require('./load-ts.cjs')
const { chapterRevisionChanges, revisionEvidenceParagraph } = load('src/lib/chapter-revision-diff.ts')

test('adjacent additions, removals, and split paragraphs stay with their own change', () => {
  const before = ['序幕', '第一段', '不变的中间段', '删除段', '尾声'].join('\r\n\r\n')
  const after = ['序幕', '第一段上半', '第一段下半', '不变的中间段', '尾声'].join('\n\n')
  const changes = chapterRevisionChanges(before, after)
  assert.equal(changes.length, 2)
  assert.deepEqual(changes[0], {
    before: ['第一段'], after: ['第一段上半', '第一段下半'],
    beforeStart: 2, afterStart: 2, previous: '序幕', next: '不变的中间段',
  })
  assert.deepEqual(changes[1], {
    before: ['删除段'], after: [], beforeStart: 4, afterStart: 5, previous: '不变的中间段', next: '尾声',
  })
})

test('a repair quote must identify a unique paragraph or match a verified paragraph number', () => {
  const content = '黑色的雨伞。\r\n\r\n红色的布包。\r\n\r\n黑色的雨伞。'
  assert.equal(revisionEvidenceParagraph(content, '黑色的雨伞'), undefined)
  assert.equal(revisionEvidenceParagraph(content, '黑色的雨伞', 3), 3)
  assert.equal(revisionEvidenceParagraph(content, '黑色的雨伞', 2), undefined)
  assert.equal(revisionEvidenceParagraph(content, '红色的布包'), 2)
  assert.equal(revisionEvidenceParagraph('红色的布包。红色的布包。\n\n另一段。', '红色的布包', 1), 1)
})

test('an extensive rewrite still folds unchanged paragraphs when the exact diff exceeds its budget', () => {
  const unchanged = Array.from({ length: 600 }, (_, index) => `共同段落 ${index}`)
  const before = unchanged.flatMap((anchor, index) => [`原稿段落 ${index}`, anchor]).join('\n\n')
  const after = unchanged.flatMap((anchor, index) => [`改稿段落 ${index}`, anchor]).join('\n\n')
  const changes = chapterRevisionChanges(before, after)
  assert.equal(changes.length, 600)
  assert.ok(changes.every(block => block.before.length === 1 && block.after.length === 1))
  assert.equal(changes[599].next, unchanged[599])
})
