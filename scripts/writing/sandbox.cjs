const { AsyncLocalStorage } = require('node:async_hooks')
const { randomUUID } = require('node:crypto')
const path = require('node:path')
const { applicationRoot } = require('./artifacts.cjs')
const load = require(path.join(applicationRoot, 'tests/load-ts.cjs'))
const { requirementCache } = require('../../tests/requirement-fixture.cjs')
const { providerClient } = require('./provider.cjs')
const { defaultSerialState } = load('src/lib/serial-continuity.ts')
const { hash } = require('./calibration.cjs')

const storyId = '00000000-0000-4000-8000-000000000001'
const draftId = '00000000-0000-4000-8000-000000000002'
const owner = '00000000-0000-4000-8000-000000000003'

function createSandbox({ premise, previous, facts = [], promises = [], settings = {}, plan, snapshots = [], loreCards = [] }) {
  const state = defaultSerialState('', premise, settings.creationMode === 'advanced')
  state.lastReviewedChapter = previous ? 1 : 0
  state.facts = facts
  state.promises = promises
  if (plan) state.chapterPlans = [plan]
  const story = { id: storyId, user_id: owner, premise, settings: { language: 'zh', serialState: state, ...settings },
    last_memory_sequence: previous ? 1 : 0, review_context_version: 0, review_preferences_version: 0 }
  const segments = previous ? [{ id: randomUUID(), sequence: 1, story_id: storyId, content: previous }] : []
  const receipts = []
  const cache = requirementCache()
  const ok = data => ({ data, error: null })
  const client = {
    auth: { getUser: async () => ok({ user: { id: owner } }) },
    from(table) {
      if (table === 'author_requirement_extractions') return cache
      const data = { stories: [story], serial_state_snapshots: [{ story_id: storyId, chapter: 0, state: story.settings.serialState }], story_segments: segments, lore_cards: loreCards, generation_prompt_snapshots: snapshots }[table]
      if (!data) throw new Error(`Unmapped fixture table: ${table}`)
      let rows = [...data]
      const query = {
        select() { return this },
        eq(key, value) { rows = rows.filter(row => row[key] === value); return this },
        lt(key, value) { rows = rows.filter(row => row[key] < value); return this },
        in(key, values) { rows = rows.filter(row => values.includes(row[key])); return this },
        limit(count) { rows = rows.slice(0, count); return this },
        order(key, { ascending = true } = {}) { rows.sort((a, b) => (a[key] - b[key]) * (ascending ? 1 : -1)); return this },
        single: async () => ok(rows[0] ?? null),
        maybeSingle: async () => ok(rows[0] ?? null),
        then: (resolve, reject) => Promise.resolve(ok(rows)).then(resolve, reject),
      }
      return query
    },
    rpc(name, args) {
      const result = runRpc(name, args)
      return Object.assign(result, { abortSignal: () => result })
    },
  }
  const cancellations = new Map()
  const confirmedProse = new Set()
  const cancelledSettlements = new Set()
  async function runRpc(name, args) {
    switch (name) {
      case 'ai_account_activated':
      case 'ai_terms_accepted': return ok(true)
      case 'reserve_cancellable_generation': return ok('claimed')
      case 'request_generation_cancellation':
        if (!cancellations.has(args.p_request_id)) cancellations.set(args.p_request_id, new Date().toISOString())
        return ok({ result: 'requested', ledgerStatus: 'running' })
      case 'read_generation_cancellation': return ok(cancellations.get(args.p_request_id) ?? null)
      case 'confirm_generation_prose': {
        const cancelRequestedAt = cancellations.get(args.p_request_id)
        if (cancelRequestedAt) return ok({ confirmed: false, cancelRequestedAt })
        confirmedProse.add(args.p_request_id)
        return ok({ confirmed: true })
      }
      case 'settle_cancellable_generation': {
        const cancelRequestedAt = cancellations.get(args.p_request_id) ?? null
        if (cancelRequestedAt) cancelledSettlements.add(args.p_request_id)
        return ok({ ledgerStatus: confirmedProse.has(args.p_request_id) ? 'succeeded' : 'refunded', cancelRequestedAt })
      }
      case 'reserve_generation': return ok([{ request_status: 'reserved' }])
      case 'mark_generation_running': return ok('claimed')
      case 'check_rate_limit': return ok(true)
      case 'mark_generation_output':
      case 'checkpoint_generation_output': return ok(true)
      case 'record_latency_metric': return ok(true)
      case 'record_generation_diagnostic': return ok(true)
      case 'settle_generation': return ok('settled')
      case 'record_generation_prompt_snapshot':
        snapshots.push({ ...args.p_snapshot, created_at: new Date().toISOString() })
        return ok(true)
      case 'finalize_generation_prompt_scope': {
        const snapshot = snapshots.find(item => item.request_id === args.p_request_id)
        if (snapshot) snapshot.scope_end = args.p_scope_end
        return ok(true)
      }
      case 'persist_story_chapter_plan':
      case 'replace_story_chapter_plan': {
        const state = story.settings.serialState
        state.chapterPlans = [...state.chapterPlans.filter(item => item.chapter !== args.p_chapter), args.p_plan]
        return ok({ status: 'stored', serial_state: state })
      }
      case 'issue_story_review_receipt':
        receipts.push(args)
        return ok(true)
      default: throw new Error(`Unmapped fixture RPC: ${name}`)
    }
  }
  return { client, story, segments, snapshots, receipts, cancellations, cancelledSettlements }
}

