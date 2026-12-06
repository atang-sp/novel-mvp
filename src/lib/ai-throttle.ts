import { generateText, generateObject } from 'ai'
import { checkCircuitBreaker, recordCircuitSuccess, recordCircuitFailure, CircuitBreakerOpenError } from '@/lib/ai-circuit-breaker'

export { recordCircuitSuccess, recordCircuitFailure, CircuitBreakerOpenError }

/**
 * 全局 AI 请求并发限制器 + circuit breaker 集成。
 *
 * 为什么需要：
 * - 现有 rate limit 全部是 per-user 或 per-story 的
 * - 20 用户同时操作时，可能向 AI provider 发出 40+ 并发请求
 * - provider 可能返回 429，但代码设置 maxRetries:0 直接失败
 *
 * 设计：
 * - 使用信号量限制同时发出的 AI 请求数（默认 MAX_CONCURRENT = 15）
 * - 排队超时控制，避免请求无限等待（默认 QUEUE_TIMEOUT = 30s）
 * - acquireAiSlot 自动检查 circuit breaker 状态
 * - 暴露 metrics 用于可观测性
 *
 * 使用方式：
 * - 用 throttledGenerateText / throttledGenerateObject 替代直接调用 ai SDK
 * - 流式路径使用 acquireAiSlot() 获取槽位，用 isProviderFailure + recordCircuit* 记录结果
 */

const MAX_CONCURRENT = Number(process.env.AI_MAX_CONCURRENT) || 15
const QUEUE_TIMEOUT_MS = Number(process.env.AI_QUEUE_TIMEOUT_MS) || 30_000

interface QueueEntry {
  resolve: () => void
  reject: (reason: Error) => void
  enqueuedAt: number
  timeoutMs: number
}

let _active = 0
let _peakActive = 0
let _totalAcquired = 0
let _totalRejected = 0
let _totalTimeout = 0
const _queue: QueueEntry[] = []

export class AiThrottleTimeoutError extends Error {
  constructor(waitMs: number, queueDepth: number) {
    super(`AI throttle queue timeout after ${waitMs}ms (queue depth: ${queueDepth}, active: ${_active}/${MAX_CONCURRENT})`)
    this.name = 'AiThrottleTimeoutError'
  }
}

/** 获取一个执行槽位。返回 release 函数。如果排队超时则抛出 AiThrottleTimeoutError。
 *  自动检查 circuit breaker 状态——breaker open 时立即抛出 CircuitBreakerOpenError。
 *  timeoutMs 可指定本次排队等待上限，缺省为全局 QUEUE_TIMEOUT_MS。 */
export async function acquireAiSlot(timeoutMs: number = QUEUE_TIMEOUT_MS, signal?: AbortSignal): Promise<() => void> {
  checkCircuitBreaker()
  signal?.throwIfAborted()
  if (_active < MAX_CONCURRENT) {
    _active++
    _totalAcquired++
    if (_active > _peakActive) _peakActive = _active
    if (_active >= MAX_CONCURRENT * 0.8) {
      console.info('[ai.throttle.high]', { active: _active, max: MAX_CONCURRENT, queue: _queue.length })
    }
    return createRelease()
  }

  const queuePosition = _queue.length + 1
  console.info('[ai.throttle.queued]', { position: queuePosition, active: _active, max: MAX_CONCURRENT })

  return new Promise<() => void>((resolve, reject) => {
    const removeEntry = () => {
      const index = _queue.indexOf(entry)
      if (index < 0) return false
      _queue.splice(index, 1)
      return true
    }
    const abort = () => {
      if (removeEntry()) {
        cleanup()
        reject(signal?.reason)
      }
    }
    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
    const entry: QueueEntry = {
      resolve: () => {
        cleanup()
        _active++
        _totalAcquired++
        if (_active > _peakActive) _peakActive = _active
        const waitMs = Date.now() - entry.enqueuedAt
        console.info('[ai.throttle.dequeued]', { waitMs, active: _active, queue: _queue.length })
        resolve(createRelease())
      },
      reject: reason => {
        cleanup()
        reject(reason)
      },
      enqueuedAt: Date.now(),
      timeoutMs,
    }
    _queue.push(entry)

    const timer = setTimeout(() => {
      if (removeEntry()) {
        _totalTimeout++
        _totalRejected++
        console.warn('[ai.throttle.timeout]', { waitMs: timeoutMs, active: _active, queue: _queue.length, totalTimeout: _totalTimeout })
        entry.reject(new AiThrottleTimeoutError(timeoutMs, _queue.length))
      }
    }, timeoutMs)
    signal?.addEventListener('abort', abort, { once: true })

    if (typeof timer === 'object' && 'unref' in timer) timer.unref()
  })
}

