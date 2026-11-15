import { aiThrottleMetrics } from '@/lib/ai-throttle'

export const runtime = 'nodejs'

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET
  const authorization = request.headers.get('authorization')
  if (!expected || authorization !== `Bearer ${expected}`) {
    return new Response('Unauthorized', { status: 401 })
  }

  return Response.json({
    timestamp: new Date().toISOString(),
    aiThrottle: aiThrottleMetrics(),
  })
}
