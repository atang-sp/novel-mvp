import { readRefillContext, refillHandoffPrompt } from '@/lib/refill-context'
import { refillSchema } from '@/lib/refill-target'
import { chapterHandoffPrompt } from '@/lib/chapter-handoff'
import { serialPromptState } from '@/lib/serial-continuity'
import { formatWritingDirections, instructionStateSchema } from '@/lib/chapter-instructions'
import { promptRequestIdsSchema } from '@/lib/generation-prompt'
import { resolveChapterInstructions } from '@/lib/resolve-chapter-instructions'
import { advancedStoryInstruction } from '@/lib/prompts/advanced'
import { getEditorialDisciplineRule } from '@/lib/prompts/shared'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { checkAiAccess } from '@/lib/ai-access'
import { throttledGenerateText, AiThrottleTimeoutError } from '@/lib/ai-throttle'
import { REVISION_INSTRUCTION_PRIORITY } from '@/lib/refine-review'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { classifyAiProviderError, logAppError } from '@/lib/app-error-log'

export const maxDuration = 60
export const runtime = 'nodejs'

const schema = z.object({
  storyId: z.string().uuid(),
  refill: refillSchema.optional(),
  sequence: z.number().int().positive().optional(),
  replacementSegmentId: z.string().uuid().optional(),
  draftId: z.string().uuid().optional(),
  chapterInstruction: z.string().max(4000).optional(),
  promptRequestIds: promptRequestIdsSchema.optional(),
  instructionState: instructionStateSchema.optional(),
  content: z.string().max(50000).optional(),
  selectionStart: z.number().int().min(0).max(50000).optional(),
  selectionEnd: z.number().int().min(1).max(50000).optional(),
  selectedText: z.string().trim().min(2).max(3000),
  before: z.string().max(300),
  after: z.string().max(300),
  mode: z.enum(['pressure', 'sensory', 'show', 'custom']),
  instruction: z.string().trim().max(4000).optional(),
})

const instructions = {
  pressure: '加重心理压迫感：用克制的动作、停顿、视线和空间关系增强威压，不改变人物身份、事件事实或对话意图。',
  sensory: '补充感官：在现有动作中加入贴切的听觉、触觉、痛觉或温度细节，遵守人体与场景逻辑，避免堆砌；若原文已有直白写实描写，保持直白不改委婉。',
  show: 'Show Not Tell：把直接说明情绪的句子改成具体可观察的生理反应、动作和对话细节，保留原有情绪与因果。',
  custom: '按用户本次要求修改，保留用户指定的内容和无需改动的上下文。',
} as const

