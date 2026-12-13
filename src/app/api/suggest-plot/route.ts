import { advancedStoryInstruction } from '@/lib/prompts/advanced'
import { NoObjectGeneratedError } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { checkAiAccess } from '@/lib/ai-access'
import { getPromptProvider } from '@/lib/prompts'
import { throttledGenerateObject, AiThrottleTimeoutError } from '@/lib/ai-throttle'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { classifyAiProviderError, logAppError } from '@/lib/app-error-log'

export const runtime = 'nodejs'
export const maxDuration = 75

const schema = z.object({ storyId: z.string().uuid(), segmentId: z.string().uuid().optional(), draftTail: z.string().max(3000).optional(), retryFailed: z.boolean().optional() })
const suggestionSchema = z.object({ suggestions: z.array(z.string().trim().min(1).max(500)).min(1).max(5) })
const failureSchema = z.object({ error: z.string().min(1), requestId: z.string().uuid(), httpStatus: z.number().int().min(400).max(599) })
const modelBudgetMs = (maxDuration - 10) * 1000
const minimumAttemptMs = 15_000
const retryReserveMs = 18_000
const firstAttemptLimitMs = 40_000

export async function POST(request: Request) {
  const routeStart = Date.now()
  const requestId = resolveRequestId(request)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId)
  const access = await checkAiAccess(user.id, 'suggest-plot')
  if (!access.ok) return apiJsonError(access.error, access.status, requestId)
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return apiJsonError('INVALID_REQUEST', 400, requestId)

  const { draftTail, segmentId } = parsed.data
  if ((draftTail === undefined && !segmentId) || (draftTail !== undefined && segmentId)) return apiJsonError('INVALID_REQUEST', 400, requestId)
  // Never read or populate the saved chapter cache with an unsaved draft.
  const readDraftContext = async () => {
    const { data, error } = await supabase.from('stories').select('settings,premise,chapter_visibility_revision')
      .eq('id', parsed.data.storyId).eq('user_id', user.id).single()
    return { data: data && { id: parsed.data.storyId, content: draftTail || data.premise || '', stories: data }, error }
  }
  const { data: segment, error: segmentError } = draftTail !== undefined ? await readDraftContext() : await supabase.from('story_segments').select('id, content, story_id, stories!story_segments_story_id_fkey!inner(settings,premise,chapter_visibility_revision)').eq('id', segmentId!).eq('story_id', parsed.data.storyId).single()
  if (segmentError && segmentError.code !== 'PGRST116') {
    await logAppError({
      requestId,
      source: 'suggest_plot',
      route: '/api/suggest-plot',
      errorCode: 'SUGGESTION_READ_FAILED',
      httpStatus: 503,
      userId: user.id,
      storyId: parsed.data.storyId,
      error: segmentError,
    })
    return apiJsonError('SUGGESTION_READ_FAILED', 503, requestId)
  }
  if (!segment) return apiJsonError('SEGMENT_NOT_FOUND', 404, requestId)
  type StoryContext = { settings?: Record<string, unknown>; premise?: string; chapter_visibility_revision?: number }
  const storiesData = segment.stories as unknown as StoryContext | StoryContext[]
  const firstStory = Array.isArray(storiesData) ? storiesData[0] : storiesData
  const settings = firstStory?.settings || {}
  const prompts = getPromptProvider(typeof settings.language === 'string' ? settings.language : 'zh')
  const authorInstruction = advancedStoryInstruction(settings, firstStory?.premise || '')
  const admin = getSupabaseAdmin()
  const { data: claimed, error: claimError } = draftTail !== undefined ? { data: { state: 'claimed' }, error: null } : await admin.rpc('claim_plot_suggestion_with_failure', {
    p_segment_id: segment.id, p_user_id: user.id, p_retry_failed: parsed.data.retryFailed || false,
  }).single()
  if (claimError?.code === '42501') return apiJsonError('CHAPTER_UNAVAILABLE', 409, requestId)
  if (claimError || !claimed) {
    await logAppError({
      requestId,
      source: 'suggest_plot',
      route: '/api/suggest-plot',
      errorCode: 'SUGGESTION_CLAIM_FAILED',
      httpStatus: 500,
      userId: user.id,
      storyId: parsed.data.storyId,
      error: claimError,
      details: { segmentId: segment.id },
    })
    return apiJsonError('SUGGESTION_CLAIM_FAILED', 500, requestId)
  }
  const claim = claimed as { state: 'claimed' | 'complete' | 'generating' | 'failed'; token: string | null; suggestions: string[]; failure: unknown }
  if (claim.state === 'complete') return withRequestId(Response.json({ status: 'complete', suggestions: claim.suggestions }), requestId)
  if (claim.state === 'generating') return withRequestId(Response.json({ status: 'generating', requestId }, { status: 202 }), requestId)
  if (claim.state === 'failed') {
    const parsedFailure = failureSchema.safeParse(claim.failure)
    const failure = parsedFailure.success ? parsedFailure.data : { error: 'SUGGESTION_FAILED', requestId, httpStatus: 503 }
    return withRequestId(Response.json({ status: 'failed', error: failure.error, requestId: failure.requestId },
      { status: failure.httpStatus }), failure.requestId)
  }
  const finish = (suggestions: string[], failure?: { error: string; httpStatus: number }) =>
    draftTail !== undefined ? Promise.resolve({ data: true, error: null }) : admin.rpc('finish_plot_suggestion', {
      p_segment_id: segment.id, p_user_id: user.id, p_token: claim.token, p_suggestions: suggestions,
      p_success: !failure, p_failure: failure ? { ...failure, requestId } : null,
    })
  let providerName: string | undefined
  let modelName: string | undefined
  let attempts = 0
  try {
    if (firstStory?.chapter_visibility_revision != null) {
      const current = await supabase.from('stories').select('chapter_visibility_revision').eq('id', parsed.data.storyId).single()
      if (current.error || current.data?.chapter_visibility_revision !== firstStory.chapter_visibility_revision) {
        await finish([], { error: 'CHAPTER_UNAVAILABLE', httpStatus: 409 })
        if (current.error) {
          await logAppError({
            requestId,
            source: 'suggest_plot',
            route: '/api/suggest-plot',
            errorCode: 'CHAPTER_UNAVAILABLE',
            httpStatus: 409,
            userId: user.id,
            storyId: parsed.data.storyId,
            error: current.error,
          })
        }
        return apiJsonError('CHAPTER_UNAVAILABLE', 409, requestId)
      }
    }
    const [minute, daily] = await Promise.all([
      admin.rpc('check_rate_limit', { p_scope: 'plot:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 10 }),
      admin.rpc('check_rate_limit', { p_scope: 'plot:day', p_subject_hash: user.id, p_window_seconds: 86400, p_limit: 100 }),
    ])
    if (minute.error || daily.error || !minute.data || !daily.data) {
      const unavailable = Boolean(minute.error || daily.error)
      const code = unavailable ? 'RATE_LIMIT_UNAVAILABLE' : 'RATE_LIMITED'
      const status = unavailable ? 503 : 429
      await finish([], { error: code, httpStatus: status })
      await logAppError({
        requestId,
        source: 'suggest_plot',
        route: '/api/suggest-plot',
        level: unavailable ? 'error' : 'warn',
        errorCode: code,
        httpStatus: status,
        userId: user.id,
        storyId: parsed.data.storyId,
        error: minute.error || daily.error,
      })
      return apiJsonError(code, status, requestId)
    }
    const provider = await getAiModel({ purpose: 'judge' })
    providerName = provider.provider
    modelName = provider.modelName
    const promptText = authorInstruction === undefined
      ? prompts.getSuggestPlotPrompt(segment.content.slice(-3000))
      : `Suggest three distinct, optional directions that fit the author's brief and the chapter ending. Match the author's requested language, or the language of the prose by default. Keep each suggestion to 30 characters or fewer.\n\n[Author's brief]\n${authorInstruction}\n\n[Chapter ending]\n${segment.content.slice(-3000)}`.toWellFormed()

    let result: Awaited<ReturnType<typeof throttledGenerateObject>> | undefined
    let lastError: unknown
    let correction = ''
    while (attempts < 2) {
      const remaining = modelBudgetMs - (Date.now() - routeStart)
      if (remaining < minimumAttemptMs) break
      const perAttemptTimeout = attempts === 0 && remaining >= minimumAttemptMs + retryReserveMs
        ? Math.min(firstAttemptLimitMs, remaining - retryReserveMs)
        : Math.min(firstAttemptLimitMs, remaining)
      attempts++
      try {
        result = await throttledGenerateObject({
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          model: provider.model as any,
          schema: suggestionSchema,
          prompt: promptText + correction,
          abortSignal: AbortSignal.timeout(perAttemptTimeout),
          maxRetries: 1,
        })
        break
      } catch (err) {
        const code = classifyAiProviderError(err, { fallbackCode: 'SUGGESTION_FAILED' }).code
        if (attempts === 2 || (!NoObjectGeneratedError.isInstance(err) && code !== 'GENERATION_TIMEOUT')) throw err
        lastError = err
        if (NoObjectGeneratedError.isInstance(err)) {
          correction = '\n\nThe previous reply did not match the required format. Return one JSON object whose only property is suggestions, an array of one to three short, non-empty strings. Do not include any commentary or Markdown.'
        }
        if (modelBudgetMs - (Date.now() - routeStart) >= minimumAttemptMs) {
          console.warn('[suggest-plot.retry]', { attempt: attempts, requestId, code })
        }
      }
    }
    if (!result) throw lastError ?? new DOMException('Suggestion time budget exhausted', 'TimeoutError')

    const raw = (result.object as { suggestions: string[] }).suggestions
    const suggestions = raw.map(s => [...s].length > 30 ? [...s].slice(0, 30).join('') : s).slice(0, 3)
    const { data: saved, error: saveError } = await finish(suggestions)
    if (saveError) throw saveError
    if (!saved) return withRequestId(Response.json({ status: 'generating', requestId }, { status: 202 }), requestId)
    return withRequestId(Response.json({ status: 'complete', suggestions }), requestId)
  } catch (error) {
    const throttled = error instanceof AiThrottleTimeoutError
    const classified = throttled ? null : classifyAiProviderError(error, { fallbackCode: 'SUGGESTION_FAILED' })
    const code = throttled ? 'SERVER_BUSY' : classified!.code
    const { error: releaseError } = await finish([], { error: code, httpStatus: 503 })
    if (releaseError) console.error('[suggest-plot.release_failed]', { requestId, code: releaseError.code })
    await logAppError({
      requestId,
      source: 'suggest_plot',
      route: '/api/suggest-plot',
      level: throttled ? 'warn' : 'error',
      errorCode: code,
      httpStatus: 503,
      userId: user.id,
      storyId: parsed.data.storyId,
      provider: providerName,
      upstreamStatus: classified?.upstreamStatus,
      error,
      details: { segmentId: segment.id, attempts, model: modelName ?? null, elapsedMs: Date.now() - routeStart },
    })
    return withRequestId(Response.json({ status: 'failed', error: code, requestId }, { status: 503 }), requestId)
  }
}
