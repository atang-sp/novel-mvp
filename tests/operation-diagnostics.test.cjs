const { test } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

const scope = {
  requestId: '00000000-0000-4000-8000-000000000001',
  storyId: '00000000-0000-4000-8000-000000000002',
  userId: '00000000-0000-4000-8000-000000000003',
}

function loadDiagnostics(recorded = []) {
  return loadTS('src/lib/operation-diagnostics.ts', {
    '@/lib/generation-diagnostics': {
      recordGenerationDiagnostic(_scope, event, _observedAt, _meta) {
        recorded.push({ scope: _scope, event, meta: _meta })
        return Promise.resolve('recorded')
      },
    },
  })
}

test('eval diagnostics uses eval_ prefix for all events', async () => {
  const recorded = []
  const { operationDiagnostics } = loadDiagnostics(recorded)
  const diag = operationDiagnostics(scope, 'eval', Date.now())

  diag.contextLoaded()
  diag.requirementsExtracted()
  diag.modelStarted()
  diag.modelCompleted('ok')
  diag.validated('pass')
  diag.completed('OK', 200)
  await diag.flush()

  const events = recorded.map(r => r.event)
  assert.deepEqual(events, [
    'eval_started',
    'eval_context_loaded',
    'eval_requirements_extracted',
    'eval_model_started',
    'eval_model_completed',
    'eval_validated',
    'eval_completed',
  ])
})

test('refine diagnostics uses refine_ prefix for all events', async () => {
  const recorded = []
  const { operationDiagnostics } = loadDiagnostics(recorded)
  const diag = operationDiagnostics(scope, 'refine', Date.now())

  diag.contextLoaded()
  diag.requirementsExtracted()
  diag.modelStarted()
  diag.modelCompleted('ok')
  diag.validated('pass')
  diag.completed('OK', 200)
  await diag.flush()

  const events = recorded.map(r => r.event)
  assert.deepEqual(events, [
    'refine_started',
    'refine_context_loaded',
    'refine_requirements_extracted',
    'refine_model_started',
    'refine_model_completed',
    'refine_validated',
    'refine_completed',
  ])
})

test('started event records correct operation and startedAt', async () => {
  const recorded = []
  const { operationDiagnostics } = loadDiagnostics(recorded)
  const startedAt = Date.now() - 100
  operationDiagnostics(scope, 'eval', startedAt)
  await new Promise(r => setTimeout(r, 10))

  assert.equal(recorded[0].event, 'eval_started')
  assert.equal(recorded[0].meta.outcome, 'eval')
})

test('completed event includes code and httpStatus', async () => {
  const recorded = []
  const { operationDiagnostics } = loadDiagnostics(recorded)
  const diag = operationDiagnostics(scope, 'refine', Date.now())
  diag.completed('REFINE_TIMEOUT', 504)
  await diag.flush()

  const completed = recorded.find(r => r.event === 'refine_completed')
  assert.ok(completed)
  assert.equal(completed.meta.code, 'REFINE_TIMEOUT')
  assert.equal(completed.meta.httpStatus, 504)
})

test('flush awaits all pending promises', async () => {
  const recorded = []
  const { operationDiagnostics } = loadDiagnostics(recorded)
  const diag = operationDiagnostics(scope, 'eval', Date.now())
  diag.contextLoaded()
  diag.modelStarted()
  await diag.flush()
  assert.equal(recorded.length, 3) // started + contextLoaded + modelStarted
})

test('scope is passed through to recordGenerationDiagnostic', async () => {
  const recorded = []
  const { operationDiagnostics } = loadDiagnostics(recorded)
  operationDiagnostics(scope, 'eval', Date.now())
  await new Promise(r => setTimeout(r, 10))

  assert.deepEqual(recorded[0].scope, scope)
})

test('quality metrics fit the private RPC alphabet and width', async () => {
  const events = []
  const diag = loadDiagnostics(events).operationDiagnostics(scope, 'eval', Date.now())
  diag.reviewQuality({jsonValid:true,evidenceValid:true,rubricIncomplete:false,scorePending:true,
    paragraphCommentsTotal:12,paragraphCommentsKept:9,paragraphCommentsDropped:3,highScoreUnverified:1})
  await diag.flush()
  const row = events.find(r=>r.event==='eval_review_quality')
  assert.match(row.meta.outcome,/^[A-Za-z0-9_:-]{1,64}$/)
  assert.equal(row.meta.outcome,'j1:e1:r0:s1:k9:t12:d3:h1')
})
