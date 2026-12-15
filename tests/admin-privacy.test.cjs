const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

test('administrator pages never select private story prose or prompt snapshots', () => {
  const userDetail = read('src/app/[locale]/admin/users/[userId]/page.tsx')
  assert.doesNotMatch(userDetail, /select\([^)]*(premise|content|generation_prompt|system_prompt)/)
  const diagnostics = read('src/lib/read-generation-diagnostics.ts')
  assert.doesNotMatch(diagnostics, /generation_prompt|system_prompt|story_segments|story_drafts/)
  const dashboard = read('src/app/[locale]/admin/page.tsx')
  assert.doesNotMatch(dashboard, /story_segments|story_drafts|generation_prompt_snapshots/)
  for (const file of fs.readdirSync(path.join(root, 'src/app/[locale]/admin/analytics'))) {
    if (!file.endsWith('.ts') && !file.endsWith('.tsx')) continue
    const content = read(path.join('src/app/[locale]/admin/analytics', file))
    assert.doesNotMatch(content, /select\([^)]*(premise|content|generation_prompt|system_prompt)/)
  }
})

test('error logging routes messages and details through the redactor', () => {
  const log = read('src/lib/app-error-log.ts')
  assert.match(log, /redactLogText\(/)
  assert.match(log, /redactLogDetails\(/)
})
