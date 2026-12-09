import { aiThrottleMetrics } from '@/lib/ai-throttle'
import { circuitBreakerMetrics } from '@/lib/ai-circuit-breaker'
import { queryLatencyPercentiles } from '@/lib/latency-metrics'
import { timingSafeEqual } from 'node:crypto'

export const runtime = 'nodejs'

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET
  const authorization = request.headers.get('authorization')
  if (!expected || !authorization) {
    return new Response('Unauthorized', { status: 401 })
  }
  const expectedBuf = Buffer.from(`Bearer ${expected}`)
  const actualBuf = Buffer.from(authorization)
  if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
    return new Response('Unauthorized', { status: 401 })
  }

  const [generate, evaluate, refine] = await Promise.all([
    queryLatencyPercentiles('generate'),
    queryLatencyPercentiles('evaluate'),
    queryLatencyPercentiles('refine'),
  ])

  return Response.json({
    timestamp: new Date().toISOString(),
    aiThrottle: aiThrottleMetrics(),
    circuitBreaker: circuitBreakerMetrics(),
    latency: { generate, evaluate, refine },
  })
}
