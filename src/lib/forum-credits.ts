type ForumApiConfig = { baseUrl: string; apiKey: string; apiUsername: string }

export function forumApiConfig(): ForumApiConfig | null {
  const baseUrl = process.env.DISCOURSE_URL?.trim().replace(/\/+$/, '')
  const apiKey = process.env.DISCOURSE_API_KEY?.trim()
  const apiUsername = process.env.DISCOURSE_API_USERNAME?.trim() || 'system'
  if (!baseUrl || !apiKey) return null
  return { baseUrl, apiKey, apiUsername }
}

function envInt(name: string, fallback: number): number {
  const parsed = Number.parseInt(process.env[name] || '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function forumPointsPerCredit(): number {
  return envInt('FORUM_POINTS_PER_CREDIT', 10)
}

export function forumConversionMaxPoints(): number {
  return envInt('FORUM_CONVERT_MAX_POINTS', 1000)
}

export function forumConversionCooldownSeconds(): number {
  return envInt('FORUM_CONVERT_COOLDOWN_SECONDS', 7200)
}

export function forumConversionQuote(score: number, rate = forumPointsPerCredit()) {
  const safeScore = Number.isFinite(score) && score > 0 ? Math.floor(score) : 0
  const rawCredits = Math.floor(safeScore / rate)
  const cappedCredits = Math.min(rawCredits, Math.floor(forumConversionMaxPoints() / rate))
  return { score: safeScore, rate, credits: cappedCredits, points: cappedCredits * rate }
}

async function forumRequestUrl(config: ForumApiConfig, url: string, init: RequestInit, depth = 0): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    redirect: 'manual',
    headers: {
      'Api-Key': config.apiKey,
      'Api-Username': config.apiUsername,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(8000),
  })
  if ([301, 302, 307, 308].includes(response.status) && depth < 2) {
    const location = response.headers.get('location')
    if (location) return forumRequestUrl(config, new URL(location, url).toString(), init, depth + 1)
  }
  const text = await response.text()
  let body: unknown = null
  try { body = text ? JSON.parse(text) : null } catch { body = text }
  if (!response.ok) throw new Error(`forum API ${url} returned ${response.status}`)
  return body
}

async function forumRequest(config: ForumApiConfig, path: string, init: RequestInit = {}) {
  return forumRequestUrl(config, `${config.baseUrl}${path}`, init)
}

export async function fetchForumScore(username: string): Promise<number> {
  const config = forumApiConfig()
  if (!config) throw new Error('FORUM_API_NOT_CONFIGURED')
  const body = await forumRequest(config, `/u/${encodeURIComponent(username)}/card.json`)
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const user = record.user && typeof record.user === 'object' ? record.user as Record<string, unknown> : record
  const score = user.gamification_score ?? record.gamification_score
  if (typeof score !== 'number' || !Number.isFinite(score)) throw new Error('FORUM_SCORE_UNAVAILABLE')
  return score
}

export async function deductForumPoints(externalId: string, points: number): Promise<number> {
  const config = forumApiConfig()
  if (!config) throw new Error('FORUM_API_NOT_CONFIGURED')
  const userId = Number(externalId)
  if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isInteger(points) || points <= 0) {
    throw new Error('INVALID_FORUM_CONVERSION')
  }
  const body = await forumRequest(config, '/admin/plugins/gamification/score_events.json', {
    method: 'POST',
    body: JSON.stringify({
      user_id: userId,
      date: new Date().toISOString().slice(0, 10),
      points: -points,
      description: '兑换窈歌AI创作点数',
    }),
  })
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const nested = record.score_event && typeof record.score_event === 'object' ? record.score_event as Record<string, unknown> : record
  const eventId = nested.id ?? record.id
  if (typeof eventId !== 'number' || !Number.isSafeInteger(eventId)) throw new Error('FORUM_EVENT_UNAVAILABLE')
  return eventId
}
