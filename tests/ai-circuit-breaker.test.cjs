const { test, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const loadTS = require('./load-ts.cjs')

function loadBreaker(env = {}) {
  const prev = {}
  for (const [k, v] of Object.entries(env)) {
    prev[k] = process.env[k]
    process.env[k] = String(v)
  }
  const mod = loadTS('src/lib/ai-circuit-breaker.ts', {}, new Map())
  for (const [k, v] of Object.entries(prev)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  return mod
}

test('initial state is closed with zero failures', () => {
  const cb = loadBreaker()
  const m = cb.circuitBreakerMetrics()
  assert.equal(m.state, 'closed')
  assert.equal(m.consecutiveFailures, 0)
  assert.equal(m.totalTrips, 0)
})

test('checkCircuitBreaker passes in closed state', () => {
  const cb = loadBreaker()
  assert.doesNotThrow(() => cb.checkCircuitBreaker())
})

test('consecutive failures below threshold keep circuit closed', () => {
  const cb = loadBreaker({ CB_FAILURE_THRESHOLD: 3 })
  cb.recordCircuitFailure()
  cb.recordCircuitFailure()
  assert.equal(cb.circuitBreakerMetrics().state, 'closed')
  assert.equal(cb.circuitBreakerMetrics().consecutiveFailures, 2)
  assert.doesNotThrow(() => cb.checkCircuitBreaker())
})

test('reaching failure threshold opens the circuit', () => {
  const cb = loadBreaker({ CB_FAILURE_THRESHOLD: 3 })
  cb.recordCircuitFailure()
  cb.recordCircuitFailure()
  cb.recordCircuitFailure()
  assert.equal(cb.circuitBreakerMetrics().state, 'open')
  assert.equal(cb.circuitBreakerMetrics().totalTrips, 1)
  assert.throws(() => cb.checkCircuitBreaker(), { name: 'CircuitBreakerOpenError' })
})

test('success resets consecutive failure counter in closed state', () => {
  const cb = loadBreaker({ CB_FAILURE_THRESHOLD: 3 })
  cb.recordCircuitFailure()
  cb.recordCircuitFailure()
  cb.recordCircuitSuccess()
  assert.equal(cb.circuitBreakerMetrics().consecutiveFailures, 0)
  assert.equal(cb.circuitBreakerMetrics().state, 'closed')
})

test('open circuit transitions to half_open after cooldown', () => {
  const cb = loadBreaker({ CB_FAILURE_THRESHOLD: 1, CB_COOLDOWN_MS: 1 })
  cb.recordCircuitFailure()
  assert.equal(cb.circuitBreakerMetrics().state, 'open')

  // Wait for cooldown (1ms)
  const start = Date.now()
  while (Date.now() - start < 5) { /* spin */ }

  // checkCircuitBreaker should transition to half_open and allow one probe
  assert.doesNotThrow(() => cb.checkCircuitBreaker())
  assert.equal(cb.circuitBreakerMetrics().state, 'half_open')
})

test('half_open allows only HALF_OPEN_MAX concurrent probes', () => {
  const cb = loadBreaker({ CB_FAILURE_THRESHOLD: 1, CB_COOLDOWN_MS: 1 })
  cb.recordCircuitFailure()
  assert.equal(cb.circuitBreakerMetrics().state, 'open')

  const start = Date.now()
  while (Date.now() - start < 5) { /* spin */ }

  // First probe allowed
  assert.doesNotThrow(() => cb.checkCircuitBreaker())
  // Second probe rejected (HALF_OPEN_MAX = 1)
  assert.throws(() => cb.checkCircuitBreaker(), { name: 'CircuitBreakerOpenError' })
})

test('half_open success transitions to closed', () => {
  const cb = loadBreaker({ CB_FAILURE_THRESHOLD: 1, CB_COOLDOWN_MS: 1 })
  cb.recordCircuitFailure()

  const start = Date.now()
  while (Date.now() - start < 5) { /* spin */ }

  cb.checkCircuitBreaker() // half_open probe
  cb.recordCircuitSuccess()
  assert.equal(cb.circuitBreakerMetrics().state, 'closed')
  assert.equal(cb.circuitBreakerMetrics().consecutiveFailures, 0)
})

test('half_open failure re-opens the circuit', () => {
  const cb = loadBreaker({ CB_FAILURE_THRESHOLD: 1, CB_COOLDOWN_MS: 1 })
  cb.recordCircuitFailure()

  const start = Date.now()
  while (Date.now() - start < 5) { /* spin */ }

  cb.checkCircuitBreaker() // half_open probe
  cb.recordCircuitFailure() // probe failed
  assert.equal(cb.circuitBreakerMetrics().state, 'open')
  assert.equal(cb.circuitBreakerMetrics().totalTrips, 2)
})

test('totalTrips increments on each open transition', () => {
  const cb = loadBreaker({ CB_FAILURE_THRESHOLD: 1, CB_COOLDOWN_MS: 1 })

  // First trip
  cb.recordCircuitFailure()
  assert.equal(cb.circuitBreakerMetrics().totalTrips, 1)

  const start1 = Date.now()
  while (Date.now() - start1 < 5) { /* spin */ }

  // Recover
  cb.checkCircuitBreaker()
  cb.recordCircuitSuccess()
  assert.equal(cb.circuitBreakerMetrics().totalTrips, 1)

  // Second trip
  cb.recordCircuitFailure()
  assert.equal(cb.circuitBreakerMetrics().totalTrips, 2)
})

test('CircuitBreakerOpenError has correct name and message', () => {
  const cb = loadBreaker({ CB_FAILURE_THRESHOLD: 1 })
  cb.recordCircuitFailure()
  try {
    cb.checkCircuitBreaker()
    assert.fail('expected CircuitBreakerOpenError')
  } catch (err) {
    assert.equal(err.name, 'CircuitBreakerOpenError')
    assert.match(err.message, /circuit breaker is open/)
    assert.match(err.message, /1 consecutive failures/)
  }
})

test('metrics snapshot reflects current state', () => {
  const cb = loadBreaker({ CB_FAILURE_THRESHOLD: 5, CB_COOLDOWN_MS: 30000 })
  cb.recordCircuitFailure()
  cb.recordCircuitFailure()
  const m = cb.circuitBreakerMetrics()
  assert.equal(m.state, 'closed')
  assert.equal(m.consecutiveFailures, 2)
  assert.equal(m.failureThreshold, 5)
  assert.equal(m.cooldownMs, 30000)
  assert.notEqual(m.lastFailureAt, 0)
})