export async function POST(request: Request) {
  const requestId = resolveRequestId(request)
  const deadline = AbortSignal.timeout(53000)
  const signal = AbortSignal.any([request.signal, deadline])
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return apiJsonError('UNAUTHORIZED', 401, requestId)
  const access = await checkAiAccess(user.id, 'rewrite-selection')
  if (!access.ok) return apiJsonError(access.error, access.status, requestId)
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return apiJsonError('INVALID_REQUEST', 400, requestId)
  const input = parsed.data
  if ((input.refill && (!input.draftId || input.replacementSegmentId)) || (input.mode === 'custom' && !input.instruction)) return apiJsonError('INVALID_REQUEST', 400, requestId)

  const { data: story, error: storyError } = await supabase.from('stories').select('id, premise, settings, review_preferences, last_memory_sequence, memory_rebuild_from, review_context_version')
    .eq('id', input.storyId).eq('user_id', user.id).single()
  if (storyError && storyError.code !== 'PGRST116') {
    await logAppError({ requestId, source: 'rewrite_selection', route: '/api/rewrite-selection', errorCode: 'STORY_READ_FAILED', httpStatus: 503, userId: user.id, storyId: input.storyId, error: storyError })
    return apiJsonError('STORY_READ_FAILED', 503, requestId)
  }
  if (!story) return apiJsonError('STORY_NOT_FOUND', 404, requestId)

  const reviewPreferences = (story.review_preferences || '').trim()
  const authorInstruction = advancedStoryInstruction(story.settings || {}, story.premise || '')

  const admin = getSupabaseAdmin()
  const context = input.refill ? await readRefillContext(supabase, admin, input.storyId, input.refill, story, input.draftId) : null
  if (context && !context.ok) return apiJsonError(context.code, context.status, requestId)
  if (context) input.sequence = context.sequence
  const handoff = context ? [
    chapterHandoffPrompt(context.priorEnding),
    refillHandoffPrompt(context.sequence, context.handoff, String(context.settings.language || 'zh')),
    JSON.stringify(serialPromptState(context.state, context.sequence, 4000)),
  ].join('\n\n') + '\n\n' : ''
  const [minute, daily] = await Promise.all([
    admin.rpc('check_rate_limit', { p_scope: 'selection:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 20 }),
    admin.rpc('check_rate_limit', { p_scope: 'selection:day', p_subject_hash: user.id, p_window_seconds: 86400, p_limit: 200 }),
  ])
  if (minute.error || daily.error) {
    await logAppError({ requestId, source: 'rewrite_selection', route: '/api/rewrite-selection', errorCode: 'RATE_LIMIT_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId: input.storyId, error: minute.error || daily.error })
    return apiJsonError('RATE_LIMIT_UNAVAILABLE', 503, requestId)
  }
  if (!minute.data || !daily.data) {
    await logAppError({ requestId, source: 'rewrite_selection', route: '/api/rewrite-selection', level: 'warn', errorCode: 'RATE_LIMITED', httpStatus: 429, userId: user.id, storyId: input.storyId })
    return apiJsonError('RATE_LIMITED', 429, requestId)
  }

  let providerName: string | undefined
  try {
    const segment = input.replacementSegmentId && input.sequence ? await supabase.from('story_segments')
      .select('content, prompt_used, prompt_request_ids, instruction_state, prompt_draft_id').eq('id', input.replacementSegmentId)
      .eq('story_id', input.storyId).eq('sequence', input.sequence).maybeSingle() : null
    if (segment?.error) {
      await logAppError({ requestId, source: 'rewrite_selection', route: '/api/rewrite-selection', errorCode: 'SEGMENT_READ_FAILED', httpStatus: 503, userId: user.id, storyId: input.storyId, error: segment.error })
      return apiJsonError('SEGMENT_READ_FAILED', 503, requestId)
    }
    if (input.replacementSegmentId && !segment?.data) return apiJsonError('SEGMENT_NOT_FOUND', 404, requestId)
    const chapter = segment?.data
    const content = chapter?.content ?? input.content ?? ''
    if (input.selectionStart !== undefined && input.selectionEnd !== undefined &&
      content.slice(input.selectionStart, input.selectionEnd).trim() !== input.selectedText) {
      return apiJsonError('SOURCE_CHANGED', 409, requestId)
    }
    const { sources } = await resolveChapterInstructions(supabase, {
      storyId: input.storyId, chapterId: chapter?.prompt_draft_id ?? input.replacementSegmentId ?? input.draftId, sequence: input.sequence ?? 1,
      premise: story.premise || '', settings: context?.settings ?? story.settings ?? {}, content,
      prompt: chapter?.prompt_used ?? input.chapterInstruction ?? '',
      prompt_request_ids: chapter?.prompt_request_ids ?? input.promptRequestIds,
      instruction_state: chapter?.instruction_state ?? input.instructionState,
      preferences: reviewPreferences,
    })
    const relevant = sources.filter(source => source.range === 'chapter' ||
      (source.range && input.selectionEnd !== undefined && input.selectionStart !== undefined &&
        source.range.start < input.selectionEnd && input.selectionStart < source.range.end))
    const directions = formatWritingDirections(relevant, { includePremise: false, excludeKinds: ['premise', 'preferences'] })
    const preferenceBlock = reviewPreferences ? `[作品偏好]\n${reviewPreferences}\n\n` : ''
    const directionsBlock = directions ? `${directions}\n\n` : ''
    const provider = await getAiModel({ purpose: 'judge' })
    providerName = provider.provider
    const result = await throttledGenerateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: provider.model as any,
      system: '你是小说局部精修编辑。只输出可直接替换选中文本的正文，不要标题、引号、解释或前后文。保持原文语言和用户未要求改变的人称、角色、事件及事实；明确要求改变剧情时可在选中范围内修改。' +
        REVISION_INSTRUCTION_PRIORITY +
        getEditorialDisciplineRule('zh') +
        (authorInstruction !== undefined ? '同时严格尊重作者创作要求中的题材、文风与边界设定。' : ''),
      prompt: `${authorInstruction === undefined ? '' : `【作者创作要求】\n${authorInstruction}\n\n`}${preferenceBlock}${directionsBlock}${handoff}【局部改写任务】\n${instructions[input.mode]}\n\n【选中片段前文】\n${input.before || '无'}\n\n【仅改写这段】\n${input.selectedText}\n\n【选中片段后文】\n${input.after || '无'}\n\n【用户本次要求（包括需保留内容）】\n${input.instruction || '无'}\n\n仅输出选中片段的替换文本。`,
      temperature: 0.5, maxOutputTokens: input.selectedText.length > 1000 ? 6400 : 2000, maxRetries: 0,
      abortSignal: signal,
    })
    if (result.finishReason === 'length') return Response.json({ error: 'REFINE_TRUNCATED' }, { status: 502 })
    if (result.finishReason !== 'stop') return Response.json({ error: 'REWRITE_FAILED' }, { status: 502 })
    const replacement = result.text.trim()
    if (!replacement || replacement.length > 4000) {
      await logAppError({
        requestId,
        source: 'rewrite_selection',
        route: '/api/rewrite-selection',
        level: 'warn',
        errorCode: 'EMPTY_RESULT',
        httpStatus: 502,
        userId: user.id,
        storyId: input.storyId,
        provider: providerName,
        details: { mode: input.mode, length: replacement.length },
      })
      return apiJsonError('EMPTY_RESULT', 502, requestId)
    }
    return withRequestId(Response.json({ replacement }), requestId)
  } catch (error) {
    if (request.signal.aborted) return Response.json({ error: 'REFINE_CANCELLED' }, { status: 499 })
    if (deadline.aborted) return Response.json({ error: 'REFINE_TIMEOUT' }, { status: 504 })
    if (error instanceof AiThrottleTimeoutError) {
      await logAppError({ requestId, source: 'rewrite_selection', route: '/api/rewrite-selection', level: 'warn', errorCode: 'SERVER_BUSY', httpStatus: 503, userId: user.id, storyId: input.storyId, provider: providerName, error })
      return apiJsonError('SERVER_BUSY', 503, requestId)
    }
    const classified = classifyAiProviderError(error, { fallbackCode: 'REWRITE_FAILED' })
    const code = classified.code === 'GENERATION_INCOMPLETE' ? 'REWRITE_FAILED' : classified.code
    await logAppError({
      requestId,
      source: 'rewrite_selection',
      route: '/api/rewrite-selection',
      errorCode: code,
      httpStatus: 503,
      userId: user.id,
      storyId: input.storyId,
      provider: providerName,
      upstreamStatus: classified.upstreamStatus,
      error,
      details: { mode: input.mode, classifiedCode: classified.code },
    })
    return apiJsonError(code, 503, requestId)
  }
}
