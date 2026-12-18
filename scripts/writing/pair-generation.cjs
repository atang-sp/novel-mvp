// node scripts/writing/pair-generation.cjs /path/to/exported/baseline [--probe]
const { fork } = require('node:child_process')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const path = require('node:path')
const probe = process.argv.includes('--probe')
const stages = [
  'control',
  'auth',
  'ai_account_activated',
  'stories',
  'story_segments',
  'lore_cards',
  'reserve_cancellable_generation',
  'plan',
  'record_generation_prompt_snapshot',
  'read_generation_cancellation',
  'write',
  'confirm_generation_prose',
  'settle_cancellable_generation',
]
const repeats = probe ? stages.length : 10
const children = []
function worker(root) {
  const child = fork(require.resolve('./generation-replay.cjs'), [], {
    env: {
      ...process.env,
      WRITING_APPLICATION_DIR: root,
      REPEATS: String(repeats),
      MODE: probe ? 'chapter' : '',
      OPENCODE_GO_API_KEY: 'fixture',
    },
  })
  children.push(child)
  let ready = once(child, 'message')
  return async (only) => {
    assert.ok((await ready)[0].ready)
    const result = once(child, 'message')
    child.send({ only })
    const [row] = await result
    ready = once(child, 'message')
    return row
  }
}
async function main() {
  assert.ok(process.argv[2])
  const base = worker(path.resolve(process.argv[2]))
  const current = worker(path.resolve(__dirname, '../..'))
  for (let i = 0; i < repeats; i++)
    for (let j = 0; j < (probe ? 1 : 4); j++) {
      const only = probe ? stages[i] : undefined
      const [a, b] = i % 2 ? [await current(only), await base(only)] : [await base(only), await current(only)]
      const signature = (row) => [
        row.mode,
        row.input,
        row.calls.map((c) => c.slice(0, 5)),
        row.output,
        row.chars,
        row.han,
        row.net,
        row.complete,
        row.status,
      ]
      assert.deepEqual(signature(a), signature(b))
      console.log(JSON.stringify(i % 2 ? [b, a] : [a, b]))
    }
}
main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => children.forEach((child) => child.kill()))
