import { resolveChapterInstructions } from '@/lib/resolve-chapter-instructions'
import { authorWritingDirections, instructionStateSchema } from '@/lib/chapter-instructions'
import { streamText } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { getPromptProvider } from '@/lib/prompts'
import { activeLorePrompt } from '@/lib/lore-activation'
import { SerialStateSchema, planContext, extractThemeDirectives, advancedSerialPromptState } from '@/lib/serial-continuity'
import { advancedStoryInstruction, advancedWritingSystem, buildAdvancedWritingPrompt } from '@/lib/prompts/advanced'
import { checkChapterPlanLimit, ensureChapterPlan } from '@/lib/chapter-planning'
import { acquireAiSlot, AiThrottleTimeoutError } from '@/lib/ai-throttle'
import { generationPromptReference, promptRequestIdsSchema, promptSnapshotUnavailable } from '@/lib/generation-prompt'
import { recordGenerationPrompt } from '@/lib/record-generation-prompt'
import { MAX_CHAPTER_LENGTH, chapterLengthLimit, chapterTextWithinLimit } from '@/lib/chapter-limits'

export const maxDuration = 120
export const runtime = 'nodejs'

const schema = z.object({
  requestId: z.string().uuid(),
  storyId: z.string().uuid(),
  ...generationPromptReference,
  instruction: z.string().trim().max(4000).optional(),
  promptRequestIds: promptRequestIdsSchema.optional(),
  instructionState: instructionStateSchema.optional(),
  stage: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  context: z.string().max(MAX_CHAPTER_LENGTH),
  partial: z.string().max(MAX_CHAPTER_LENGTH).default(''),
}).superRefine((input, ctx) => {
  if (input.stage > 1 && !input.context.trim()) ctx.addIssue({ code: 'custom', message: 'Previous stage is required' })
  if (input.context.length + input.partial.length > MAX_CHAPTER_LENGTH) ctx.addIssue({ code: 'custom', message: 'Chapter is too long' })
})

