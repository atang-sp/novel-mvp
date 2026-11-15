/**
 * 20 用户并发压力测试脚本
 *
 * 直接调用 OpenCode Go API（与 ai-provider.ts 相同配置），
 * 模拟 20 个并发用户同时请求大模型，测量：
 * - 响应时间 P50/P95/P99
 * - 错误率（429/503/timeout/其他）
 * - 并发吞吐
 *
 * 用法：
 *   npx tsx scripts/stress_test.ts                       # 默认 20 并发
 *   npx tsx scripts/stress_test.ts --users 10            # 自定义并发数
 *   npx tsx scripts/stress_test.ts --scenario all        # 运行全部场景
 *   npx tsx scripts/stress_test.ts --scenario burst      # 只跑瞬时并发
 *   npx tsx scripts/stress_test.ts --scenario staggered  # 交错请求
 *   npx tsx scripts/stress_test.ts --scenario sustained  # 持续 3 分钟
 *   npx tsx scripts/stress_test.ts --dry-run             # 不调用 API，只验证脚本
 */

import { loadEnvConfig } from '@next/env'
loadEnvConfig(process.cwd())

import { generateText } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { aiBaseURL, aiModel } from '../src/lib/ai-config'

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------
const args = process.argv.slice(2)
function flag(name: string): boolean { return args.includes(name) }
function option(name: string, fallback: string): string {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const NUM_USERS = Number(option('--users', '20'))
const SCENARIO = option('--scenario', 'all') as 'all' | 'burst' | 'staggered' | 'sustained'
const DRY_RUN = flag('--dry-run')

if (!Number.isInteger(NUM_USERS) || NUM_USERS < 1 || NUM_USERS > 100) {
  throw new Error('--users must be 1..100')
}

// ---------------------------------------------------------------------------
// AI client (same config as src/lib/ai-provider.ts, without 'server-only')
// ---------------------------------------------------------------------------
type Model = ReturnType<ReturnType<typeof createOpenAICompatible>>

let _model: Model | undefined
function getModel(): Model {
  if (_model) return _model
  const apiKey = process.env.OPENCODE_GO_API_KEY?.trim()
  if (!apiKey) throw new Error('OPENCODE_GO_API_KEY is not configured — set it in .env or environment')
  const client = createOpenAICompatible({
    name: 'opencode',
    apiKey,
    baseURL: aiBaseURL,
    headers: {
      'User-Agent': 'novel-mvp-stress-test/1.0',
      'x-opencode-session': `stress-test-${Date.now()}`,
    },
    includeUsage: true,
    transformRequestBody: body => ({
      ...body,
      thinking: { type: 'disabled' },
      reasoning_effort: 'none',
    }),
  })
  _model = client(aiModel)
  return _model
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface RequestResult {
  userId: number
  scenario: string
  startedAt: number
  durationMs: number
  status: 'ok' | 'error'
  httpStatus?: number
  errorType?: string
  errorMessage?: string
  outputChars?: number
  finishReason?: string
}

// ---------------------------------------------------------------------------
// Single AI request (lightweight prompt — minimizes token cost)
// ---------------------------------------------------------------------------
async function singleRequest(userId: number, scenario: string, model: Model): Promise<RequestResult> {
  const startedAt = Date.now()
  try {
    if (DRY_RUN) {
      await new Promise(resolve => setTimeout(resolve, 50 + Math.random() * 100))
      return {
        userId, scenario, startedAt,
        durationMs: Date.now() - startedAt,
        status: 'ok', outputChars: 42, finishReason: 'stop',
      }
    }

    const result = await generateText({
      model: model as Parameters<typeof generateText>[0]['model'],
      system: '你是一个简洁的助手。',
      prompt: `用一句话回答：今天天气如何？（请求编号：user-${userId}-${Date.now()}）`,
      temperature: 0.1,
      maxOutputTokens: 100,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(30000),
    })

    return {
      userId, scenario, startedAt,
      durationMs: Date.now() - startedAt,
      status: 'ok',
      outputChars: result.text.length,
      finishReason: result.finishReason,
    }
  } catch (error) {
    const elapsed = Date.now() - startedAt
    const msg = error instanceof Error ? error.message : String(error)
    let errorType = 'unknown'
    let httpStatus: number | undefined

    if (msg.includes('429') || msg.toLowerCase().includes('rate limit') || msg.toLowerCase().includes('too many')) {
      errorType = 'rate_limited'
      httpStatus = 429
    } else if (msg.includes('503') || msg.includes('502') || msg.toLowerCase().includes('service unavailable')) {
      errorType = 'service_unavailable'
      httpStatus = 503
    } else if (msg.includes('500') || msg.toLowerCase().includes('internal server')) {
      errorType = 'server_error'
      httpStatus = 500
    } else if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError' || /timeout|timed out/i.test(msg))) {
      errorType = 'timeout'
    } else if (msg.includes('401') || msg.includes('403') || msg.toLowerCase().includes('api key') || msg.toLowerCase().includes('expired') || msg.toLowerCase().includes('unauthorized')) {
      errorType = 'auth_error'
      httpStatus = 401
    }

    return {
      userId, scenario, startedAt,
      durationMs: elapsed,
      status: 'error',
      httpStatus,
      errorType,
      errorMessage: msg.slice(0, 200),
    }
  }
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

/** 场景 A：所有用户同时发起请求 */
async function burstScenario(model: Model): Promise<RequestResult[]> {
  console.log(`\n=== 场景 A: 瞬时并发 (${NUM_USERS} 用户同时请求) ===`)
  const promises = Array.from({ length: NUM_USERS }, (_, i) =>
    singleRequest(i + 1, 'burst', model)
  )
  return Promise.all(promises)
}

/** 场景 B：用户在 5 秒内交错发起请求 */
async function staggeredScenario(model: Model): Promise<RequestResult[]> {
  const STAGGER_WINDOW_MS = 5000
  console.log(`\n=== 场景 B: 交错并发 (${NUM_USERS} 用户在 ${STAGGER_WINDOW_MS}ms 内陆续发起) ===`)
  const delay = STAGGER_WINDOW_MS / NUM_USERS
  const promises: Promise<RequestResult>[] = []
  for (let i = 0; i < NUM_USERS; i++) {
    promises.push(
      new Promise(resolve => setTimeout(resolve, i * delay))
        .then(() => singleRequest(i + 1, 'staggered', model))
    )
  }
  return Promise.all(promises)
}

/** 场景 C：持续发送请求 3 分钟，每个用户完成一个请求后间隔 2-5 秒发下一个 */
async function sustainedScenario(model: Model): Promise<RequestResult[]> {
  const DURATION_MS = DRY_RUN ? 10_000 : 180_000
  console.log(`\n=== 场景 C: 持续负载 (${NUM_USERS} 用户循环请求 ${DURATION_MS / 1000}s) ===`)
  const results: RequestResult[] = []
  const deadline = Date.now() + DURATION_MS

  async function userLoop(userId: number) {
    while (Date.now() < deadline) {
      const result = await singleRequest(userId, 'sustained', model)
      results.push(result)
      const cooldown = 2000 + Math.random() * 3000
      await new Promise(resolve => setTimeout(resolve, cooldown))
    }
  }

  await Promise.all(
    Array.from({ length: NUM_USERS }, (_, i) => userLoop(i + 1))
  )
  return results
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.ceil(sorted.length * p / 100) - 1
  return sorted[Math.max(0, idx)]
}

function printStats(label: string, results: RequestResult[]) {
  const total = results.length
  const ok = results.filter(r => r.status === 'ok')
  const errors = results.filter(r => r.status === 'error')
  const durations = results.map(r => r.durationMs).sort((a, b) => a - b)
  const okDurations = ok.map(r => r.durationMs).sort((a, b) => a - b)

  const errorsByType = new Map<string, number>()
  for (const e of errors) {
    const t = e.errorType || 'unknown'
    errorsByType.set(t, (errorsByType.get(t) || 0) + 1)
  }

  console.log(`\n--- ${label} ---`)
  console.log(`总请求数: ${total}`)
  console.log(`成功: ${ok.length} (${(ok.length / total * 100).toFixed(1)}%)`)
  console.log(`失败: ${errors.length} (${(errors.length / total * 100).toFixed(1)}%)`)

  if (errorsByType.size > 0) {
    console.log('错误分布:')
    for (const [type, count] of errorsByType) {
      console.log(`  ${type}: ${count} (${(count / total * 100).toFixed(1)}%)`)
    }
  }

  console.log(`\n响应时间 (全部):`)
  console.log(`  P50: ${percentile(durations, 50)}ms`)
  console.log(`  P95: ${percentile(durations, 95)}ms`)
  console.log(`  P99: ${percentile(durations, 99)}ms`)
  console.log(`  最小: ${durations[0] || 0}ms`)
  console.log(`  最大: ${durations[durations.length - 1] || 0}ms`)

  if (okDurations.length > 0) {
    console.log(`响应时间 (成功):`)
    console.log(`  P50: ${percentile(okDurations, 50)}ms`)
    console.log(`  P95: ${percentile(okDurations, 95)}ms`)
  }

  if (errors.length > 0) {
    console.log(`\n前 5 个错误:`)
    for (const e of errors.slice(0, 5)) {
      console.log(`  [user-${e.userId}] ${e.errorType}: ${e.errorMessage?.slice(0, 120)}`)
    }
  }

  return { total, ok: ok.length, errors: errors.length, errorsByType: Object.fromEntries(errorsByType), p50: percentile(durations, 50), p95: percentile(durations, 95), p99: percentile(durations, 99) }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  console.log('='.repeat(60))
  console.log(`并发压力测试`)
  console.log(`模型: ${aiModel}`)
  console.log(`API: ${aiBaseURL}`)
  console.log(`用户数: ${NUM_USERS}`)
  console.log(`场景: ${SCENARIO}`)
  console.log(`Dry run: ${DRY_RUN}`)
  console.log('='.repeat(60))

  const model = DRY_RUN ? (null as unknown as Model) : getModel()
  const allStats: Record<string, ReturnType<typeof printStats>> = {}

  if (SCENARIO === 'all' || SCENARIO === 'burst') {
    const results = await burstScenario(model)
    allStats.burst = printStats('场景 A: 瞬时并发', results)
    if (SCENARIO === 'all') {
      console.log('\n等待 10 秒后开始下一场景...')
      await new Promise(resolve => setTimeout(resolve, DRY_RUN ? 1000 : 10000))
    }
  }

  if (SCENARIO === 'all' || SCENARIO === 'staggered') {
    const results = await staggeredScenario(model)
    allStats.staggered = printStats('场景 B: 交错并发', results)
    if (SCENARIO === 'all') {
      console.log('\n等待 10 秒后开始下一场景...')
      await new Promise(resolve => setTimeout(resolve, DRY_RUN ? 1000 : 10000))
    }
  }

  if (SCENARIO === 'all' || SCENARIO === 'sustained') {
    const results = await sustainedScenario(model)
    allStats.sustained = printStats('场景 C: 持续负载', results)
  }

  console.log('\n' + '='.repeat(60))
  console.log('汇总')
  console.log('='.repeat(60))
  console.log(JSON.stringify(allStats, null, 2))

  const hasFailures = Object.values(allStats).some(s => s.errors > 0)
  if (hasFailures) {
    console.log('\n⚠ 存在失败请求，需要关注以下问题：')
    for (const [name, stats] of Object.entries(allStats)) {
      if (stats.errors > 0) {
        const types = Object.entries(stats.errorsByType).map(([t, c]) => `${t}:${c}`).join(', ')
        console.log(`  ${name}: ${stats.errors}/${stats.total} 失败 (${types})`)
      }
    }
  } else {
    console.log('\n✓ 所有请求成功完成')
  }
}

main().catch(error => {
  console.error('压测脚本异常退出:', error)
  process.exit(1)
})
