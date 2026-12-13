import { z } from 'zod'
import { getAiModel } from '@/lib/ai-provider'
import { checkAiAccess } from '@/lib/ai-access'
import { throttledGenerateText } from '@/lib/ai-throttle'
import { parseJsonObject, exactSourceQuote } from '@/lib/serial-continuity'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { createClient } from '@/utils/supabase/server'
import { apiJsonError, resolveRequestId } from '@/lib/api-error'
import { classifyAiProviderError, logAppError } from '@/lib/app-error-log'

export const runtime = 'nodejs'
export const maxDuration = 120

const SUGGEST_CHAR_LIMIT = 40_000
const SUGGEST_ATTEMPT_MS = 60_000

const inputSchema = z.object({
  storyId: z.string().uuid(),
  locale: z.enum(['zh', 'zh-TW', 'en', 'ja']),
})

const suggestionSchema = z.object({
  noSuggestion: z.boolean().optional(),
  suggestion: z.string().max(2000).optional(),
  quotes: z.array(z.object({
    sequence: z.number().int().positive(),
    text: z.string().max(400),
  })).max(6).optional(),
})

export async function POST(request: Request) {
  const requestId = resolveRequestId(request)
  const responseError = (error: string, status: number, extra?: Record<string, unknown>) =>
    apiJsonError(error, status, requestId, { includeRequestIdInBody: false, extra })

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return responseError('UNAUTHENTICATED', 401)
  const access = await checkAiAccess(user.id, 'story-revision-suggest')
  if (!access.ok) return responseError(access.error, access.status)

  const parsed = inputSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return responseError('INVALID_REQUEST', 400)
  const { storyId, locale } = parsed.data

  const { data: story, error: storyError } = await supabase.from('stories').select('id')
    .eq('id', storyId).eq('user_id', user.id).maybeSingle()
  if (storyError) {
    await logAppError({ requestId, source: 'story_revision_suggest', route: '/api/story-revision/suggest', errorCode: 'SUGGEST_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: storyError })
    return responseError('SUGGEST_UNAVAILABLE', 503)
  }
  if (!story) return responseError('STORY_NOT_FOUND', 404)

  const admin = getSupabaseAdmin()
  const [minute, day] = await Promise.all([
    admin.rpc('check_rate_limit', { p_scope: 'story-revision-suggest:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 3 }),
    admin.rpc('check_rate_limit', { p_scope: 'story-revision-suggest:day', p_subject_hash: user.id, p_window_seconds: 86400, p_limit: 15 }),
  ])
  if (minute.error || day.error) {
    await logAppError({ requestId, source: 'story_revision_suggest', route: '/api/story-revision/suggest', errorCode: 'SUGGEST_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: minute.error || day.error })
    return responseError('SUGGEST_UNAVAILABLE', 503)
  }
  if (!minute.data || !day.data) {
    await logAppError({ requestId, source: 'story_revision_suggest', route: '/api/story-revision/suggest', level: 'warn', errorCode: 'RATE_LIMITED', httpStatus: 429, userId: user.id, storyId })
    return responseError('RATE_LIMITED', 429)
  }

  const { data: segments, error: segError } = await supabase.from('story_segments')
    .select('id, sequence, content, title')
    .eq('story_id', storyId)
    .is('withdrawn_at', null)
    .order('sequence')
  if (segError) {
    await logAppError({ requestId, source: 'story_revision_suggest', route: '/api/story-revision/suggest', errorCode: 'SUGGEST_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: segError })
    return responseError('SUGGEST_UNAVAILABLE', 503)
  }
  if (!segments?.length) return responseError('NO_CHAPTERS', 400)

  if (segments.length >= 1000) {
    return responseError('CONTENT_TOO_LONG', 400, { totalChars: segments.reduce((sum, s) => sum + s.content.length, 0), limit: SUGGEST_CHAR_LIMIT })
  }

  const totalChars = segments.reduce((sum, s) => sum + s.content.length, 0)
  if (totalChars > SUGGEST_CHAR_LIMIT) {
    return responseError('CONTENT_TOO_LONG', 400, { totalChars, limit: SUGGEST_CHAR_LIMIT })
  }

  let ai: Awaited<ReturnType<typeof getAiModel>>
  try { ai = await getAiModel({ purpose: 'judge' }) }
  catch (configError) {
    await logAppError({ requestId, source: 'story_revision_suggest', route: '/api/story-revision/suggest', errorCode: 'AI_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: configError })
    return responseError('AI_UNAVAILABLE', 503)
  }

  const langLabel = locale === 'ja' ? '日本語' : locale === 'en' ? 'English' : locale === 'zh-TW' ? '繁體中文' : '简体中文'
  const chaptersPayload = segments.map(s => `### 第${s.sequence}章${s.title ? `：${s.title}` : ''}\n\n${s.content}`).join('\n\n---\n\n')

  try {
    const result = await throttledGenerateText({
      model: ai.model,
      system: `You are an experienced novel editor. The author wants you to read the full manuscript and identify the single most impactful revision that would improve the work.

Read all chapters carefully, then provide exactly ONE revision suggestion — the most valuable change the author should make.

Your suggestion MUST include:
1. What to change and why it matters
2. The chapter number(s) involved
3. Verbatim quotes (6-200 chars each) from the actual chapter text as evidence — these must be exact substrings that can be found in the original text
4. If the issue spans multiple chapters, provide evidence quotes from each relevant chapter

If you genuinely cannot find any issue worth revising, set noSuggestion to true.

Respond in ${langLabel}.

Return JSON: {"noSuggestion":false,"suggestion":"...your revision suggestion...","quotes":[{"sequence":N,"text":"verbatim quote from chapter N"},{"sequence":M,"text":"verbatim quote from chapter M"}]}

If nothing to suggest: {"noSuggestion":true}`,
      prompt: chaptersPayload,
      temperature: 0,
      maxOutputTokens: 1500,
      maxRetries: 0,
      abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(SUGGEST_ATTEMPT_MS)]),
    }, 5_000)

    let output: z.infer<typeof suggestionSchema>
    try {
      output = suggestionSchema.parse(parseJsonObject(result.text))
    } catch {
      await logAppError({ requestId, source: 'story_revision_suggest', route: '/api/story-revision/suggest', errorCode: 'SUGGEST_PARSE_FAILED', httpStatus: 502, userId: user.id, storyId, provider: ai.provider, details: { outputLength: result.text.length } })
      return responseError('SUGGEST_FAILED', 502)
    }

    if (output.noSuggestion) {
      return Response.json({ noSuggestion: true }, { headers: { 'X-Request-Id': requestId } })
    }

    if (!output.suggestion) {
      return responseError('SUGGEST_FAILED', 502)
    }

    const contentBySequence = new Map(segments.map(s => [s.sequence, s.content]))
    const verifiedQuotes: { sequence: number; text: string }[] = []
    for (const q of output.quotes || []) {
      const chapterContent = contentBySequence.get(q.sequence)
      if (!chapterContent) continue
      const matched = exactSourceQuote(chapterContent, q.text)
      if (matched) verifiedQuotes.push({ sequence: q.sequence, text: matched })
    }

    if ((output.quotes?.length ?? 0) > 0 && verifiedQuotes.length === 0) {
      await logAppError({ requestId, source: 'story_revision_suggest', route: '/api/story-revision/suggest', level: 'warn', errorCode: 'SUGGEST_QUOTES_UNVERIFIED', httpStatus: 200, userId: user.id, storyId, provider: ai.provider, details: { quoteCount: output.quotes!.length } })
    }

    return Response.json({
      suggestion: output.suggestion,
      quotes: verifiedQuotes,
    }, { headers: { 'X-Request-Id': requestId } })
  } catch (error) {
    if (request.signal.aborted) return responseError('REQUEST_ABORTED', 499)
    const classified = classifyAiProviderError(error, { fallbackCode: 'SUGGEST_FAILED' })
    await logAppError({
      requestId, source: 'story_revision_suggest', route: '/api/story-revision/suggest',
      errorCode: 'SUGGEST_FAILED', httpStatus: 502, userId: user.id, storyId,
      provider: ai.provider, upstreamStatus: classified.upstreamStatus, error,
    })
    return responseError('SUGGEST_FAILED', 502)
  }
}
