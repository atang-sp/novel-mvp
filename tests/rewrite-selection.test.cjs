const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const storyId = '00000000-0000-4000-8000-000000000001'

function setup(authenticated = true, ownsStory = true, story = {}, finishReason = 'stop') {
  const calls = []
  const supabase = {
    auth: { getUser: async () => ({ data: { user: authenticated ? { id: 'owner' } : null }, error: null }) },
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ single: async () => ({ data: ownsStory ? { id: storyId, ...story } : null, error: null }) }) }) }) }),
  }
  const route = loadTS('src/app/api/rewrite-selection/route.ts', {
    '@/utils/supabase/server': { createClient: async () => supabase },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => ({ rpc: async () => ({ data: true, error: null }) }) },
    '@/lib/ai-provider': { getAiModel: async () => ({ model: {} }) },
    ai: { generateText: async input => { calls.push(input); return { text: '改写后的正文。', finishReason } } },
  })
  return { route, calls }
}

function request(mode, instruction) {
  return new Request('http://localhost/api/rewrite-selection', { method: 'POST',
    body: JSON.stringify({ storyId, selectedText: '他很害怕。', before: '门关上了。', after: '她看着他。', mode, instruction }),
  })
}

test('selection rewrite requires login and story ownership before model use', async () => {
  for (const [authenticated, ownsStory, status] of [[false, true, 401], [true, false, 404]]) {
    const { route, calls } = setup(authenticated, ownsStory)
    assert.equal((await route.POST(request('show'))).status, status)
    assert.equal(calls.length, 0)
  }
})

test('all three modes generate replacement text without modifying the chapter', async () => {
  const { route, calls } = setup()
  for (const mode of ['pressure', 'sensory', 'show']) {
    const response = await route.POST(request(mode))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { replacement: '改写后的正文。' })
  }
  assert.equal(calls.length, 3)
  assert.ok(calls.every(call => call.prompt.includes('他很害怕。') && call.prompt.includes('门关上了。')))
  assert.ok(calls[0].prompt.includes('加重心理压迫感'))
  assert.ok(calls[1].prompt.includes('补充感官'))
  assert.ok(calls[2].prompt.includes('Show Not Tell'))
})

test('a truncated selection rewrite reports the output limit without offering partial text', async () => {
  const { route } = setup(true, true, {}, 'length')
  const response = await route.POST(request('custom', '缩短这段'))
  assert.equal(response.status, 502)
  assert.deepEqual(await response.json(), { error: 'REFINE_TRUNCATED' })
})

test('custom revision forwards the requested change and preservation constraints; empty input is rejected', async () => {
  const { route, calls } = setup()
  const req = instruction => new Request('http://localhost/api/rewrite-selection', { method: 'POST', body: JSON.stringify({ storyId, selectedText: '他很害怕。', before: '', after: '', mode: 'custom', instruction }) })
  assert.equal((await route.POST(req('  '))).status, 400)
  assert.equal(calls.length, 0)
  assert.equal((await route.POST(req('调整动机，保留最后一句'))).status, 200)
  assert.match(calls[0].prompt, /调整动机，保留最后一句/)
})

test('advanced selection rewrite supports all modes, editorial vernacular baseline, and author brief', async () => {
  const { route, calls } = setup(true, true, {
    premise: '写一部关于灯塔修复的纯训诫成年小说。', settings: { creationMode: 'advanced' },
  })
  for (const mode of ['pressure', 'sensory', 'show']) {
    const res = await route.POST(request(mode))
    assert.equal(res.status, 200)
  }
  assert.equal((await route.POST(request('custom', '调整叙述节奏'))).status, 200)
  assert.equal(calls.length, 4)
  assert.match(calls[0].prompt, /写一部关于灯塔修复/)
  assert.match(calls[0].prompt, /加重心理压迫感/)
  assert.match(calls[1].prompt, /保持直白不改委婉/)
  assert.match(calls[3].prompt, /调整叙述节奏/)
  assert.match(calls[0].system, /成年人虚构.*严格尊重作者创作要求中的题材、文风与边界设定/)
  assert.match(calls[0].system, /绝不将已有直白描写篡改为/)
})
