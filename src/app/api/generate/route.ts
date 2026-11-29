import { activeBreakpointDirections, chapterDirection, formatWritingDirections, instructionStateSchema } from '@/lib/chapter-instructions'
import { resolveChapterInstructions } from '@/lib/resolve-chapter-instructions'
import { streamText } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { DEFAULT_GENERATION_TEMPERATURE } from '@/lib/ai-config'
import { acquireAiSlot, AiThrottleTimeoutError } from '@/lib/ai-throttle'
import { chapterStreamResponse, GenerationMessage } from '@/lib/chapter-stream'
import { chapterLengths } from '@/lib/chapter-lengths'
import { MAX_CHAPTER_LENGTH, chapterLengthLimit, chapterTextWithinLimit } from '@/lib/chapter-limits'
import { getPromptProvider } from '@/lib/prompts'
import { activeLorePrompt, formatPinnedLorePrefix } from '@/lib/lore-activation'
import { SerialStateSchema, extractThemeDirectives, advancedSerialPromptState, formatChapterPlanForWriting } from '@/lib/serial-continuity'
import { advancedStoryInstruction, advancedWritingSystem, buildAdvancedWritingPrompt, isAdvancedStory } from '@/lib/prompts/advanced'
import { checkChapterPlanLimit, ensureChapterPlan } from '@/lib/chapter-planning'
import { recentOutline } from '@/lib/memory-context'
import { chapterContextWindow } from '@/lib/chapter-handoff'
import { generationPromptReference, promptRequestIdsSchema, promptSnapshotUnavailable } from '@/lib/generation-prompt'
import { finalizeGenerationPromptScope, recordGenerationPrompt } from '@/lib/record-generation-prompt'
import { sameChapterContinuationTask } from '@/lib/chapter-boundary'

export const maxDuration = 120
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
  continuation: z.string().max(MAX_CHAPTER_LENGTH).optional(),
  reservationId: z.string().uuid().optional(),
  temperature: z.number().min(0).max(1.5).optional(),
  variant: z.enum(['psychology', 'action', 'plot']).optional(),
  refreshPlan: z.boolean().optional(),
  clearChapterGoal: z.boolean().optional(),
}).superRefine((value, context) => {
  if (Boolean(value.reservationId) !== Boolean(value.variant)) context.addIssue({ code: 'custom', message: 'reservationId and variant must be supplied together' })
})

function localizedHandoffReminder(locale: string): string {
  if (locale === 'en') {
    return '\n\n[Continuity Handoff Note] Carry forward the locations, possessions, character conditions, and scene state established at the end of the recent chapters above. If a state changes, establish the transition before relying on the new state. Do not repeat the ending of the previous chapter.'
  }
  if (locale === 'zh-TW') {
    return '\n\n[前情銜接提醒] 延續上述近期前情結尾已確立的地點、物品持有狀態與人物處境；如狀態發生改變，須先寫出過渡再依據新狀態展開，不要重複前章結尾。'
  }
  if (locale === 'ja') {
    return '\n\n[直前の章からの引き継ぎ注意] 上記の直近の章の末尾で確立された場所、所持品、人物の状況を引き継いでください。状態が変化する場合は、先に移行を描写してから新しい状態に基づいて展開し、前章の末尾を繰り返さないでください。'
  }
  return '\n\n[前情衔接提醒] 延续上述近期前情结尾已确立的地点、物品持有状态与人物处境；如状态发生改变，须先写出过渡再依据新状态展开，不要重复前章结尾。'
}

