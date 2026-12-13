const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

function withEnv(values, fn) {
  const previous = {}
  for (const key of Object.keys(values)) previous[key] = process.env[key]
  Object.assign(process.env, values)
  return Promise.resolve(fn()).finally(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
}

test('forum score reading and point deduction use the Discourse API', async () => {
  await withEnv({
    DISCOURSE_URL: 'https://forum.example',
    DISCOURSE_API_KEY: 'test-key',
    DISCOURSE_API_USERNAME: 'system',
    FORUM_POINTS_PER_CREDIT: '10',
    FORUM_CONVERT_MAX_POINTS: '1000',
  }, async () => {
    const calls = []
    const previousFetch = global.fetch
    global.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), init })
      if (String(url).endsWith('/u/atang-sp/card.json')) {
        return new Response(JSON.stringify({ user: { gamification_score: 125 } }), { status: 200 })
      }
      if (String(url).endsWith('/admin/plugins/gamification/score_events.json')) {
        return new Response(JSON.stringify({ id: 77, user_id: 1, points: -120 }), { status: 200 })
      }
      return new Response('', { status: 404 })
    }
    try {
      const module = loadTS('src/lib/forum-credits.ts')
      assert.equal(await module.fetchForumScore('atang-sp'), 125)
      assert.deepEqual(module.forumConversionQuote(125), { score: 125, rate: 10, credits: 12, points: 120 })
      assert.equal(await module.deductForumPoints('1', 120), 77)
      const post = calls.find(call => call.url.endsWith('/score_events.json'))
      assert.equal(post.init.method, 'POST')
      assert.equal(post.init.headers['Api-Key'], 'test-key')
      assert.equal(post.init.headers['Api-Username'], 'system')
      const body = JSON.parse(post.init.body)
      assert.deepEqual({ user_id: body.user_id, points: body.points }, { user_id: 1, points: -120 })
    } finally {
      global.fetch = previousFetch
    }
  })
})

test('a forum domain redirect keeps the POST body and method', async () => {
  await withEnv({
    DISCOURSE_URL: 'https://old.example',
    DISCOURSE_API_KEY: 'test-key',
    DISCOURSE_API_USERNAME: 'system',
  }, async () => {
    const calls = []
    const previousFetch = global.fetch
    global.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), init })
      if (String(url).startsWith('https://old.example')) {
        return new Response('', { status: 301, headers: { location: 'https://new.example/admin/plugins/gamification/score_events.json' } })
      }
      return new Response(JSON.stringify({ id: 91 }), { status: 200 })
    }
    try {
      const module = loadTS('src/lib/forum-credits.ts')
      assert.equal(await module.deductForumPoints('1', 10), 91)
      assert.equal(calls.length, 2)
      assert.equal(calls[1].url, 'https://new.example/admin/plugins/gamification/score_events.json')
      assert.equal(calls[1].init.method, 'POST')
      assert.match(calls[1].init.body, /"points":-10/)
    } finally {
      global.fetch = previousFetch
    }
  })
})

test('forum conversion is unavailable without an API key', async () => {
  await withEnv({ DISCOURSE_URL: 'https://forum.example', DISCOURSE_API_KEY: '' }, async () => {
    const module = loadTS('src/lib/forum-credits.ts')
    assert.equal(module.forumApiConfig(), null)
    await assert.rejects(() => module.fetchForumScore('atang-sp'), /FORUM_API_NOT_CONFIGURED/)
  })
})
