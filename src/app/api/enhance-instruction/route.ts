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
import { formatWritingMemory, writingMemory } from '@/lib/memory-context'
import { SerialStateSchema } from '@/lib/serial-continuity-schema'

export const runtime = 'nodejs'
export const maxDuration = 60

const schema = z.object({
  storyId: z.string().uuid(),
  instruction: z.string().min(1).max(4000),
  draftTail: z.string().max(3000).optional(),
})
const enhancedSchema = z.object({ enhanced: z.string().min(1).max(4000) })
const modelBudgetMs = (maxDuration - 10) * 1000
const firstAttemptLimitMs = 35_000
const minimumAttemptMs = 15_000
const retryReserveMs = 15_000

export async function POST(request: Request) {
  const routeStart = Date.now()
  const requestId = resolveRequestId(request)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId)

  const access = await checkAiAccess(user.id, 'enhance-instruction')
  if (!access.ok) return apiJsonError(access.error, access.status, requestId)

  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return apiJsonError('INVALID_REQUEST', 400, requestId)

  const { storyId, instruction, draftTail } = parsed.data

  const { data: story, error: storyError } = await supabase
    .from('stories')
    .select('premise, settings')
    .eq('id', storyId)
    .eq('user_id', user.id)
    .single()

  if (storyError || !story) {
    if (storyError && storyError.code !== 'PGRST116') {
      await logAppError({
        requestId,
        source: 'enhance_instruction',
        route: '/api/enhance-instruction',
        errorCode: 'STORY_READ_FAILED',
        httpStatus: 503,
        userId: user.id,
        storyId,
        error: storyError,
      })
    }
    return apiJsonError('STORY_NOT_FOUND', 404, requestId)
  }

  const settings = (story.settings || {}) as Record<string, unknown>
  const locale = typeof settings.language === 'string' ? settings.language : 'zh'
  const prompts = getPromptProvider(locale)
  const authorInstruction = advancedStoryInstruction(settings, story.premise || '')

  const admin = getSupabaseAdmin()
  const [minute, daily] = await Promise.all([
    admin.rpc('check_rate_limit', { p_scope: 'enhance:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 10 }),
    admin.rpc('check_rate_limit', { p_scope: 'enhance:day', p_subject_hash: user.id, p_window_seconds: 86400, p_limit: 100 }),
  ])
  if (minute.error || daily.error || !minute.data || !daily.data) {
    const unavailable = Boolean(minute.error || daily.error)
    const code = unavailable ? 'RATE_LIMIT_UNAVAILABLE' : 'RATE_LIMITED'
    const status = unavailable ? 503 : 429
    await logAppError({
      requestId,
      source: 'enhance_instruction',
      route: '/api/enhance-instruction',
      level: unavailable ? 'error' : 'warn',
      errorCode: code,
      httpStatus: status,
      userId: user.id,
      storyId,
      error: minute.error || daily.error,
    })
    return apiJsonError(code, status, requestId)
  }

  let memoryText: string | undefined
  const serialParsed = SerialStateSchema.safeParse(settings.serialState)
  if (serialParsed.success) {
    const mem = writingMemory(serialParsed.data, 0, instruction, Boolean(authorInstruction))
    memoryText = formatWritingMemory(mem, locale)
  }

  const promptText = authorInstruction !== undefined
    ? [
        'Enhance the author\'s writing direction to be more specific and contextual. Preserve the original intent. Output only the enhanced instruction, no preamble. Keep it under 300 words. Match the language of the original instruction.',
        `\n[Author's brief]\n${authorInstruction}`,
        `\n[Author's instruction to enhance]\n${instruction}`,
        draftTail ? `\n[Recent prose]\n${draftTail}` : '',
        memoryText ? `\n[Story state]\n${memoryText}` : '',
      ].filter(Boolean).join('\n')
    : prompts.getEnhanceInstructionPrompt({
        instruction,
        premise: story.premise || '',
        draftTail,
        writingMemory: memoryText,
      })

  let providerName: string | undefined
  let modelName: string | undefined
  let attempts = 0
  try {
    const provider = await getAiModel({ purpose: 'judge' })
    providerName = provider.provider
    modelName = provider.modelName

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
          schema: enhancedSchema,
          prompt: promptText + correction,
          abortSignal: AbortSignal.timeout(perAttemptTimeout),
          maxRetries: 1,
        })
        break
      } catch (err) {
        const code = classifyAiProviderError(err, { fallbackCode: 'ENHANCE_FAILED' }).code
        if (attempts === 2 || (!NoObjectGeneratedError.isInstance(err) && code !== 'GENERATION_TIMEOUT')) throw err
        lastError = err
        if (NoObjectGeneratedError.isInstance(err)) {
          correction = '\n\nThe previous reply did not match the required format. Return one JSON object whose only property is "enhanced", a non-empty string containing the enhanced instruction. Do not include any commentary or Markdown.'
        }
        if (modelBudgetMs - (Date.now() - routeStart) >= minimumAttemptMs) {
          console.warn('[enhance-instruction.retry]', { attempt: attempts, requestId, code })
        }
      }
    }
    if (!result) throw lastError ?? new DOMException('Enhancement time budget exhausted', 'TimeoutError')

    const enhanced = (result.object as { enhanced: string }).enhanced
    return withRequestId(Response.json({ enhanced }), requestId)
  } catch (error) {
    const throttled = error instanceof AiThrottleTimeoutError
    const classified = throttled ? null : classifyAiProviderError(error, { fallbackCode: 'ENHANCE_FAILED' })
    const code = throttled ? 'SERVER_BUSY' : classified!.code
    await logAppError({
      requestId,
      source: 'enhance_instruction',
      route: '/api/enhance-instruction',
      level: throttled ? 'warn' : 'error',
      errorCode: code,
      httpStatus: 503,
      userId: user.id,
      storyId,
      provider: providerName,
      upstreamStatus: classified?.upstreamStatus,
      error,
      details: { attempts, model: modelName ?? null, elapsedMs: Date.now() - routeStart },
    })
    return withRequestId(Response.json({ error: code, requestId }, { status: 503 }), requestId)
  }
}