function createRelease(): () => void {
  let released = false
  return () => {
    if (released) return
    released = true
    _active--
    drainQueue()
  }
}

function drainQueue() {
  while (_queue.length > 0 && _active < MAX_CONCURRENT) {
    const next = _queue.shift()!
    if (Date.now() - next.enqueuedAt > next.timeoutMs) {
      _totalTimeout++
      _totalRejected++
      next.reject(new AiThrottleTimeoutError(Date.now() - next.enqueuedAt, _queue.length))
      continue
    }
    next.resolve()
  }
}

/** 当前活跃请求数 */
export function aiThrottleActive(): number { return _active }

/** 当前排队请求数 */
export function aiThrottleQueueDepth(): number { return _queue.length }

/** 可观测性快照 */
export function aiThrottleMetrics() {
  return {
    active: _active,
    queueDepth: _queue.length,
    peakActive: _peakActive,
    maxConcurrent: MAX_CONCURRENT,
    totalAcquired: _totalAcquired,
    totalRejected: _totalRejected,
    totalTimeout: _totalTimeout,
  }
}

// ---------------------------------------------------------------------------
// Throttled wrappers for Vercel AI SDK calls
// ---------------------------------------------------------------------------

/**
 * Drop-in replacement for `generateText` with global concurrency control
 * and circuit breaker protection.
 */
export async function throttledGenerateText(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  options: Parameters<typeof generateText>[0],
  queueTimeoutMs = QUEUE_TIMEOUT_MS
): Promise<Awaited<ReturnType<typeof generateText>>> {
  const release = await acquireAiSlot(Math.min(queueTimeoutMs, QUEUE_TIMEOUT_MS), options.abortSignal)
  try {
    options.abortSignal?.throwIfAborted()
    const result = await generateText(options)
    recordCircuitSuccess()
    return result
  } catch (error) {
    if (isProviderFailure(error)) recordCircuitFailure()
    throw error
  } finally {
    release()
  }
}

/**
 * Drop-in replacement for `generateObject` with global concurrency control
 * and circuit breaker protection.
 */
export async function throttledGenerateObject(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  options: Parameters<typeof generateObject>[0],
  queueTimeoutMs = QUEUE_TIMEOUT_MS
): Promise<Awaited<ReturnType<typeof generateObject>>> {
  const release = await acquireAiSlot(Math.min(queueTimeoutMs, QUEUE_TIMEOUT_MS), options.abortSignal)
  try {
    options.abortSignal?.throwIfAborted()
    const result = await generateObject(options)
    recordCircuitSuccess()
    return result
  } catch (error) {
    if (isProviderFailure(error)) recordCircuitFailure()
    throw error
  } finally {
    release()
  }
}

/**
 * Returns true for provider-side failures that should count toward the circuit breaker.
 * Excludes 429 (rate limiting) — rate limits are transient flow-control signals,
 * not evidence of a provider outage that warrants opening the circuit.
 */
export function isProviderFailure(error: unknown): boolean {
  if (!error || error instanceof AiThrottleTimeoutError || error instanceof CircuitBreakerOpenError) return false
  if (error instanceof DOMException && error.name === 'AbortError') return false
  const record = error as { name?: string; statusCode?: number; status?: number; isRetryable?: boolean }
  if (record.name === 'AbortError') return false
  const status = typeof record.statusCode === 'number' ? record.statusCode : typeof record.status === 'number' ? record.status : undefined
  if (status !== undefined && status >= 400 && status < 500 && status !== 408) return false
  return true
}
