import { applyRetiredPlanDirections, planAtBreakpoint } from '@/lib/scoped-chapter-plan'
import { resolveChapterInstructions } from '@/lib/resolve-chapter-instructions'
import { activeBreakpointDirections, finishContinuation, formatWritingDirections, instructionStateSchema, requestsChapterPlanChange } from '@/lib/chapter-instructions'
import { streamText } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { DEFAULT_GENERATION_TEMPERATURE } from '@/lib/ai-config'
import { getPromptProvider } from '@/lib/prompts'
import { activeLorePrompt, formatPinnedLorePrefix } from '@/lib/lore-activation'
import { SerialStateSchema, formatChapterPlanForWriting, isPresetChapterPlan } from '@/lib/serial-continuity'
import { advancedStoryInstruction, advancedWritingSystem, buildAdvancedWritingPrompt, localizedAdvancedTask } from '@/lib/prompts/advanced'
import { analyzeDisciplineContext } from '@/lib/prompts/shared'
import { sameChapterContinuationTask } from '@/lib/chapter-boundary'
import { chapterContextWindow } from '@/lib/chapter-handoff'
import { checkChapterPlanLimit, ensureChapterPlan } from '@/lib/chapter-planning'
import { acquireAiSlot, AiThrottleTimeoutError } from '@/lib/ai-throttle'
import { generationPromptReference, promptRequestIdsSchema, promptSnapshotUnavailable } from '@/lib/generation-prompt'
import { finalizeGenerationPromptScope, recordGenerationPrompt } from '@/lib/record-generation-prompt'
import { MAX_CHAPTER_LENGTH, chapterLengthLimit, chapterTextWithinLimit } from '@/lib/chapter-limits'
import { stageLengthTarget } from '@/lib/chapter-lengths'
import { formatWritingMemory, resolveEstablishedPov, writingMemory, writingOutline } from '@/lib/memory-context'
import { factSelectionSchema } from '@/lib/generation-writing-context'
import { formatWritingReferences, withoutReferencedFacts, writingContextForSnapshot, writingReferenceCatalog, writingReferencesForRequest } from '@/lib/writing-references'
import { generationDiagnostics, reservationRejection, unassociatedGenerationRejection } from '@/lib/generation-diagnostics'
import { classifyAiProviderError, logAppError } from '@/lib/app-error-log'

const requestIdentity = z.object({ requestId: z.string().uuid(), storyId: z.string().uuid() })

export const maxDuration = 120
export const runtime = 'nodejs'

const STREAM_IDLE_MS = Number(process.env.GENERATION_STREAM_IDLE_MS) || 45_000
const MIN_STREAM_GENERATION_MS = 35_000
const MIN_STREAM_BUDGET_MS = 15_000

function safeOutcome(value: string): string {
  return value.replace(/[^A-Za-z0-9_:-]/g, '_').slice(0, 64) || 'error'
}

const schema = z.object({
  requestId: z.string().uuid(),
  storyId: z.string().uuid(),
  ...generationPromptReference,
  instruction: z.string().trim().max(4000).optional(),
  supplementalInstruction: z.string().trim().max(4000).optional(),
  length: z.enum(['initial', 'standard', 'short']).optional(),
  refreshPlan: z.boolean().optional(),
  promptRequestIds: promptRequestIdsSchema.optional(),
  referenceIds: factSelectionSchema.optional(),
  instructionState: instructionStateSchema.optional(),
  stage: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  context: z.string().max(MAX_CHAPTER_LENGTH),
  partial: z.string().max(MAX_CHAPTER_LENGTH).default(''),
}).superRefine((input, ctx) => {
  if (input.stage > 1 && !input.context.trim()) ctx.addIssue({ code: 'custom', message: 'Previous stage is required' })
  if (input.context.length + input.partial.length > MAX_CHAPTER_LENGTH) ctx.addIssue({ code: 'custom', message: 'Chapter is too long' })
})

function localizedStageContinuationPriorityNote(locale: string): string {
  if (locale === 'en') {
    return 'Within the same chapter, the author’s latest continuation directions take precedence over conflicting earlier chapter goals, old plans, and stage defaults. Respect explicit exclusions and preserve established facts.'
  }
  if (locale === 'zh-TW') {
    return '在同章續寫中，作者最新的續寫指令高於衝突的舊章初衷、舊計畫和階段默認寫法。同時遵守明確排除項與既定事實。'
  }
  if (locale === 'ja') {
    return '同じ章の続きを書く際、著者の最新の続写指示は、矛盾する旧来の章の目的・旧計画・段階デフォルトよりも優先されます。明示的な除外事項と既定の事実を遵守してください。'
  }
  return '在同章续写中，作者最新的续写指令高于冲突的旧章初衷、旧计划和阶段默认写法。同时遵守明确排除项与既定事实。'
}