function createHarness(transport) {
  const scoped = new AsyncLocalStorage()
  const get = () => scoped.getStore()
  const mocks = {
    'next/cache': { revalidatePath() {} },
    'next/headers': { cookies: async () => ({ get: name => name === 'age_confirmed' ? { value: '1' } : undefined }) },
    'next-intl/server': { getTranslations: async () => key => key },
    'server-only': {},
    '@/lib/prompts': load('src/lib/prompts/index.ts'),
    '@ai-sdk/openai-compatible': { createOpenAICompatible: config => providerClient(config, get, transport) },
    '@/lib/config-db': { getSystemConfig: async () => 'opencode' },
    '@/utils/supabase/server': { createClient: async () => get().sandbox.client },
    '@/lib/supabase-admin': { getSupabaseAdmin: () => get().sandbox.admin ?? get().sandbox.client },
    '@/lib/ai-request-guard': { acquireAiRequestGuard: async () => ({ ok: true, release: async () => {} }) },
  }
  const noParagraphCheck = { hasEarlierParagraph: async (...args) => !get().sandbox.admin ? false :
    paragraphSummary.hasEarlierParagraph(...args) }
  const paragraphSummary = load('src/lib/paragraph-summary.ts')
  mocks['@/lib/paragraph-summary'] = noParagraphCheck
  const actions = load('src/app/[locale]/stories/[id]/actions.ts', mocks)
  mocks['@/app/[locale]/stories/[id]/actions'] = actions
  const routes = {
    commit: load('src/app/api/stories/[id]/commit/route.ts', mocks).POST,
    chapters: load('src/app/api/stories/[id]/chapters/route.ts', mocks).GET,

    memoryStatus: load('src/app/api/memory/route.ts', mocks).GET,
    revisionImpact: load('src/app/api/revision-impact/route.ts', mocks).POST,
    memory: load('src/app/api/internal/memory-jobs/route.ts', mocks).POST,
    generate: load('src/app/api/generate/route.ts', mocks).POST,
    stage: load('src/app/api/generate/stage/route.ts', mocks).POST,
    ...Object.fromEntries([
      ['history', 'generation-history', 'GET'],
      ['restore', 'generation-history', 'POST'],
      ['generationStatus', 'generation-status', 'GET'],
      ['generationEvent', 'generation-events', 'POST'],
    ].flatMap(([key, endpoint, method]) => {
      const file = `src/app/api/stories/[id]/${endpoint}/route.ts`
      return require('node:fs').existsSync(path.join(applicationRoot, file)) ? [[key, load(file, mocks)[method]]] : []
    })),
    ...Object.fromEntries([
      ['draft', 'stories/[id]/draft', 'GET'],
      ['writeDraft', 'stories/[id]/draft', 'PUT'],
      ['chapterPlan', 'stories/[id]/chapter-plan', 'GET'],
      ['clearChapterPlan', 'stories/[id]/chapter-plan', 'DELETE'],
      ['withdraw', 'stories/[id]/chapter-withdrawals', 'POST'],
      ['withdrawn', 'stories/[id]/chapter-withdrawals', 'GET'],
      ['sharedChapters', 'share/[id]/chapters', 'GET'],
    ].flatMap(([key, endpoint, method]) => {
      const file = `src/app/api/${endpoint}/route.ts`
      return require('node:fs').existsSync(path.join(applicationRoot, file)) ? [[key, load(file, mocks)[method]]] : []
    })),
    evaluate: load('src/app/api/evaluate/route.ts', mocks).POST,
    refine: load('src/app/api/refine/route.ts', mocks).POST,
    chapterPrompts: load('src/app/api/stories/[id]/chapters/[segmentId]/prompts/route.ts', mocks).GET,
    draftPrompts: load('src/app/api/stories/[id]/draft/prompts/route.ts', mocks).POST,
  }
  const run = async (route, sandbox, input, options = {}) => {
    const url = options.url ?? `http://localhost/api/${route}`
    const method = route === 'writeDraft' ? 'PUT' : route === 'clearChapterPlan' ? 'DELETE' :
      ['chapterPrompts', 'chapters', 'draft', 'chapterPlan', 'memoryStatus', 'history', 'generationStatus', 'withdrawn', 'sharedChapters'].includes(route) ? 'GET' : 'POST'
    return scoped.run({ ...options, route, sandbox, requestId: input?.requestId }, () => routes[route](new Request(url, {
      method, headers: options.headers ?? (route === 'restore' ? { 'Content-Type':'application/json' } : undefined), ...(input !== undefined && method !== 'GET' && { body: JSON.stringify(input) }), signal: options.signal,
    }), { params: Promise.resolve({ id: storyId, segmentId: options.segmentId ?? sandbox.segments?.at(-1)?.id }) }))
  }
  run.action = (name, sandbox, args, options = {}) => scoped.run({ ...options, sandbox }, () => actions[name](...args))
  return run
}

function asChapter(passedReceipt, candidate) {
  return passedReceipt?.p_content_hash === hash(candidate.content.trim()) &&
    passedReceipt.p_chapter_id === candidate.id && passedReceipt.p_sequence === candidate.sequence &&
    passedReceipt.p_decision === 'passed'
}
module.exports = { asChapter, createHarness, createSandbox, storyId, draftId, owner }
