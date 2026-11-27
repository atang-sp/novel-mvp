import { authorWritingDirections, chapterDirection, instructionStateSchema } from '@/lib/chapter-instructions'
import { resolveChapterInstructions } from '@/lib/resolve-chapter-instructions'
import { streamText } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { acquireAiSlot, AiThrottleTimeoutError } from '@/lib/ai-throttle'
import { chapterStreamResponse } from '@/lib/chapter-stream'
import { chapterLengths } from '@/lib/chapter-lengths'
import { getPromptProvider } from '@/lib/prompts'
import { activeLorePrompt } from '@/lib/lore-activation'
import { SerialStateSchema, planContext, extractThemeDirectives, advancedSerialPromptState } from '@/lib/serial-continuity'
import { advancedStoryInstruction, advancedWritingSystem, buildAdvancedWritingPrompt, isAdvancedStory } from '@/lib/prompts/advanced'
import { checkChapterPlanLimit, ensureChapterPlan } from '@/lib/chapter-planning'
import { recentOutline } from '@/lib/memory-context'
import { chapterEnding, chapterHandoffPrompt } from '@/lib/chapter-handoff'
import { generationPromptReference, promptRequestIdsSchema, promptSnapshotUnavailable } from '@/lib/generation-prompt'
import { finalizeGenerationPromptScope, recordGenerationPrompt } from '@/lib/record-generation-prompt'

export const maxDuration = 60
export const runtime = 'nodejs'

const requestSchema = z.object({
  requestId: z.string().uuid(), storyId: z.string().uuid(),
  ...generationPromptReference,
  instruction: z.string().trim().max(4000),
  isDefaultInstruction: z.boolean().default(false),
  supplementalInstruction: z.string().trim().max(4000).optional(),
  promptRequestIds: promptRequestIdsSchema.optional(),
  instructionState: instructionStateSchema.optional(),
  legacyInstruction: z.string().max(4000).optional(),
  length: z.enum(['initial', 'standard', 'short']),
  sequence: z.number().int().min(1).max(1000000),
  continuation: z.string().max(50000).optional(),
  reservationId: z.string().uuid().optional(),
  temperature: z.number().min(0).max(1.5).optional(),
  variant: z.enum(['psychology', 'action', 'plot']).optional(),
}).superRefine((value, context) => {
  if (Boolean(value.reservationId) !== Boolean(value.variant)) context.addIssue({ code: 'custom', message: 'reservationId and variant must be supplied together' })
})