function localizedContinuationPriorityNote(locale: string): string {
  if (locale === 'en') {
    return 'Within the same chapter, the author’s latest continuation directions take precedence over conflicting earlier chapter goals, old plans, and default conventions. Respect explicit exclusions and preserve established facts.'
  }
  if (locale === 'zh-TW') {
    return '在同章續寫中，作者最新的續寫指令高於衝突的舊章初衷、舊計畫和默認寫法。同時遵守明確排除項與既定事實。'
  }
  if (locale === 'ja') {
    return '同じ章の続きを書く際、著者の最新の続写指示は、矛盾する旧来の章の目的・旧計画・標準の書き方よりも優先されます。明示的な除外事項と既定の事実を遵守してください。'
  }
  return '在同章续写中，作者最新的续写指令高于冲突的旧章初衷、旧计划和默认写法。同时遵守明确排除项与既定事实。'
}

export async function POST(request: Request) {
  const startedAt = Date.now()
  // Count planning and queue time against the same deadline and leave time to settle credits.
  const deadline = AbortSignal.timeout((maxDuration - 10) * 1000)
  const signal = AbortSignal.any([request.signal, deadline])
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return new Response('请先登录。', { status: 401 })
  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'INVALID_REQUEST', details: parsed.error.flatten() }, { status: 400 })
  const input = parsed.data
  const existingLength = input.continuation?.length ?? 0
  if (existingLength >= MAX_CHAPTER_LENGTH) return Response.json({ error: chapterLengthLimit }, { status: 409 })

  const [{ data: story, error: storyError }, { data: recentSegments, error: segmentsError }, { data: loreCards, error: loreError }] = await Promise.all([
    supabase.from('stories').select('id, premise, long_term_outline, settings, last_memory_sequence, review_preferences').eq('id', input.storyId).eq('user_id', user.id).single(),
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

  const reviewPreferences = (story.review_preferences || '').trim()
  const hasProse = Boolean(input.continuation?.trim())
  const originalChapterGoal = hasProse
    ? (input.supplementalInstruction
      ? (input.legacyInstruction || '').trim()
      : (input.legacyInstruction ?? (input.isDefaultInstruction ? '' : input.instruction)).trim())
    : (input.legacyInstruction?.trim() || (input.isDefaultInstruction ? '' : input.instruction)).trim()
  const latestDirection = hasProse && input.supplementalInstruction ? input.supplementalInstruction.trim() : ''
  const hasExplicitInstruction = !input.isDefaultInstruction && Boolean((latestDirection || input.instruction).trim())
  const needsCarefulReasoning = Boolean(
    latestDirection ||
    (hasExplicitInstruction && /不要|不得|禁止|排除|只写|转向|改|except|never|must not/i.test(latestDirection || input.instruction)),
  )

  let provider: Awaited<ReturnType<typeof getAiModel>>
  let admin: ReturnType<typeof getSupabaseAdmin>
  try {
    provider = await getAiModel(needsCarefulReasoning ? { reasoning: 'low' } : undefined)
    admin = getSupabaseAdmin()
  }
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
  let background: string
  let activeDirections = ''
  let planDirections = ''
  let effectiveOriginalGoal = input.clearChapterGoal ? '' : originalChapterGoal
  try {
    const { sources } = await resolveChapterInstructions(admin, {
      storyId: input.storyId, chapterId: input.draftId, sequence: input.sequence, settings, premise: story.premise || '',
      prompt: input.legacyInstruction ?? (input.isDefaultInstruction ? '' : input.instruction), content: input.continuation || '',
      prompt_request_ids: promptRequestIds, instruction_state: input.instructionState,
      preferences: reviewPreferences,
    })
    background = sources.find(source => source.key === 'premise')?.text || ''
    if (!input.clearChapterGoal && !effectiveOriginalGoal) {
      effectiveOriginalGoal = sources.find(source => source.kind === 'chapter')?.text?.trim() || ''
    }
    const latest = chapterDirection(input.requestId, 'continuation', input.supplementalInstruction,
      { start: existingLength, end: MAX_CHAPTER_LENGTH })
    if (latest) sources.push(latest)
    const activeSources = activeBreakpointDirections(sources, {
      hasProse,
      existingLength,
      currentRequestId: input.requestId,
      originalChapterGoal: effectiveOriginalGoal,
    })
    activeDirections = formatWritingDirections(activeSources, {
      mode: hasProse ? 'continuation' : 'chapter',
      includePremise: false,
    })
    const planSources = input.clearChapterGoal
      ? sources.filter(source => source.kind !== 'chapter')
      : sources
    planDirections = formatWritingDirections(planSources, { includePremise: false, excludeKinds: ['premise'] })
  } catch {
    await refundPlan(promptSnapshotUnavailable)
    return Response.json({ error: promptSnapshotUnavailable, retryable: true }, { status: 503 })
  }
  const authorInstruction = advancedStoryInstruction(settings, story.premise || '')
  const missingPlan = !initialState.data.chapterPlans.some(plan => plan.chapter === input.sequence)
  let ensuredPlan: Awaited<ReturnType<typeof ensureChapterPlan>>
  try {
    if (authorInstruction === undefined && (missingPlan || input.refreshPlan)) {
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
          directions: planDirections,
          existingProse: (input.refreshPlan || input.instructionState?.splitFromChapterId || missingPlan) ? input.continuation : undefined,
          refresh: Boolean(input.refreshPlan),
          reviewPreferences,
          premise: background, outline: story.long_term_outline, settings,
          recentSegments: recentSegments || [], signal,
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
  const locale = (settings.language as string) || 'zh'
  const prompts = getPromptProvider(locale)
  const hasCustomGenre = Boolean(
    reviewPreferences ||
    (settings.tagIds as string[] | undefined)?.some(id => !['modern_corp'].includes(id)) ||
    (settings.elementIds as string[] | undefined)?.length ||
    (hasProse ? latestDirection : effectiveOriginalGoal),
  )
  const baseSystem = authorInstruction === undefined
    ? prompts.getSystemPrompt({ suppressDefaultTrope: hasCustomGenre })
    : advancedWritingSystem(locale)
  const continuationTask = hasProse ? sameChapterContinuationTask(input.sequence, locale) : ''
  const system = [
    baseSystem,
    continuationTask,
    latestDirection ? localizedContinuationPriorityNote(locale) : '',
  ].filter(Boolean).join('\n')
  const themeBlock = serialState.data.themeDirectives.length
    ? `\n\n[题材核心指令——每章必须遵守]\n${serialState.data.themeDirectives.map(d => `- ${d.description}`).join('\n')}`
    : ''

  const orderedSegments = [...(recentSegments || [])].reverse()
  const segmentsText = orderedSegments
    .map(segment => prompts.formatChapterSegment(segment.sequence, segment.title, chapterContextWindow(segment.content, { locale })))
    .filter(Boolean)
    .join('\n\n')
  const priorText = segmentsText ? `${segmentsText}${localizedHandoffReminder(locale)}` : ''
  const existingProseText = hasProse ? chapterContextWindow(input.continuation, { locale }) : ''

  const currentPlan = serialState.data.chapterPlans.find(plan => plan.chapter === input.sequence)
  const planSearchText = currentPlan
    ? `${currentPlan.objective}\n${currentPlan.beats.join('\n')}\n${currentPlan.requiredPayoffs.join('\n')}`
    : ''
  const searchText = [
    authorInstruction ?? '',
    background,
    reviewPreferences,
    input.legacyInstruction || '',
    input.instruction,
    input.supplementalInstruction || '',
    planSearchText,
    input.continuation || '',
    orderedSegments.map(s => s.content).join('\n'),
  ].filter(Boolean).join('\n').toLowerCase()
  const loreText = activeLorePrompt(loreCards || [], searchText, card =>
    `${card.pinned && authorInstruction === undefined ? `${formatPinnedLorePrefix(card.category, card.name, locale)}\n` : ''}${prompts.formatLoreCard(card.name, card.category, card.content, card.entity_state)}`)

  const chapterLength = chapterLengths[input.length]
  const lengthRange = chapterLength.range
  const variantInstruction = prompts.getVariantInstruction(input.variant)
  const outline = recentOutline(story.long_term_outline)
  const chapterPlanText = authorInstruction === undefined
    ? formatChapterPlanForWriting(serialState.data, input.sequence, { isWeakReference: hasExplicitInstruction })
    : ''

  const emptyPrior = locale === 'en' ? 'None' : locale === 'ja' ? 'なし' : locale === 'zh-TW' ? '無' : '无'
  const prompt = (
    authorInstruction !== undefined
      ? buildAdvancedWritingPrompt({
          authorInstruction: input.sequence === 1 ? authorInstruction : background,
          continuity: JSON.stringify(advancedSerialPromptState(serialState.data, input.sequence)),
          outline,
          lore: loreText,
          previousChapters: priorText,
          reviewPreferences,
          existingProse: existingProseText || undefined,
          chapterInstruction: input.isDefaultInstruction ? undefined : (effectiveOriginalGoal || undefined),
          activeDirections,
          continuationInstruction: latestDirection || undefined,
          variantInstruction,
          task: hasProse
            ? continuationTask
            : `Write only chapter ${input.sequence}. Use ${lengthRange} as a pacing target unless the author specifies a different length. End at a natural break with a complete paragraph.`,
        })
      : hasProse
        ? prompts.buildContinuationPrompt
          ? prompts.buildContinuationPrompt({
              premise: `${background}${themeBlock}`,
              longTermOutline: outline,
              chapterPlanText,
              loreText,
              priorText: priorText || emptyPrior,
              reviewPreferences,
              existingProse: existingProseText,
              originalChapterGoal: effectiveOriginalGoal,
              activeDirections,
              continuationInstruction: latestDirection,
              variantInstruction,
              sequence: input.sequence,
              lengthRange,
              storyLength: (settings.storyLength as 'long' | 'short') || 'long',
              continuationTask,
            })
          : [
              prompts.buildGenerationPrompt({
                premise: `${background}${themeBlock}`,
                longTermOutline: outline,
                chapterPlanText,
                loreText,
                priorText: priorText || emptyPrior,
                reviewPreferences,
                instruction: latestDirection || effectiveOriginalGoal,
                continuation: existingProseText,
                variantInstruction,
                sequence: input.sequence,
                lengthRange,
                storyLength: (settings.storyLength as 'long' | 'short') || 'long',
                hasExplicitInstruction,
              }),
              activeDirections,
              latestDirection ? `[本次续写补充指令]\n${latestDirection}` : '',
              continuationTask,
            ].filter(Boolean).join('\n\n')
        : [
            prompts.buildGenerationPrompt({
              premise: `${background}${themeBlock}`,
              longTermOutline: outline,
              chapterPlanText,
              loreText,
              priorText: priorText || emptyPrior,
              reviewPreferences,
              instruction: input.isDefaultInstruction ? '' : effectiveOriginalGoal,
              variantInstruction,
              sequence: input.sequence,
              lengthRange,
              storyLength: (settings.storyLength as 'long' | 'short') || 'long',
              hasExplicitInstruction,
            }),
            activeDirections,
          ].filter(Boolean).join('\n\n')
  ).toWellFormed()

  let characters = 0
  let hasText = false
  let settlement: Promise<void> | undefined
  let releaseSlot: (() => void) | undefined
  const settle = (reason: string) => {
    releaseSlot?.()
    releaseSlot = undefined
    return settlement ??= (async () => {
      try {
        if (hasText && input.supplementalInstruction) {
          await finalizeGenerationPromptScope(admin, input.requestId, existingLength + characters)
        }
        const { data, error } = await admin.rpc('settle_generation', { p_request_id: input.requestId, p_had_output: hasText, p_error_code: reason })
        if (error || data === 'refund_pending' || data === 'running') console.error('[credits.settle.pending]', { requestId: input.requestId, reason, error: error?.message || String(data) })
      } catch {
        console.error('[credits.settle.pending]', { requestId: input.requestId, reason })
      }
    })()
  }
  const interrupted = () => request.signal.aborted ? 'aborted' : 'timeout'

  try {
    signal.throwIfAborted()
    releaseSlot = await acquireAiSlot(undefined, signal)
    signal.throwIfAborted()
  } catch (error) {
    if (signal.aborted) {
      await settle(interrupted())
      return Response.json({ error: 'GENERATION_INCOMPLETE' }, { status: 408 })
    }
    await settle('throttle_queue_timeout')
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
      scopeStart: existingLength,
      isDefault: input.isDefaultInstruction,
      historyIncomplete: continuing && !input.previousRequestId,
      system, prompt,
    })
    if (!recorded) {
      await settle(promptSnapshotUnavailable)
      return Response.json({ error: promptSnapshotUnavailable, retryable: true }, { status: 503 })
    }
    signal.throwIfAborted()
    const modelAbort = new AbortController()
    const result = streamText({
      model: provider.model, system, prompt,
      temperature: input.temperature ?? DEFAULT_GENERATION_TEMPERATURE, headers: { 'x-opencode-session': `novel-mvp-story-${story.id}` },
      abortSignal: AbortSignal.any([signal, modelAbort.signal]),
      maxOutputTokens: authorInstruction === undefined ? chapterLength.tokens : chapterLengths.initial.tokens,
      maxRetries: 1,
      onError: () => { /* Stream errors are handled and logged while consuming the result. */ },
    })
    async function* settledStream() {
      let reason = 'stream_incomplete'
      try {
        for await (const part of result.fullStream) {
          if (part.type === 'text-delta') {
            const text = chapterTextWithinLimit(part.text, MAX_CHAPTER_LENGTH - existingLength - characters)
            characters += text.length
            if (!hasText && text.trim()) {
              hasText = true
              void Promise.resolve(admin.rpc('mark_generation_output', { p_request_id: input.requestId }))
                .then(({ error }) => { if (error) throw error })
                .catch(() => console.error('[credits.output-marker.failed]', { requestId: input.requestId }))
            }
            if (text) yield { ...part, text }
            if (text.length < part.text.length) {
              reason = chapterLengthLimit
              modelAbort.abort()
              throw new GenerationMessage(chapterLengthLimit)
            }
          } else if (part.type === 'error') {
            throw part.error
          } else {
            if (part.type === 'abort') reason = interrupted()
            if (part.type === 'finish') {
              reason = `finish:${part.finishReason}`
              console.info('[ai.generate.finish]', { requestId: input.requestId, provider: provider.provider, finishReason: part.finishReason, characters, elapsedMs: Date.now() - startedAt, usage: part.totalUsage })
            }
            yield part
          }
        }
      } catch (error) {
        if (reason !== chapterLengthLimit) {
          reason = signal.aborted ? interrupted() : 'provider_error'
          console.error('[ai.generate.error]', { requestId: input.requestId, provider: provider.provider, reason, characters, elapsedMs: Date.now() - startedAt, error: error instanceof Error ? error.message : 'unknown' })
        }
        throw error
      } finally {
        if (reason === 'stream_incomplete' && signal.aborted) reason = interrupted()
        if (reason === 'aborted' || reason === 'timeout') {
          console.info('[ai.generate.interrupted]', { requestId: input.requestId, provider: provider.provider, reason, characters, elapsedMs: Date.now() - startedAt })
        }
        await settle(reason)
      }
    }
    return chapterStreamResponse(settledStream())
  } catch (error) {
    await settle(signal.aborted ? interrupted() : 'synchronous_error')
    if (signal.aborted) return Response.json({ error: 'GENERATION_INCOMPLETE' }, { status: 408 })
    console.error('[ai.generate.setup]', error instanceof Error ? error.message : 'unknown')
    return new Response(hasText ? '生成连接中断，已保留输出。' : '服务连接失败，未产生正文的额度将自动退还。', { status: 500 })
  }
}