export async function POST(request: Request) {
  const deadline = AbortSignal.timeout(110000)
  const signal = AbortSignal.any([deadline, request.signal])
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return new Response('请先登录。', { status: 401 })

  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  const input = parsed.data
  const existingLength = input.context.length + input.partial.length
  if (existingLength >= MAX_CHAPTER_LENGTH) return Response.json({ error: chapterLengthLimit }, { status: 409 })
  const { data: story, error: storyError } = await supabase.from('stories')
    .select('id, premise, settings, last_memory_sequence').eq('id', input.storyId).eq('user_id', user.id).single()
  if (storyError || !story) return new Response('小说不存在或无权访问。', { status: 404 })
  if ([...(story.premise || '')].length > 40000) return Response.json({ error: 'PREMISE_TOO_LONG' }, { status: 409 })
  const { data: existing, error: segmentError } = await supabase.from('story_segments')
    .select('id').eq('story_id', input.storyId).eq('sequence', 1).maybeSingle()
  if (segmentError) return new Response('读取章节失败。', { status: 500 })
  if (existing) return Response.json({ error: 'CHAPTER_ALREADY_SAVED' }, { status: 409 })
  const { data: loreCards, error: loreError } = await supabase.from('lore_cards')
    .select('name, aliases, category, content, entity_state, pinned, archived').eq('story_id', input.storyId)
  if (loreError) return new Response('读取设定集失败。', { status: 500 })

  const settings = (story.settings || {}) as Record<string, unknown>
  const serialState = SerialStateSchema.safeParse(settings.serialState)
  if (story.last_memory_sequence !== 0) {
    return Response.json({ error: 'CONTINUITY_CONTEXT_PENDING' }, { status: 409 })
  }
  if (!serialState.success) return Response.json({ error: 'CHAPTER_PLAN_UNAVAILABLE', retryable: true }, { status: 503 })

  let provider
  let admin
  try { provider = await getAiModel(); admin = getSupabaseAdmin() }
  catch (error) {
    console.error('[ai.stage.config]', error instanceof Error ? error.message : 'unknown')
    return new Response('AI 创作服务暂未配置。', { status: 503 })
  }

  const reservation = await supabase.rpc('reserve_generation', {
    p_request_id: input.requestId, p_story_id: input.storyId, p_kind: 'chapter',
  })
  if (reservation.error) {
    const message = reservation.error.message.toLowerCase()
    const active = message.includes('already running')
    const terms = message.includes('adult terms')
    return Response.json({ error: message.includes('insufficient') ? 'INSUFFICIENT_CREDITS' : terms ? 'TERMS_ACCEPTANCE_REQUIRED' : active ? 'GENERATION_IN_PROGRESS' : 'RESERVATION_FAILED' },
      { status: message.includes('insufficient') ? 402 : terms ? 403 : active ? 409 : 400 })
  }
  if (reservation.data?.[0]?.request_status !== 'reserved') {
    return Response.json({ error: 'REQUEST_ALREADY_PROCESSED' }, { status: 409 })
  }
  const { data: claim, error: claimError } = await admin.rpc('mark_generation_running', { p_request_id: input.requestId })
  if (claimError || claim !== 'claimed') return Response.json({ error: 'REQUEST_ALREADY_RUNNING' }, { status: 409 })
  const refundPlan = async (reason: string) => {
    try {
      const { data, error } = await admin.rpc('settle_generation', { p_request_id: input.requestId, p_had_output: false, p_error_code: reason })
      if (error || data === 'refund_pending' || data === 'running') console.error('[credits.stage-plan-settle.pending]', { requestId: input.requestId, code: error?.code || data })
    } catch { console.error('[credits.stage-plan-settle.pending]', { requestId: input.requestId, code: reason }) }
  }

  let directions: string
  try {
    const { sources } = await resolveChapterInstructions(supabase, {
      storyId: input.storyId, chapterId: input.draftId, sequence: 1, settings, premise: story.premise || '',
      prompt: input.instruction || '', content: input.context + input.partial,
      prompt_request_ids: input.promptRequestIds, instruction_state: input.instructionState,
    })
    directions = authorWritingDirections(sources)
  } catch {
    await refundPlan(promptSnapshotUnavailable)
    return Response.json({ error: promptSnapshotUnavailable, retryable: true }, { status: 503 })
  }
  const authorInstruction = advancedStoryInstruction(settings, story.premise || '')
  const missingPlan = !serialState.data.chapterPlans.some(plan => plan.chapter === 1)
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
      ? { ok: true, state: serialState.data }
      : await ensureChapterPlan({
          admin, storyId: input.storyId, userId: user.id, sequence: 1,
          directions, premise: story.premise || '', outline: '', settings,
          recentSegments: [], signal,
        })
  } catch { ensuredPlan = { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' } }
  if (!ensuredPlan.ok) {
    await refundPlan(ensuredPlan.error)
    const status = ensuredPlan.error === 'CONTINUITY_CONTEXT_PENDING' ? 409 : 503
    return Response.json({ error: ensuredPlan.error, retryable: status === 503 }, { status })
  }
  const currentState = SerialStateSchema.safeParse(ensuredPlan.state)
  if (!currentState.success) {
    await refundPlan('chapter_plan_invalid')
    return Response.json({ error: 'CHAPTER_PLAN_UNAVAILABLE', retryable: true }, { status: 503 })
  }
  if (currentState.data.themeDirectives.length === 0 && story.premise) {
    currentState.data.themeDirectives = extractThemeDirectives(story.premise)
  }
  const themeBlock = currentState.data.themeDirectives.length
    ? `\n\n[题材核心指令——每章必须遵守]\n${currentState.data.themeDirectives.map(d => `- ${d.description}`).join('\n')}`
    : ''

  const locale = typeof settings.language === 'string' ? settings.language : 'zh'
  const prompts = getPromptProvider(locale)
  const system = authorInstruction === undefined ? prompts.getSystemPrompt() : advancedWritingSystem(locale)
  const instruction = authorInstruction ?? (typeof settings.opening === 'string' ? settings.opening.slice(0, 4000).toWellFormed() : '')
  const searchText = `${input.instruction || ''}\n${instruction}\n${input.context}\n${input.partial}`
  const loreText = activeLorePrompt(loreCards || [], searchText, card =>
    `${card.pinned && authorInstruction === undefined ? `[全局常驻角色：${card.name}。即使只出现代词，也应保持身份与性格；不要擅自改名。]\n` : ''}${prompts.formatLoreCard(card.name, card.category, card.content, card.entity_state)}`)
  let prompt = authorInstruction !== undefined
    ? buildAdvancedWritingPrompt({
      authorInstruction,
      continuity: JSON.stringify(advancedSerialPromptState(currentState.data, 1)),
      lore: loreText,
      existingProse: input.context + input.partial,
      task: 'Complete the opening chapter according to the author’s directions.',
    })
    : (prompts.buildMultiStagePrompt({
      stage: input.stage,
      premise: `${story.premise || ''}${themeBlock}`,
      instruction: input.instruction || instruction,
      context: input.context,
      loreText: `${loreText}\n\n[全书约束及本章专属计划]\n${planContext(currentState.data, 1)}`,
      storyLength: (settings.storyLength as 'long' | 'short') || 'long',
    }) + (input.partial ? `\n\n[本阶段已生成的正文]\n${input.partial}\n\n请只从断点继续本阶段，不重复已有正文。` : '')).toWellFormed()
  const encoder = new TextEncoder()
  let hadOutput = false
  let hasText = false
  let settled = false
  const settle = async (reason: string) => {
    if (settled) return
    settled = true
    const { data, error } = await admin.rpc('settle_generation', {
      p_request_id: input.requestId, p_had_output: hadOutput, p_error_code: reason,
    })
    if (error || data === 'running' || data === 'refund_pending') {
      console.error('[ai.stage.settle]', { requestId: input.requestId, error: error?.message || String(data) })
    }
  }

  let releaseSlot: (() => void) | undefined
  try {
    releaseSlot = await acquireAiSlot(undefined, signal)
  } catch (error) {
    if (signal.aborted) {
      await settle(request.signal.aborted ? 'aborted' : 'timeout')
      return Response.json({ error: 'GENERATION_INCOMPLETE' }, { status: 408 })
    }
    await settle('throttle_queue_timeout')
    if (error instanceof AiThrottleTimeoutError) {
      console.warn('[ai.stage.throttle]', { requestId: input.requestId, error: error.message })
      return Response.json({ error: 'SERVER_BUSY', retryable: true }, { status: 503 })
    }
    throw error
  }

  if (input.instruction) prompt += `\n\n${directions}`
  const recorded = await recordGenerationPrompt(admin, {
    ...input,
    sequence: 1,
    mode: input.partial ? 'stage_continuation' : 'stage',
    model: provider.modelName,
    instruction: input.instruction || instruction,
    chapterInstruction: input.instruction,
    scopeStart: existingLength,
    stageOffset: input.context.length,
    isDefault: !(input.instruction || instruction).trim(),
    historyIncomplete: !input.previousRequestId && Boolean(input.context.trim() || input.partial.trim()),
    system, prompt,
  })
  if (!recorded) {
    releaseSlot?.()
    await refundPlan(promptSnapshotUnavailable)
    return Response.json({ error: promptSnapshotUnavailable, retryable: true }, { status: 503 })
  }

  return new Response(new ReadableStream({
    async start(controller) {
      const write = (event: { type: 'delta'; text: string } | { type: 'finish' } | { type: 'error'; message: string }) => {
        try { controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)) }
        catch { /* The reader disconnected; settlement still runs below. */ }
      }
      try {
        const modelAbort = new AbortController()
        const result = streamText({
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          model: provider.model as any, system, prompt,
          temperature: 0.7, maxOutputTokens: 8192,
          maxRetries: 1,
          abortSignal: AbortSignal.any([signal, modelAbort.signal]),
          onError: () => { /* The stream loop handles provider errors. */ },
        })
        let finishReason: string | undefined
        let remaining = MAX_CHAPTER_LENGTH - existingLength
        for await (const part of result.fullStream) {
          if (part.type === 'text-delta' && part.text) {
            const text = chapterTextWithinLimit(part.text, remaining)
            remaining -= text.length
            hasText ||= !!text.trim()
            if (!hadOutput && hasText) {
              hadOutput = true
              const { error } = await admin.rpc('mark_generation_output', { p_request_id: input.requestId })
              if (error) console.error('[ai.stage.output-marker]', error.message)
            }
            if (text) write({ type: 'delta', text })
            if (text.length < part.text.length) {
              modelAbort.abort()
              await settle(chapterLengthLimit)
              write({ type: 'error', message: chapterLengthLimit })
              return
            }
          } else if (part.type === 'finish') finishReason = part.finishReason
          else if (part.type === 'error') throw part.error
          else if (part.type === 'abort') throw new Error('stage aborted')
        }
        if (!hasText || finishReason !== 'stop') {
          await settle(`finish:${finishReason || 'incomplete'}`)
          write({ type: 'error', message: hasText ? '本阶段未完整结束，正文已保留。' : '本阶段没有生成正文，请重试。' })
        } else {
          await settle('finish:stop')
          write({ type: 'finish' })
        }
      } catch (error) {
        await settle('stream_error')
        console.error('[ai.stage.stream]', { requestId: input.requestId, error: error instanceof Error ? error.message : 'unknown' })
        write({ type: 'error', message: '生成中断，已收到的正文会保留。' })
      } finally {
        releaseSlot?.(); releaseSlot = undefined
        try { controller.close() } catch { /* The reader disconnected. */ }
      }
    },
  }), { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } })
}
