import { formatWritingDirections, instructionStateSchema } from '@/lib/chapter-instructions'
import { promptRequestIdsSchema } from '@/lib/generation-prompt'
import { resolveChapterInstructions } from '@/lib/resolve-chapter-instructions'
import { advancedStoryInstruction } from '@/lib/prompts/advanced'
import { getEditorialDisciplineRule } from '@/lib/prompts/shared'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { throttledGenerateText, AiThrottleTimeoutError } from '@/lib/ai-throttle'
import { REVISION_INSTRUCTION_PRIORITY } from '@/lib/refine-review'

export const maxDuration = 60
export const runtime = 'nodejs'

const schema = z.object({
  storyId: z.string().uuid(),
  sequence: z.number().int().positive().optional(),
  replacementSegmentId: z.string().uuid().optional(),
  draftId: z.string().uuid().optional(),
  chapterInstruction: z.string().max(4000).optional(),
  promptRequestIds: promptRequestIdsSchema.optional(),
  instructionState: instructionStateSchema.optional(),
  content: z.string().max(50000).optional(),
  selectionStart: z.number().int().min(0).max(50000).optional(),
  selectionEnd: z.number().int().min(1).max(50000).optional(),
  selectedText: z.string().trim().min(2).max(2000),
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
  const deadline = AbortSignal.timeout(53000)
  const signal = AbortSignal.any([request.signal, deadline])
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return new Response('请先登录。', { status: 401 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  const input = parsed.data
  if (input.mode === 'custom' && !input.instruction) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })

  const { data: story, error: storyError } = await supabase.from('stories').select('id, premise, settings, review_preferences')
    .eq('id', input.storyId).eq('user_id', user.id).single()
  if (storyError || !story) return new Response('小说不存在或无权访问。', { status: 404 })

  const reviewPreferences = (story.review_preferences || '').trim()
  const authorInstruction = advancedStoryInstruction(story.settings || {}, story.premise || '')

  const admin = getSupabaseAdmin()
  const [minute, daily] = await Promise.all([
    admin.rpc('check_rate_limit', { p_scope: 'selection:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 20 }),
    admin.rpc('check_rate_limit', { p_scope: 'selection:day', p_subject_hash: user.id, p_window_seconds: 86400, p_limit: 200 }),
  ])
  if (minute.error || daily.error) return new Response('限流服务暂不可用。', { status: 503 })
  if (!minute.data || !daily.data) return new Response('局部改写请求过于频繁，请稍后再试。', { status: 429 })

  try {
    const segment = input.replacementSegmentId && input.sequence ? await supabase.from('story_segments')
      .select('content, prompt_used, prompt_request_ids, instruction_state').eq('id', input.replacementSegmentId)
      .eq('story_id', input.storyId).eq('sequence', input.sequence).maybeSingle() : null
    if (input.replacementSegmentId && !segment?.data) return Response.json({ error: 'SEGMENT_NOT_FOUND' }, { status: 404 })
    const chapter = segment?.data
    const content = chapter?.content ?? input.content ?? ''
    if (input.selectionStart !== undefined && input.selectionEnd !== undefined &&
      content.slice(input.selectionStart, input.selectionEnd).trim() !== input.selectedText) {
      return Response.json({ error: 'SOURCE_CHANGED' }, { status: 409 })
    }
    const { sources } = await resolveChapterInstructions(supabase, {
      storyId: input.storyId, chapterId: input.replacementSegmentId ?? input.draftId, sequence: input.sequence ?? 1,
      premise: story.premise || '', settings: story.settings || {}, content,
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
    const provider = await getAiModel()
    const result = await throttledGenerateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: provider.model as any,
      system: '你是小说局部精修编辑。只输出可直接替换选中文本的正文，不要标题、引号、解释或前后文。保持原文语言和用户未要求改变的人称、角色、事件及事实；明确要求改变剧情时可在选中范围内修改。' +
        REVISION_INSTRUCTION_PRIORITY +
        getEditorialDisciplineRule('zh') +
        (authorInstruction !== undefined ? '同时严格尊重作者创作要求中的题材、文风与边界设定。' : ''),
      prompt: `${authorInstruction === undefined ? '' : `【作者创作要求】\n${authorInstruction}\n\n`}${preferenceBlock}${directionsBlock}【局部改写任务】\n${instructions[input.mode]}\n\n【选中片段前文】\n${input.before || '无'}\n\n【仅改写这段】\n${input.selectedText}\n\n【选中片段后文】\n${input.after || '无'}\n\n【用户本次要求（包括需保留内容）】\n${input.instruction || '无'}\n\n仅输出选中片段的替换文本。`,
      temperature: 0.5, maxOutputTokens: 2000, maxRetries: 0,
      abortSignal: signal,
    })
    if (result.finishReason === 'length') return Response.json({ error: 'REFINE_TRUNCATED' }, { status: 502 })
    if (result.finishReason !== 'stop') return Response.json({ error: 'REWRITE_FAILED' }, { status: 502 })
    const replacement = result.text.trim()
    if (!replacement || replacement.length > 4000) return Response.json({ error: 'EMPTY_RESULT' }, { status: 502 })
    return Response.json({ replacement })
  } catch (error) {
    if (request.signal.aborted) return Response.json({ error: 'REFINE_CANCELLED' }, { status: 499 })
    if (deadline.aborted) return Response.json({ error: 'REFINE_TIMEOUT' }, { status: 504 })
    if (error instanceof AiThrottleTimeoutError) {
      console.warn('[ai.selection-rewrite.throttle]', error.message)
      return Response.json({ error: 'SERVER_BUSY' }, { status: 503 })
    }
    console.error('[ai.selection-rewrite]', { code: 'REWRITE_FAILED' })
    return Response.json({ error: 'REWRITE_FAILED' }, { status: 503 })
  }
}
