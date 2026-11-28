// Run the same frozen samples against two evaluate routes, using the real provider
// and a local story context so the experiment creates no production records.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { requirementCache } = require('../tests/requirement-fixture.cjs')
const samples = require('../tests/review-calibration-cases.json')

const root = path.resolve(__dirname, '..')
const baseline = process.argv[2] || '381c331'
const storyId = '11111111-1111-4111-8111-111111111111'
const draftId = '22222222-2222-4222-8222-222222222222'

async function credentialStatus() {
  if (!process.env.OPENCODE_GO_API_KEY?.trim()) return 'missing OpenCode key'
  const response = await fetch('https://opencode.ai/zen/go/v1/models', {
    headers: { Authorization: `Bearer ${process.env.OPENCODE_GO_API_KEY.trim()}` },
    signal: AbortSignal.timeout(12000),
  })
  return response.ok ? null : `OpenCode HTTP ${response.status}`
}

function createRoute(load) {
  const cache = requirementCache()
  const { defaultSerialState } = load('src/lib/serial-continuity.ts')
  const state = defaultSerialState('', '', true)
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: draftId } } }) },
    from(table) {
      if (table === 'author_requirement_extractions') return cache
      const data = table === 'stories' ? { premise: '', settings: { serialState: state, creationMode: 'advanced' },
        last_memory_sequence: 0, review_context_version: 0 } : []
      const result = { data, error: null }
      const query = { then: (resolve, reject) => Promise.resolve(result).then(resolve, reject) }
      for (const method of ['select', 'eq', 'limit', 'maybeSingle']) query[method] = () => query
      return query
    },
    rpc: async () => ({ data: true, error: null }),
  }
  return load('src/app/api/evaluate/route.ts', {
    'server-only': {},
    '@/lib/config-db': { getSystemConfig: async () => 'opencode' },
    '@/utils/supabase/server': { createClient: async () => client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => client },
    '@/lib/paragraph-summary': { hasEarlierParagraph: async () => false },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => {} }) },
  }).POST
}

async function run(label, evaluate) {
  const pairs = []
  const rows = []
  for (const sample of samples) {
    const results = {}
    for (const key of ['preferred', 'other']) {
      const { text, hardMiss } = sample[key]
      const submit = requirementConfirmation => evaluate(new Request('http://localhost/api/evaluate', {
        method: 'POST', body: JSON.stringify({ storyId, draftId, sequence: 1, purpose: 'save', instruction: sample.direction,
          text, requirementConfirmation }),
      }))
      let response = await submit()
      let result = await response.json().catch(() => ({}))
      if (result.requirementChecklist) {
        const { version, sources } = result.requirementChecklist
        const items = sources.flatMap(source => {
          const locked = source.suggestions.filter(item => item.required)
          const selected = source.key === 'chapter' && !locked.length ? [{ quote: sample.direction }] : locked
          return selected.map(({ quote }) => ({ sourceKey: source.key, quote }))
        })
        response = await submit({ version, items })
        result = await response.json().catch(() => ({}))
      }
      const available = response.ok && (result.reviewStatus === 'complete' || !!result.requirementFindings?.length)
      const row = { sample: sample.id, version: key, hardMiss, available,
        preventedSave: available ? result.saveReviewReady !== true : null,
        score: available && !result.scorePending && !result.rubricIncomplete ? result.final_score ?? null : null,
        error: result.errorCode || (!response.ok ? response.status : undefined) }
      results[key] = row
      rows.push(row)
    }
    const { preferred, other } = results
    const literaryOrder = preferred.score === null || other.score === null ? null : preferred.score > other.score
    const correctlyRanked = !preferred.available || !other.available ? null
      : preferred.preventedSave !== other.preventedSave ? !preferred.preventedSave : literaryOrder
    pairs.push({ sample: sample.id, correctlyRanked, literaryOrder })
  }
  const violations = rows.filter(row => row.hardMiss && row.available)
  const good = rows.filter(row => !row.hardMiss && row.available)
  const comparable = pairs.filter(pair => pair.correctlyRanked !== null)
  return { label, rows, pairs,
    missedRequirements: [violations.filter(row => !row.preventedSave).length, violations.length],
    falseBlocks: [good.filter(row => row.preventedSave).length, good.length],
    correctRankings: [comparable.filter(pair => pair.correctlyRanked).length, comparable.length] }
}

;(async () => {
  const fixtureHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'tests/review-calibration-cases.json'))).digest('hex')
  const error = await credentialStatus().catch(cause => cause.name)
  if (error) {
    console.log(JSON.stringify({ status: 'pending', reason: error, baseline, fixtureHash, pairs: samples.length }, null, 2))
    return
  }
  const checkout = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-review-baseline-'))
  try {
    const archive = execFileSync('git', ['archive', baseline], { cwd: root, maxBuffer: 64 * 1024 * 1024 })
    execFileSync('tar', ['-x', '-C', checkout], { input: archive })
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(checkout, 'node_modules'), 'dir')
    const before = await run(baseline, createRoute(require(path.join(checkout, 'tests/load-ts.cjs'))))
    const after = await run('working tree', createRoute(require('../tests/load-ts.cjs')))
    console.log(JSON.stringify({ fixtureHash, before, after }, null, 2))
  } finally {
    fs.rmSync(checkout, { recursive: true })
  }
})().catch(error => { console.error(error.name, error.message); process.exitCode = 1 })
