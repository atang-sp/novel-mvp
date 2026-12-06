/**
 * In-memory circuit breaker for AI provider calls.
 *
 * States:
 *   CLOSED  — normal, requests pass through
 *   OPEN    — fast-fail, all requests rejected immediately
 *   HALF_OPEN — one probe request allowed; success → CLOSED, failure → OPEN
 *
 * Tracks consecutive failures. When the threshold is reached the circuit opens
 * for a cooldown period, then transitions to half-open to probe recovery.
 */

const FAILURE_THRESHOLD = Number(process.env.CB_FAILURE_THRESHOLD) || 5
const COOLDOWN_MS = Number(process.env.CB_COOLDOWN_MS) || 30_000
const HALF_OPEN_MAX = 1

type State = 'closed' | 'open' | 'half_open'

interface CircuitState {
  state: State
  consecutiveFailures: number
  lastFailureAt: number
  openedAt: number
  halfOpenInFlight: number
  totalTrips: number
}

const _state: CircuitState = {
  state: 'closed',
  consecutiveFailures: 0,
  lastFailureAt: 0,
  openedAt: 0,
  halfOpenInFlight: 0,
  totalTrips: 0,
}

function transitionToOpen() {
  if (_state.state === 'open') return
  _state.state = 'open'
  _state.openedAt = Date.now()
  _state.totalTrips++
  console.error('[ai.circuit-breaker.open]', {
    consecutiveFailures: _state.consecutiveFailures,
    totalTrips: _state.totalTrips,
  })
}

function transitionToClosed() {
  _state.state = 'closed'
  _state.consecutiveFailures = 0
  _state.halfOpenInFlight = 0
  console.info('[ai.circuit-breaker.closed]', { totalTrips: _state.totalTrips })
}

function transitionToHalfOpen() {
  _state.state = 'half_open'
  _state.halfOpenInFlight = 0
  console.info('[ai.circuit-breaker.half_open]', { totalTrips: _state.totalTrips })
}

export class CircuitBreakerOpenError extends Error {
  constructor() {
    super(`AI circuit breaker is open (${_state.consecutiveFailures} consecutive failures, cooldown ${COOLDOWN_MS}ms)`)
    this.name = 'CircuitBreakerOpenError'
  }
}

/** Returns true if the request should proceed. Throws CircuitBreakerOpenError if the circuit is open. */
export function checkCircuitBreaker(): void {
  switch (_state.state) {
    case 'closed':
      return
    case 'open': {
      const elapsed = Date.now() - _state.openedAt
      if (elapsed >= COOLDOWN_MS) {
        transitionToHalfOpen()
        // Fall through to half_open check
      } else {
        throw new CircuitBreakerOpenError()
      }
    }
    // falls through
    case 'half_open':
      if (_state.halfOpenInFlight >= HALF_OPEN_MAX) {
        throw new CircuitBreakerOpenError()
      }
      _state.halfOpenInFlight++
      return
  }
}

/** Record a successful AI call. Resets the failure counter and closes the circuit. */
export function recordCircuitSuccess(): void {
  if (_state.state === 'half_open') {
    transitionToClosed()
  } else {
    _state.consecutiveFailures = 0
  }
}

/** Record a failed AI call. Increments the failure counter and may open the circuit. */
export function recordCircuitFailure(): void {
  _state.consecutiveFailures++
  _state.lastFailureAt = Date.now()

  if (_state.state === 'half_open') {
    transitionToOpen()
  } else if (_state.consecutiveFailures >= FAILURE_THRESHOLD) {
    transitionToOpen()
  }
}

/** Observable snapshot for metrics endpoints. */
export function circuitBreakerMetrics() {
  return {
    state: _state.state,
    consecutiveFailures: _state.consecutiveFailures,
    lastFailureAt: _state.lastFailureAt || null,
    totalTrips: _state.totalTrips,
    cooldownMs: COOLDOWN_MS,
    failureThreshold: FAILURE_THRESHOLD,
  }
}