export async function POST(request: Request) {
  const startedAt = Date.now()
  const deadlineMs = startedAt + (maxDuration - 10) * 1000
  const deadline = AbortSignal.timeout(110000)
  const signal = AbortSignal.any([deadline, request.signal])
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    const requestId = z.string().uuid().safeParse(request.headers.get('X-Generation-Request-Id')).data
    return unassociatedGenerationRejection(requestId, 'UNAUTHORIZED', 401, { route: '/api/generate/stage', error: authError })
  }
  const raw = await request.json().catch(() => null)
  const identity = requestIdentity.safeParse(raw)
  const requestId = z.string().uuid().safeParse(raw?.requestId).data
  if (!identity.success) {
    return unassociatedGenerationRejection(requestId, 'INVALID_REQUEST', 400, { route: '/api/generate/stage', userId: user.id })
  }
  const parsed = schema.safeParse(raw)
  const { storyId } = identity.data
  const { data: story, error: storyError } = await supabase.from('stories')
    .select('id, premise, settings, last_memory_sequence, last_allocated_sequence, review_preferences, long_term_outline, chapter_visibility_revision, memory_rebuild_from').eq('id', storyId).eq('user_id', user.id).single()
  if (storyError && storyError.code !== 'PGRST116') {
    return unassociatedGenerationRejection(requestId, 'CONTINUITY_CONTEXT_UNAVAILABLE', 503, { route: '/api/generate/stage', userId: user.id, storyId, error: storyError })
  }
  if (!story) {
    return unassociatedGenerationRejection(requestId, 'STORY_NOT_FOUND', 404, { route: '/api/generate/stage', userId: user.id, storyId })
  }
  const diagnostics = generationDiagnostics({ ...identity.data, userId: user.id }, parsed.success ? `stage:${parsed.data.stage}` : 'stage', startedAt)
  const { reject } = diagnostics
  if (!parsed.success) return reject('INVALID_REQUEST', 400, { details: { issues: parsed.error.issues.slice(0, 5) } })
  const input = parsed.data
  const existingLength = input.context.length + input.partial.length
  if (existingLength >= MAX_CHAPTER_LENGTH) return reject(chapterLengthLimit, 409)
  if ([...(story.premise || '')].length > 40000) return reject('PREMISE_TOO_LONG', 409)
  const { data: existing, error: segmentError } = await supabase.from('story_segments')
    .select('id').eq('story_id', input.storyId).eq('sequence', 1).maybeSingle()
  if (segmentError) return reject('CONTINUITY_CONTEXT_UNAVAILABLE', 503, { retryable: true, cause: segmentError })
  if (story.memory_rebuild_from != null) return reject('CONTINUITY_CONTEXT_PENDING', 409)
  if (existing || story.last_allocated_sequence > 0) return reject('CHAPTER_ALREADY_SAVED', 409)
  const { data: loreCards, error: loreError } = await supabase.from('lore_cards')
    .select('id, name, aliases, category, content, entity_state, pinned, archived').eq('story_id', input.storyId)
  if (loreError) return reject('CONTINUITY_CONTEXT_UNAVAILABLE', 503, { retryable: true, cause: loreError })

  const settings = (story.settings || {}) as Record<string, unknown>
  const reviewPreferences = (story.review_preferences || '').trim()
  const serialState = SerialStateSchema.safeParse(settings.serialState)
  if (story.last_memory_sequence !== 0) {
    return reject('CONTINUITY_CONTEXT_PENDING', 409)
  }
  if (!serialState.success) return reject('CHAPTER_PLAN_UNAVAILABLE', 503, { retryable: true, cause: serialState.error })

  const effectiveInstructionState = input.supplementalInstruction
    ? finishContinuation(input.instructionState)
    : input.instructionState

  let provider: Awaited<ReturnType<typeof getAiModel>>
  let admin: ReturnType<typeof getSupabaseAdmin>
  try {
    const continuingDirection = input.supplementalInstruction || effectiveInstructionState?.unfinishedContinuation ||
      effectiveInstructionState?.continuationThroughEnd?.length
    provider = await getAiModel(continuingDirection ? { reasoning: 'low' } : undefined)
    admin = getSupabaseAdmin()
  }
  catch (error) {
    console.error('[ai.stage.config]', error instanceof Error ? error.message : 'unknown')
    const classified = classifyAiProviderError(error, { fallbackCode: 'SERVER_BUSY' })
    return reject(classified.code === 'AI_NOT_CONFIGURED' ? 'SERVER_BUSY' : classified.code, 503, { retryable: true, cause: error })
  }

  const reservation = await supabase.rpc('reserve_generation', {
    p_request_id: input.requestId, p_story_id: input.storyId, p_kind: 'chapter',
  })
  if (reservation.error) {
    const [code, status] = reservationRejection(reservation.error.message)
    return reject(code, status, { cause: reservation.error, details: { rpcMessage: reservation.error.message } })
  }
  const priorStatus = reservation.data?.[0]?.request_status
  if (!priorStatus) return reject('GENERATION_STATUS_UNAVAILABLE', 503, { retryable: true })
  if (priorStatus !== 'reserved') return reject('REQUEST_ALREADY_PROCESSED', 409, { status: priorStatus })
  const { data: claim, error: claimError } = await admin.rpc('mark_generation_running', { p_request_id: input.requestId })
  if (claimError || !claim || claim === 'missing') {
    return reject('GENERATION_STATUS_UNAVAILABLE', 503, { retryable: true, cause: claimError })
  }
  if (claim !== 'claimed') return reject('REQUEST_ALREADY_RUNNING', 409, { status: claim })

  let hadOutput = false
  let hasText = false
  let characters = 0
  let settled = false
  let releaseSlot: (() => void) | undefined
  const settle = async (reason: string) => {
    releaseSlot?.()
    releaseSlot = undefined
    if (settled) return
    settled = true
    try {
      if (hasText && input.supplementalInstruction) {
        await finalizeGenerationPromptScope(admin, input.requestId, existingLength + characters)
      }
      await diagnostics.settle(admin, hadOutput, reason)
    } finally {
      await diagnostics.flush()
    }
  }
  const interrupted = () => request.signal.aborted ? 'aborted' : 'timeout'

  try {
    if (story.chapter_visibility_revision != null) {
      const current = await supabase.from('stories').select('chapter_visibility_revision').eq('id', storyId).single()
      if (current.error || current.data?.chapter_visibility_revision !== story.chapter_visibility_revision) {
        await settle('chapter_visibility_changed')
        return reject('CONTINUITY_CONTEXT_PENDING', 409, { cause: current.error })
      }
    }

    const existingPlan = serialState.data.chapterPlans.find(plan => plan.chapter === 1)
    let resumedReferences: string[] | undefined
    let inheritedPlan: ReturnType<typeof planAtBreakpoint>
    let sources: Awaited<ReturnType<typeof resolveChapterInstructions>>['sources'] = []
    try {
      const resolved = await resolveChapterInstructions(supabase, {
        storyId: input.storyId, chapterId: input.draftId, sequence: 1, settings, premise: story.premise || '',
        prompt: input.instruction || '', content: input.context + input.partial,
        prompt_request_ids: input.promptRequestIds, instruction_state: effectiveInstructionState,
        preferences: reviewPreferences, memoryRevision: story.chapter_visibility_revision,
      })
      sources = resolved.sources
      if (!input.supplementalInstruction) resumedReferences = resolved.writingContexts.find(context =>
        context.requestId === effectiveInstructionState?.unfinishedContinuation)?.manualReferenceIds
      inheritedPlan = planAtBreakpoint(resolved.writingContexts, effectiveInstructionState, existingLength, existingPlan)
    } catch (error) {
      await settle(promptSnapshotUnavailable)
      return reject(promptSnapshotUnavailable, 503, { retryable: true, cause: error })
    }
    const authorInstruction = advancedStoryInstruction(settings, story.premise || '')
    const background = sources.find(source => source.kind === 'premise')?.text || ''
    const chapterGoal = sources.find(source => source.kind === 'chapter')
    const opening = sources.find(source => source.kind === 'opening')
    const effectiveGoal = chapterGoal?.text || opening?.text || ''
    const rawExistingProse = input.context + input.partial
    const hasExistingProse = Boolean(rawExistingProse.trim())
    const activeSources = activeBreakpointDirections(sources, {
      hasProse: hasExistingProse, existingLength, currentRequestId: input.requestId,
      originalChapterGoal: effectiveGoal, omitOpening: !chapterGoal, keepOpening: !!chapterGoal,
    })
    const planSources = applyRetiredPlanDirections([
      ...(!chapterGoal && opening ? [opening] : []),
      ...(chapterGoal ? [chapterGoal] : []),
      ...activeSources,
    ], inheritedPlan?.planChanges?.retiredDirections)
    const planDirections = formatWritingDirections(planSources, { mode: hasExistingProse ? 'continuation' : 'chapter' })
    const referenceDirections = [
      ...(input.supplementalInstruction ? [{ key: input.requestId, text: input.supplementalInstruction }] : []), ...planSources,
    ]
    const stageLength = input.length && stageLengthTarget(input.length, authorInstruction === undefined ? 4 - input.stage : 1, existingLength)
    const redirect = Boolean(input.refreshPlan || requestsChapterPlanChange(input.supplementalInstruction || '') ||
      effectiveInstructionState?.planRefreshPending)
    const scopedRefresh = hasExistingProse && redirect && Boolean(input.supplementalInstruction)
    const refreshPlan = Boolean(redirect || (!inheritedPlan && isPresetChapterPlan(existingPlan)) ||
      (chapterGoal && input.stage === 1 && !input.previousRequestId && !hasExistingProse))
    const missingPlan = !existingPlan && !inheritedPlan
    let selectedContext: Awaited<ReturnType<typeof writingReferencesForRequest>>
    try {
      const catalog = writingReferenceCatalog(serialState.data, 1, loreCards || [])
      selectedContext = await writingReferencesForRequest(supabase, input.storyId, catalog,
        referenceDirections, input.referenceIds?.length ? input.referenceIds : resumedReferences,
        input.supplementalInstruction ? input.requestId : effectiveInstructionState?.unfinishedContinuation ?? (chapterGoal ? 'chapter' : 'opening'))
    } catch (error) {
      await settle('writing_context_unavailable')
      return reject('CONTINUITY_CONTEXT_UNAVAILABLE', 503, { retryable: true, cause: error })
    }
    const { references } = selectedContext
    const referencePrompt = formatWritingReferences(references)
    let ensuredPlan: Awaited<ReturnType<typeof ensureChapterPlan>>
    try {
      if (authorInstruction === undefined && (missingPlan || refreshPlan)) {
        const limit = await checkChapterPlanLimit(admin, user.id)
        if (!limit.ok) {
          await settle('chapter_plan_rate_limited')
          return reject(limit.status === 429 ? 'RATE_LIMITED' : 'RATE_LIMIT_UNAVAILABLE', limit.status, { retryable: true })
        }
      }
      ensuredPlan = authorInstruction !== undefined
        ? { ok: true, state: serialState.data }
        : await ensureChapterPlan({
            admin, storyId: input.storyId, userId: user.id, sequence: 1,
            directions: planDirections, latestDirection: input.supplementalInstruction,
            existingProse: (input.context + input.partial) || undefined,
            reviewPreferences,
            refresh: refreshPlan, scopedRefresh, continuationPlan: inheritedPlan?.plan, referencePrompt, references,
            inheritedPlanChanges: inheritedPlan?.planChanges, directionSources: planSources,
            premise: background, outline: story.long_term_outline, settings,
            lengthRange: stageLength ? `${stageLength.range} 字` : undefined, loreCards: loreCards || [], signal,
          })
    } catch (error) {
      ensuredPlan = { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
      console.error('[chapter.plan.unexpected]', { requestId: input.requestId, storyId: input.storyId, stage: input.stage, error: error instanceof Error ? error.message : 'unknown' })
    }
    if (!ensuredPlan.ok) {
      const code = request.signal.aborted ? 'GENERATION_CONNECTION_INTERRUPTED' : deadline.aborted ? 'GENERATION_TIMEOUT' : ensuredPlan.error
      const status = code === 'CONTINUITY_CONTEXT_PENDING' ? 409
        : code === 'GENERATION_TIMEOUT' || code === 'GENERATION_CONNECTION_INTERRUPTED' ? 408 : 503
      await settle(code)
      return reject(code, status, { retryable: status >= 500 || status === 408 })
    }
    const currentState = SerialStateSchema.safeParse(ensuredPlan.state)
    if (!currentState.success) {
      await settle('chapter_plan_invalid')
      return reject('CHAPTER_PLAN_UNAVAILABLE', 503, { retryable: true, cause: currentState.error })
    }

    const locale = typeof settings.language === 'string' ? settings.language : 'zh'
    const prompts = getPromptProvider(locale)
    const tagIds = Array.isArray(settings.tagIds) ? settings.tagIds.filter((id): id is string => typeof id === 'string') : []
    const elementIds = Array.isArray(settings.elementIds) ? settings.elementIds.filter((id): id is string => typeof id === 'string') : []
    const currentSources = applyRetiredPlanDirections(planSources, ensuredPlan.planChanges?.retiredDirections)
    const instruction = currentSources.find(source => source.kind === 'chapter' || source.kind === 'opening')?.text || ''
    const remainingDirections = currentSources.filter(source => source.kind !== 'chapter' && (source.kind !== 'opening' || chapterGoal))
    const continuationSources = remainingDirections.filter(source => source.kind !== 'opening')
    const remainingText = remainingDirections.map(source => source.text).join('\n')
    const discipline = analyzeDisciplineContext({
      creationMode: typeof settings.creationMode === 'string' ? settings.creationMode : undefined,
      styleId: typeof settings.styleId === 'string' ? settings.styleId : undefined,
      tagIds,
      elementIds,
      background,
      notes: typeof settings.notes === 'string' ? settings.notes : undefined,
      reviewPreferences,
      chapterGoal: instruction,
      activeDirections: remainingText,
      latestDirection: input.supplementalInstruction,
      authorInstruction,
      sequence: 1,
    })
    const baseSystem = authorInstruction === undefined
      ? prompts.getSystemPrompt({ suppressDefaultTrope: discipline.suppressDisciplineGuidance })
      : advancedWritingSystem(locale, { suppressDefaultTrope: discipline.suppressDisciplineGuidance })
    const continuationTask = hasExistingProse ? sameChapterContinuationTask(1, locale) : ''
    const system = [
      baseSystem,
      continuationTask,
      input.supplementalInstruction || continuationSources.length ? localizedStageContinuationPriorityNote(locale) : '',
    ].filter(Boolean).join('\n')

    const continuationPlan = ensuredPlan.continuationPlan ?? inheritedPlan?.plan
    const plan1 = continuationPlan ?? currentState.data.chapterPlans.find(plan => plan.chapter === 1)
    const plan1SearchText = plan1
      ? `${plan1.objective}\n${plan1.beats.join('\n')}\n${plan1.requiredPayoffs.join('\n')}`
      : ''
    const focusText = [input.supplementalInstruction, ...remainingDirections.map(source => source.text), instruction].filter(Boolean).join('\n')
    const sceneFocus = [input.supplementalInstruction || instruction, ...remainingDirections.map(source => source.text), rawExistingProse.slice(-1500)]
      .filter(Boolean).join('\n')
    const searchText = [
      background,
      reviewPreferences,
      remainingDirections.map(source => source.text).join('\n'),
      input.supplementalInstruction || '',
      instruction,
      chapterGoal || input.supplementalInstruction ? '' : plan1SearchText,
      input.context,
      input.partial,
    ].filter(Boolean).join('\n').toLowerCase()
    const loreText = activeLorePrompt(loreCards || [], searchText, card =>
      `${card.pinned && authorInstruction === undefined ? `${formatPinnedLorePrefix(card.category, card.name, locale)}\n` : ''}${prompts.formatLoreCard(card.name, card.category, card.content, card.entity_state, card.aliases)}`,
    undefined, sceneFocus)

    const existingProseText = rawExistingProse.length > 4000
      ? chapterContextWindow(rawExistingProse, { locale, focusText })
      : rawExistingProse
    const contextText = rawExistingProse.length > 4000 && input.context.length > 2000
      ? chapterContextWindow(input.context, { tailChars: 1800, prefixSummaryChars: 600, locale, focusText })
      : input.context
    const partialText = rawExistingProse.length > 4000 && input.partial.length > 2000
      ? chapterContextWindow(input.partial, { tailChars: 1800, prefixSummaryChars: 600, locale, focusText })
      : input.partial

    const planOverriddenByLatest = Boolean(hasExistingProse && input.supplementalInstruction && !continuationPlan && plan1)
    const chapterPlanText = authorInstruction === undefined
      ? formatChapterPlanForWriting(currentState.data, 1, {
          isWeakReference: Boolean(chapterGoal || input.supplementalInstruction || continuationSources.length),
          overriddenByLatest: planOverriddenByLatest,
          continuationPlan,
          locale,
        })
      : ''
    const activeDirections = formatWritingDirections(remainingDirections, {
      mode: hasExistingProse ? 'continuation' : 'chapter',
      includePremise: false,
      locale,
    })
    const rawMemory = writingMemory(withoutReferencedFacts(currentState.data, references), 1, sceneFocus, authorInstruction !== undefined)
    const establishedPov = resolveEstablishedPov({
      state: currentState.data,
      advanced: authorInstruction !== undefined,
      brief: authorInstruction,
      directions: [input.supplementalInstruction ?? '', remainingText, instruction],
      existingProse: rawExistingProse,
    })
    const formattedMemory = formatWritingMemory(rawMemory, locale, { establishedPov })
    const memory = [referencePrompt, formattedMemory].filter(Boolean).join('\n\n')
    const outline = writingOutline(settings, story.long_term_outline, locale)
    const hasChapterOverride = Boolean(
      effectiveInstructionState?.chapterGoalCleared ||
      input.refreshPlan ||
      continuationSources.length > 0 ||
      Boolean(input.supplementalInstruction),
    )

    const partialBlock = partialText
      ? locale === 'en'
        ? `\n\n[Prose already generated in this stage]\n${partialText}\n\nContinue only from the breakpoint without repeating existing prose.`
        : locale === 'ja'
          ? `\n\n[この段階で生成済みの本文]\n${partialText}\n\n中断箇所から続きのみを執筆し、既存の文章は繰り返さないでください。`
          : locale === 'zh-TW'
            ? `\n\n[本階段已生成的正文]\n${partialText}\n\n請只從斷點繼續本階段，不重複已有正文。`
            : `\n\n[本阶段已生成的正文]\n${partialText}\n\n请只从断点继续本阶段，不重复已有正文。`
      : ''

    const prompt = (
      authorInstruction !== undefined
        ? buildAdvancedWritingPrompt({
            locale,
            authorInstruction,
            continuity: memory,
            outline,
            lore: loreText,
            reviewPreferences,
            existingProse: existingProseText || undefined,
            chapterInstruction: chapterGoal?.text,
            activeDirections: activeDirections || undefined,
            continuationInstruction: input.supplementalInstruction || undefined,
            task: localizedAdvancedTask({
              locale,
              stageMode: true,
              continuationTask,
              lengthRange: stageLength ? stageLength.range : undefined,
            }),
          })
        : [
            prompts.buildMultiStagePrompt({
              stage: input.stage,
              premise: background,
              outline,
              instruction,
              context: contextText,
              partialBlock,
              activeDirections,
              loreText,
              writingMemory: memory,
              chapterPlanText,
              reviewPreferences,
              supplementalInstruction: input.supplementalInstruction,
              lengthRange: stageLength ? stageLength.range : undefined,
              hasExplicitPunishmentIntent: discipline.hasExplicitPunishmentIntent,
              negatesPunishment: discipline.negatesPunishment,
              hasChapterOverride,
              storyLength: (settings.storyLength as 'long' | 'short') || 'long',
            }),
            continuationTask
              ? `${locale.startsWith('zh') ? '[本次输出要求]' : '[Output for this request]'}\n${continuationTask}`
              : '',
          ].filter(Boolean).join('\n\n')
    ).toWellFormed()

    signal.throwIfAborted()
    const remainingBudget = deadlineMs - Date.now()
    if (remainingBudget < MIN_STREAM_BUDGET_MS) {
      await settle('timeout')
      return reject('GENERATION_TIMEOUT', 408, { retryable: true, details: { remainingBudget } })
    }
    const queueBudgetMs = Math.max(1000, Math.min(30_000, remainingBudget - MIN_STREAM_GENERATION_MS))
    releaseSlot = await acquireAiSlot(queueBudgetMs, signal)
    signal.throwIfAborted()

    const snapshotInstruction = chapterGoal?.text || authorInstruction || instruction
    const recorded = await recordGenerationPrompt(admin, {
      ...input,
      sequence: 1,
      mode: input.partial || input.supplementalInstruction ? 'stage_continuation' : 'stage',
      model: provider.modelName,
      instruction: snapshotInstruction,
      chapterInstruction: chapterGoal?.text,
      supplementalInstruction: input.supplementalInstruction,
      scopeStart: existingLength,
      stageOffset: input.context.length,
      isDefault: !snapshotInstruction.trim(),
      historyIncomplete: !input.previousRequestId && Boolean(input.context.trim() || input.partial.trim()),
      writingContext: ensuredPlan.continuationPlan || references.length
        ? { ...writingContextForSnapshot(selectedContext), continuationPlan: ensuredPlan.continuationPlan, planChanges: ensuredPlan.planChanges } : undefined,
      system, prompt,
    })
    if (!recorded) {
      await settle(promptSnapshotUnavailable)
      return reject(promptSnapshotUnavailable, 503, { retryable: true })
    }
    signal.throwIfAborted()

    const encoder = new TextEncoder()
    return new Response(new ReadableStream({
      async start(controller) {
        const write = (event: { type: 'delta'; text: string } | { type: 'finish' } | { type: 'error'; code: string; message: string }) => {
          try { controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)) }
          catch { /* The reader disconnected; settlement still runs below. */ }
        }
        let idleTimer: ReturnType<typeof setTimeout> | undefined
        let idleTimedOut = false
        let lengthLimitReached = false
        try {
          const modelAbort = new AbortController()
          const idleAbort = new AbortController()
          const resetIdle = () => {
            if (idleTimer !== undefined) clearTimeout(idleTimer)
            idleTimer = setTimeout(() => {
              idleTimedOut = true
              idleAbort.abort(new DOMException('Stage stream stalled', 'TimeoutError'))
            }, STREAM_IDLE_MS)
            if (typeof idleTimer === 'object' && 'unref' in idleTimer) idleTimer.unref()
          }
          resetIdle()

          const result = streamText({
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            model: provider.model as any, system, prompt,
            temperature: DEFAULT_GENERATION_TEMPERATURE, maxOutputTokens: stageLength ? stageLength.tokens : 8192,
            maxRetries: 1,
            abortSignal: AbortSignal.any([signal, modelAbort.signal, idleAbort.signal]),
            onError: () => { /* The stream loop handles provider errors. */ },
          })
          let finishReason: string | undefined
          let remaining = MAX_CHAPTER_LENGTH - existingLength
          for await (const part of result.fullStream) {
            if (part.type === 'text-delta' || part.type === 'reasoning-delta' || part.type === 'text-start' || part.type === 'start-step') {
              resetIdle()
            }
            if (part.type === 'text-delta' && part.text) {
              const text = chapterTextWithinLimit(part.text, remaining)
              remaining -= text.length
              characters += text.length
              hasText ||= !!text.trim()
              if (!hadOutput && hasText) {
                hadOutput = true
                diagnostics.firstProse()
                const { error } = await admin.rpc('mark_generation_output', { p_request_id: input.requestId })
                if (error) {
                  console.error('[ai.stage.output-marker]', error.message)
                  void logAppError({
                    requestId: input.requestId,
                    source: 'credits_output_marker',
                    route: '/api/generate/stage',
                    level: 'error',
                    errorCode: 'OUTPUT_MARKER_FAILED',
                    userId: user.id,
                    storyId: input.storyId,
                    error,
                  })
                }
              }
              if (text) write({ type: 'delta', text })
              if (text.length < part.text.length) {
                lengthLimitReached = true
                modelAbort.abort()
                diagnostics.modelEnd(chapterLengthLimit)
                await settle(chapterLengthLimit)
                write({ type: 'error', code: chapterLengthLimit, message: chapterLengthLimit })
                return
              }
            } else if (part.type === 'finish') finishReason = part.finishReason
            else if (part.type === 'error') throw part.error || new Error('Provider stage stream failed')
            else if (part.type === 'abort') {
              if (lengthLimitReached) {
                diagnostics.modelEnd(chapterLengthLimit)
                await settle(chapterLengthLimit)
                write({ type: 'error', code: chapterLengthLimit, message: chapterLengthLimit })
                return
              }
              throw new Error('stage aborted')
            }
          }
          const outcome = `finish:${finishReason || 'incomplete'}`
          diagnostics.modelEnd(safeOutcome(outcome))
          if (!hasText || finishReason !== 'stop') {
            await settle(outcome)
            const code = !hasText ? 'GENERATION_NO_PROSE' : finishReason === 'length' ? 'GENERATION_OUTPUT_LIMIT' : 'GENERATION_INCOMPLETE'
            await logAppError({
              requestId: input.requestId,
              source: 'stage_stream',
              route: '/api/generate/stage',
              level: 'warn',
              errorCode: code,
              httpStatus: 200,
              userId: user.id,
              storyId: input.storyId,
              provider: provider.provider,
              details: { stage: input.stage, finishReason: finishReason ?? null, characters, elapsedMs: Date.now() - startedAt },
            })
            write({ type: 'error', code, message: code })
          } else {
            await settle('finish:stop')
            write({ type: 'finish' })
          }
        } catch (error) {
          if (request.signal.aborted) {
            diagnostics.modelEnd('aborted')
            await settle('aborted')
            await logAppError({
              requestId: input.requestId,
              source: 'stage_stream',
              route: '/api/generate/stage',
              level: 'warn',
              errorCode: 'GENERATION_CONNECTION_INTERRUPTED',
              httpStatus: 499,
              userId: user.id,
              storyId: input.storyId,
              provider: provider.provider,
              error,
              details: { stage: input.stage, characters, elapsedMs: Date.now() - startedAt },
            })
            write({ type: 'error', code: 'GENERATION_CONNECTION_INTERRUPTED', message: 'GENERATION_CONNECTION_INTERRUPTED' })
          } else if (idleTimedOut || deadline.aborted) {
            const outcome = idleTimedOut ? 'idle_timeout' : 'timeout'
            diagnostics.modelEnd(outcome)
            await settle(outcome)
            await logAppError({
              requestId: input.requestId,
              source: 'stage_stream',
              route: '/api/generate/stage',
              level: 'error',
              errorCode: 'GENERATION_TIMEOUT',
              httpStatus: 408,
              userId: user.id,
              storyId: input.storyId,
              provider: provider.provider,
              error,
              details: { stage: input.stage, outcome, characters, elapsedMs: Date.now() - startedAt },
            })
            write({ type: 'error', code: 'GENERATION_TIMEOUT', message: 'GENERATION_TIMEOUT' })
          } else {
            const classified = classifyAiProviderError(error, { fallbackCode: 'PROVIDER_UNAVAILABLE' })
            const outcome = safeOutcome(classified.code.toLowerCase())
            diagnostics.modelEnd(outcome)
            await settle(outcome)
            console.error('[ai.stage.stream]', { requestId: input.requestId, stage: input.stage, provider: provider.provider, upstreamStatus: classified.upstreamStatus, characters, elapsedMs: Date.now() - startedAt, error: error instanceof Error ? error.message : 'unknown' })
            await logAppError({
              requestId: input.requestId,
              source: 'stage_stream',
              route: '/api/generate/stage',
              level: 'error',
              errorCode: classified.code,
              httpStatus: classified.status,
              userId: user.id,
              storyId: input.storyId,
              provider: provider.provider,
              upstreamStatus: classified.upstreamStatus,
              error,
              details: { stage: input.stage, characters, elapsedMs: Date.now() - startedAt },
            })
            write({ type: 'error', code: classified.code, message: classified.code })
          }
        } finally {
          if (idleTimer !== undefined) clearTimeout(idleTimer)
          releaseSlot?.(); releaseSlot = undefined
          try { controller.close() } catch { /* The reader disconnected. */ }
        }
      },
    }), {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
        'X-Request-Id': input.requestId,
      },
    })
  } catch (error) {
    if (error instanceof AiThrottleTimeoutError) {
      await settle('throttle_queue_timeout')
      console.warn('[ai.stage.throttle]', { requestId: input.requestId, error: error.message })
      return reject('SERVER_BUSY', 503, { retryable: true, cause: error })
    }
    if (signal.aborted) {
      await settle(interrupted())
      return reject(request.signal.aborted ? 'GENERATION_CONNECTION_INTERRUPTED' : 'GENERATION_TIMEOUT', 408, { retryable: true, cause: error })
    }
    const classified = classifyAiProviderError(error, { fallbackCode: 'GENERATION_SETUP_FAILED', fallbackStatus: 500 })
    await settle(safeOutcome(classified.code.toLowerCase()))
    console.error('[ai.stage.setup]', { requestId: input.requestId, stage: input.stage, code: classified.code, error: error instanceof Error ? error.message : 'unknown' })
    return reject(classified.code, classified.status, {
      retryable: classified.retryable,
      cause: error,
      provider: provider.provider,
      upstreamStatus: classified.upstreamStatus,
      details: { stage: input.stage },
    })
  }
}