export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return new Response('请先登录。', { status: 401 })
  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'INVALID_REQUEST', details: parsed.error.flatten() }, { status: 400 })
  const input = parsed.data

  const [{ data: story, error: storyError }, { data: recentSegments, error: segmentsError }, { data: loreCards, error: loreError }] = await Promise.all([
    supabase.from('stories').select('id, premise, long_term_outline, settings, last_memory_sequence').eq('id', input.storyId).eq('user_id', user.id).single(),
    supabase.from('story_segments').select('sequence, title, content').eq('story_id', input.storyId).order('sequence', { ascending: false }).limit(3),
    supabase.from('lore_cards').select('name, aliases, category, content, entity_state, pinned, archived').eq('story_id', input.storyId),
  ])
  if (storyError || !story) return new Response('小说不存在或无权访问。', { status: 404 })
  if (segmentsError || loreError) return new Response('读取小说上下文失败。', { status: 500 })
  if ([...(story.premise || '')].length > 40000) return Response.json({ error: 'PREMISE_TOO_LONG' }, { status: 409 })

  const settings = (story.settings || {}) as Record<string, unknown>
  if (!input.instruction && (!input.isDefaultInstruction || !isAdvancedStory(settings))) {
    return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  }

  let provider
  let admin
  try { provider = await getAiModel(); admin = getSupabaseAdmin() }
  catch (error) {
    console.error('[ai.config]', error instanceof Error ? error.message : 'unknown configuration error')
    return new Response('AI 创作服务暂未配置。', { status: 503 })
  }

  const initialState = SerialStateSchema.safeParse(settings.serialState)
  if (!initialState.success || story.last_memory_sequence !== input.sequence - 1 ||
    (recentSegments?.[0]?.sequence || 0) !== input.sequence - 1) {
    return Response.json({ error: 'CONTINUITY_CONTEXT_PENDING' }, { status: 409 })
  }

  const reservation = input.reservationId
    ? await supabase.rpc('consume_reserved_generation', { p_request_id: input.requestId, p_batch_id: input.reservationId, p_story_id: input.storyId, p_kind: input.variant! })
    : await supabase.rpc('reserve_generation', { p_request_id: input.requestId, p_story_id: input.storyId, p_kind: 'chapter' })
  if (reservation.error) {
    const message = reservation.error.message.toLowerCase()
    const walletMissing = message.includes('wallet')
    const active = message.includes('already running')
    const terms = message.includes('adult terms')
    const status = message.includes('insufficient') ? 402 : terms ? 403 : active || walletMissing ? 409 : 400
    return Response.json({ error: status === 402 ? 'INSUFFICIENT_CREDITS' : terms ? 'TERMS_ACCEPTANCE_REQUIRED' : active ? 'GENERATION_IN_PROGRESS' : walletMissing ? 'ACCOUNT_NOT_INITIALIZED' : 'RESERVATION_FAILED' }, { status })
  }
  const priorStatus = input.reservationId ? reservation.data : reservation.data?.[0]?.request_status
  if (priorStatus && priorStatus !== 'reserved') return Response.json({ error: 'REQUEST_ALREADY_PROCESSED', status: priorStatus }, { status: 409 })

  const { data: runningState, error: runningError } = await admin.rpc('mark_generation_running', { p_request_id: input.requestId })
  if (runningError || runningState !== 'claimed') return Response.json({ error: 'REQUEST_ALREADY_RUNNING', status: runningState }, { status: 409 })
  const refundPlan = async (reason: string) => {
    try {
      const { data, error } = await admin.rpc('settle_generation', { p_request_id: input.requestId, p_had_output: false, p_error_code: reason })
      if (error || data === 'refund_pending' || data === 'running') console.error('[credits.plan-settle.pending]', { requestId: input.requestId, code: error?.code || data })
    } catch { console.error('[credits.plan-settle.pending]', { requestId: input.requestId, code: reason }) }
  }

  const { promptRequestIds } = input
  let directions: string
  let background: string
  try {
    const { sources } = await resolveChapterInstructions(admin, {
      storyId: input.storyId, chapterId: input.draftId, sequence: input.sequence, settings, premise: story.premise || '',
      prompt: input.legacyInstruction ?? (input.isDefaultInstruction ? '' : input.instruction), content: input.continuation || '',
      prompt_request_ids: promptRequestIds, instruction_state: input.instructionState,
    })
    background = sources.find(source => source.key === 'premise')?.text || ''
    const latest = chapterDirection(input.requestId, 'continuation', input.supplementalInstruction,
      { start: input.continuation?.length ?? 0, end: 50000 })
    if (latest) sources.push(latest)
    directions = authorWritingDirections(sources)
  } catch {
    await refundPlan(promptSnapshotUnavailable)
    return Response.json({ error: promptSnapshotUnavailable, retryable: true }, { status: 503 })
  }
  const authorInstruction = advancedStoryInstruction(settings, story.premise || '')
  const missingPlan = !initialState.data.chapterPlans.some(plan => plan.chapter === input.sequence)
  let ensuredPlan: Awaited<ReturnType<typeof ensureChapterPlan>>
  try {
    if (authorInstruction === undefined && missingPlan) {
      const limit = await checkChapterPlanLimit(admin, user.id)
      if (!limit.ok) {
        await refundPlan('chapter_plan_rate_limited')
        return Response.json({ error: limit.status === 429 ? 'RATE_LIMITED' : 'RATE_LIMIT_UNAVAILABLE' }, { status: limit.status })
      }
    }
    ensuredPlan = authorInstruction !== undefined
      ? { ok: true, state: initialState.data }
      : await ensureChapterPlan({
          admin, storyId: input.storyId, userId: user.id, sequence: input.sequence,
          directions, premise: background, outline: story.long_term_outline, settings,
          recentSegments: recentSegments || [], signal: request.signal,
        })
  } catch { ensuredPlan = { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' } }
  if (!ensuredPlan.ok) {
    await refundPlan(ensuredPlan.error)
    const status = ensuredPlan.error === 'CONTINUITY_CONTEXT_PENDING' ? 409 : 503
    return Response.json({ error: ensuredPlan.error, retryable: status === 503 }, { status })
  }
  const serialState = SerialStateSchema.safeParse(ensuredPlan.state)
  if (!serialState.success) {
    await refundPlan('chapter_plan_invalid')
    return Response.json({ error: 'CHAPTER_PLAN_UNAVAILABLE' }, { status: 503 })
  }
  if (serialState.data.themeDirectives.length === 0 && story.premise) {
    serialState.data.themeDirectives = extractThemeDirectives(story.premise)
  }
  const locale = settings.language as string || 'zh'
  const prompts = getPromptProvider(locale)
  const baseSystem = authorInstruction === undefined ? prompts.getSystemPrompt() : advancedWritingSystem(locale)
  const latestDirection = input.continuation?.trim() ? input.supplementalInstruction : undefined
  const system = latestDirection
    ? baseSystem + '\nFor newly written prose, the author’s latest continuation directions take precedence over conflicting earlier writing directions, plans, and examples. Respect explicit exclusions even when the existing prose contains the excluded material. Continue from the supplied prose and preserve its established facts.'
    : baseSystem
  const themeBlock = serialState.data.themeDirectives.length
    ? `\n\n[题材核心指令——每章必须遵守]\n${serialState.data.themeDirectives.map(d => `- ${d.description}`).join('\n')}`
    : ''

  const orderedSegments = [...(recentSegments || [])].reverse()
  const previousChapter = orderedSegments.at(-1)
  const priorText = orderedSegments.map(segment => prompts.formatChapterSegment(segment.sequence, segment.title, chapterEnding(segment.content))).join('\n\n')
  const olderChapterText = orderedSegments.slice(0, -1).map(segment => prompts.formatChapterSegment(segment.sequence, segment.title, chapterEnding(segment.content))).join('\n\n')
  const mainInstruction = input.supplementalInstruction ? input.legacyInstruction || '' : input.instruction
  const searchText = `${authorInstruction ?? ''}\n${input.instruction}\n${input.continuation || ''}\n${orderedSegments.at(-1)?.content || ''}`.toLowerCase()
  const loreText = activeLorePrompt(loreCards || [], searchText, card =>
    `${card.pinned && authorInstruction === undefined ? `[全局常驻角色：${card.name}。即使只出现代词，也应保持身份与性格；不要擅自改名。]\n` : ''}${prompts.formatLoreCard(card.name, card.category, card.content, card.entity_state)}`)
  
  const chapterLength = chapterLengths[input.length]
  const lengthRange = chapterLength.range
  const variantInstruction = prompts.getVariantInstruction(input.variant)
  const outline = recentOutline(story.long_term_outline)
  const chapterPrompt = authorInstruction !== undefined
    ? buildAdvancedWritingPrompt({
      authorInstruction: input.sequence === 1 ? authorInstruction : background,
      continuity: JSON.stringify(advancedSerialPromptState(serialState.data, input.sequence)),
      outline,
      lore: loreText,
      previousChapters: priorText,
      existingProse: input.continuation,
      chapterInstruction: input.isDefaultInstruction ? undefined : mainInstruction,
      variantInstruction,
      task: `Write only chapter ${input.sequence}. Use ${lengthRange} as a pacing target unless the author specifies a different length. End at a natural break with a complete paragraph.`,
    })
    : (prompts.buildGenerationPrompt({
      premise: `${background}${themeBlock}`,
      longTermOutline: `${outline}\n\n[全书约束及第${input.sequence}章专属计划]\n${planContext(serialState.data, input.sequence)}`,
      loreText,
      priorText: olderChapterText || '无',
      instruction: mainInstruction,
      continuation: input.continuation,
      variantInstruction,
      sequence: input.sequence,
      lengthRange,
      storyLength: (settings.storyLength as 'long' | 'short') || 'long',
    }) + chapterHandoffPrompt(chapterEnding(previousChapter?.content))).toWellFormed()
  const scopedPrompt = directions ? `${chapterPrompt}\n\n${directions}` : chapterPrompt
  const prompt = latestDirection
    ? `${scopedPrompt}\n\n[Latest author directions for the continuation]\n${latestDirection}`.toWellFormed()
    : scopedPrompt

  let characters = 0
  let hasText = false
  let outputMarked = false
  let settled = false
  const settle = async (hadOutput: boolean, reason: string) => {
    if (settled) return
    settled = true
    if (hadOutput && input.supplementalInstruction) {
      await finalizeGenerationPromptScope(admin, input.requestId, (input.continuation?.length ?? 0) + characters)
    }
    const { data, error } = await admin.rpc('settle_generation', { p_request_id: input.requestId, p_had_output: hadOutput, p_error_code: reason })
    if (error || data === 'refund_pending' || data === 'running') console.error('[credits.settle.pending]', { requestId: input.requestId, reason, error: error?.message || String(data) })
  }

  let releaseSlot: (() => void) | undefined
  try {
    releaseSlot = await acquireAiSlot()
  } catch (error) {
    await settle(false, 'throttle_queue_timeout')
    if (error instanceof AiThrottleTimeoutError) {
      console.warn('[ai.generate.throttle]', { requestId: input.requestId, error: error.message })
      return Response.json({ error: 'SERVER_BUSY', retryable: true }, { status: 503 })
    }
    throw error
  }

  try {
    const continuing = Boolean(input.continuation?.trim() || input.previousRequestId)
    const recorded = await recordGenerationPrompt(admin, {
      ...input,
      mode: input.variant ? 'candidate' : continuing ? 'continuation' : 'chapter',
      model: provider.modelName,
      instruction: continuing ? input.legacyInstruction ?? input.instruction : input.instruction,
      chapterInstruction: input.legacyInstruction ?? (input.isDefaultInstruction ? undefined : input.instruction),
      scopeStart: input.continuation?.length ?? 0,
      isDefault: input.isDefaultInstruction,
      historyIncomplete: continuing && !input.previousRequestId,
      system, prompt,
    })
    if (!recorded) {
      releaseSlot?.(); releaseSlot = undefined
      await refundPlan(promptSnapshotUnavailable)
      return Response.json({ error: promptSnapshotUnavailable, retryable: true }, { status: 503 })
    }
    const result = streamText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: provider.model as any, system, prompt,
      temperature: input.temperature, headers: { 'x-opencode-session': `novel-mvp-story-${story.id}` },
      abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(55000)]),
      maxOutputTokens: authorInstruction === undefined ? chapterLength.tokens : chapterLengths.initial.tokens, maxRetries: 0,
      onChunk: ({ chunk }) => {
        if (chunk.type === 'text-delta') {
          characters += chunk.text.length
          hasText ||= !!chunk.text.trim()
          if (!outputMarked && hasText) {
            outputMarked = true
            void admin.rpc('mark_generation_output', { p_request_id: input.requestId }).then(({ error }) => {
              if (error) console.error('[credits.output-marker.failed]', { requestId: input.requestId, error: error.message })
            })
          }
        }
      },
      onFinish: async ({ finishReason, usage }) => {
        releaseSlot?.(); releaseSlot = undefined
        await settle(hasText, `finish:${finishReason}`)
        console.info('[ai.generate.finish]', { requestId: input.requestId, provider: provider.provider, finishReason, characters, usage })
      },
      onAbort: async () => {
        releaseSlot?.(); releaseSlot = undefined
        await settle(hasText, 'aborted')
      },
      onError: async ({ error }) => {
        releaseSlot?.(); releaseSlot = undefined
        await settle(hasText, 'provider_error')
        console.error('[ai.generate.error]', { requestId: input.requestId, error: error instanceof Error ? error.message : 'unknown' })
      },
    })
    return chapterStreamResponse(result.fullStream)
  } catch (error) {
    releaseSlot?.(); releaseSlot = undefined
    await settle(hasText, 'synchronous_error')
    console.error('[ai.generate.setup]', error instanceof Error ? error.message : 'unknown')
    return new Response(hasText ? '生成连接中断，已保留输出。' : '服务连接失败，未产生正文的额度将自动退还。', { status: 500 })
  }
}
