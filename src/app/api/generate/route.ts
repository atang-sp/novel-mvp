import { applyRetiredPlanDirections, planAtBreakpoint } from '@/lib/scoped-chapter-plan'
import { activeBreakpointDirections, finishContinuation, formatWritingDirections, instructionStateSchema, requestsChapterPlanChange } from '@/lib/chapter-instructions'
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
import { SerialStateSchema, formatChapterPlanForWriting, isPresetChapterPlan } from '@/lib/serial-continuity'
import { advancedStoryInstruction, advancedWritingSystem, buildAdvancedWritingPrompt, isAdvancedStory, localizedAdvancedTask } from '@/lib/prompts/advanced'
import { analyzeDisciplineContext } from '@/lib/prompts/shared'
import { checkChapterPlanLimit, ensureChapterPlan } from '@/lib/chapter-planning'
import { formatHandoffSearchText, formatWritingMemory, resolveEstablishedPov, writingMemory, writingOutline } from '@/lib/memory-context'
import { factSelectionSchema } from '@/lib/generation-writing-context'
import { formatWritingReferences, withoutReferencedFacts, writingContextForSnapshot, writingReferenceCatalog, writingReferencesForRequest } from '@/lib/writing-references'
import { chapterContextWindow, chapterEnding, chapterHandoffPrompt } from '@/lib/chapter-handoff'
import { generationPromptReference, promptRequestIdsSchema, promptSnapshotUnavailable } from '@/lib/generation-prompt'
import { finalizeGenerationPromptScope, recordGenerationPrompt } from '@/lib/record-generation-prompt'
import { sameChapterContinuationTask } from '@/lib/chapter-boundary'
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

const requestSchema = z.object({
  requestId: z.string().uuid(), storyId: z.string().uuid(),
  ...generationPromptReference,
  instruction: z.string().trim().max(4000),
  isDefaultInstruction: z.boolean().default(false),
  supplementalInstruction: z.string().trim().max(4000).optional(),
  promptRequestIds: promptRequestIdsSchema.optional(),
  referenceIds: factSelectionSchema.optional(),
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
    return '\n\n[Continuity Handoff Note] Carry forward established locations, possessions, character conditions and unfinished business. For a jump in time or place, signal the shift and account for changes relevant to the scene.'
  }
  if (locale === 'zh-TW') {
    return '\n\n[前情銜接提醒] 承接已確立的地點、物品歸屬、人物處境與待辦事項。遇到時空跳轉時，標明轉場並交代與場景相關的變化。'
  }
  if (locale === 'ja') {
    return '\n\n[直前の章からの引き継ぎ注意] 確立された場所、所持品、人物の状況、未完了の事柄を引き継いでください。時間や場所が変わる場合は、切り替わりを示し、場面に関わる変化を伝えてください。'
  }
  return '\n\n[前情衔接提醒] 承接已确立的地点、物品归属、人物处境和待办事项。遇到时空跳转时，标明转场并交代与场景相关的变化。'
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
  const deadlineMs = startedAt + (maxDuration - 10) * 1000
  // Count planning and queue time against the same deadline and leave time to settle credits.
  const deadline = AbortSignal.timeout((maxDuration - 10) * 1000)
  const signal = AbortSignal.any([request.signal, deadline])
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    const requestId = z.string().uuid().safeParse(request.headers.get('X-Generation-Request-Id')).data
    if (authError) {
      await logAppError({ requestId, source: 'generate_auth', route: '/api/generate', level: 'warn', errorCode: 'UNAUTHORIZED', httpStatus: 401, error: authError })
    }
    return unassociatedGenerationRejection(requestId, 'UNAUTHORIZED', 401)
  }
  const raw = await request.json().catch(() => null)
  const identity = requestIdentity.safeParse(raw)
  const requestId = z.string().uuid().safeParse(raw?.requestId).data
  if (!identity.success) {
    return unassociatedGenerationRejection(requestId, 'INVALID_REQUEST', 400, { route: '/api/generate', userId: user.id })
  }
  const parsed = requestSchema.safeParse(raw)
  const { storyId } = identity.data
  const { data: story, error: storyError } = await supabase.from('stories').select('id, premise, long_term_outline, settings, last_memory_sequence, last_allocated_sequence, review_preferences, chapter_visibility_revision, memory_rebuild_from').eq('id', storyId).eq('user_id', user.id).single()
  if (storyError && storyError.code !== 'PGRST116') {
    return unassociatedGenerationRejection(requestId, 'CONTINUITY_CONTEXT_UNAVAILABLE', 503, { route: '/api/generate', userId: user.id, storyId, error: storyError })
  }
  if (!story) {
    return unassociatedGenerationRejection(requestId, 'STORY_NOT_FOUND', 404, { route: '/api/generate', userId: user.id, storyId })
  }
  const diagnostics = generationDiagnostics({ ...identity.data, userId: user.id }, parsed.success && parsed.data.variant ? 'candidate' : parsed.success && (parsed.data.continuation?.trim() || parsed.data.previousRequestId) ? 'continuation' : 'chapter', startedAt)
  const { reject } = diagnostics
  if (!parsed.success) return reject('INVALID_REQUEST', 400, { details: { issues: parsed.error.issues.slice(0, 5) } })
  const input = parsed.data
  const existingLength = input.continuation?.length ?? 0
  if (existingLength >= MAX_CHAPTER_LENGTH) return reject(chapterLengthLimit, 409)
  const tailGap = story.chapter_visibility_revision > 0 && story.last_allocated_sequence > story.last_memory_sequence
  const segments = supabase.from('story_segments')
  const latestChapter = tailGap ? segments.select('sequence, content') : segments.select('sequence')
  const [{ data: latestSegment, error: segmentsError }, { data: loreCards, error: loreError }] = await Promise.all([
    latestChapter.eq('story_id', storyId).order('sequence', { ascending: false }).limit(1),
    supabase.from('lore_cards').select('id, name, aliases, category, content, entity_state, pinned, archived').eq('story_id', storyId),
  ])
  if (segmentsError || loreError) {
    return reject('CONTINUITY_CONTEXT_UNAVAILABLE', 503, { retryable: true, cause: segmentsError || loreError })
  }
  if ([...(story.premise || '')].length > 40000) return reject('PREMISE_TOO_LONG', 409)

  const priorEnding = tailGap && latestSegment?.[0] && 'content' in latestSegment[0]
    ? chapterEnding(latestSegment[0].content) : ''
  const settings = (story.settings || {}) as Record<string, unknown>
  const initialState = SerialStateSchema.safeParse(settings.serialState)
  const latestRetained = latestSegment?.[0]?.sequence || 0
  if (!initialState.success || story.memory_rebuild_from != null || story.last_memory_sequence !== latestRetained ||
    input.sequence !== (story.last_allocated_sequence ?? latestRetained) + 1) {
    return reject('CONTINUITY_CONTEXT_PENDING', 409, {
      details: {
        serialValid: initialState.success,
        rebuilding: story.memory_rebuild_from != null,
        lastMemory: story.last_memory_sequence,
        latestRetained,
        expectedSequence: (story.last_allocated_sequence ?? latestRetained) + 1,
        requestedSequence: input.sequence,
      },
    })
  }

  if (!input.instruction && (!input.isDefaultInstruction || !isAdvancedStory(settings))) {
    return reject('INVALID_REQUEST', 400)
  }

  const reviewPreferences = (story.review_preferences || '').trim()
  const hasProse = Boolean(input.continuation?.trim())
  const latestDirection = input.supplementalInstruction || ''
  const baseInstructionState = input.clearChapterGoal
    ? { ...input.instructionState, chapterGoalCleared: true as const }
    : input.instructionState
  const instructionState = latestDirection
    ? finishContinuation(baseInstructionState)
    : baseInstructionState
  const hasExplicitInstruction = Boolean(latestDirection || instructionState?.continuationThroughEnd?.length ||
    instructionState?.unfinishedContinuation || (!input.isDefaultInstruction && input.instruction))
  const needsCarefulReasoning = Boolean(
    latestDirection || instructionState?.continuationThroughEnd?.length || instructionState?.unfinishedContinuation ||
    (hasExplicitInstruction && /不要|不得|禁止|排除|只写|转向|改|暂不|跳过|取消|免去|不写|except|never|must not|skip|cancel/i.test(latestDirection || input.instruction)),
  )

  let provider: Awaited<ReturnType<typeof getAiModel>>
  let admin: ReturnType<typeof getSupabaseAdmin>
  try {
    provider = await getAiModel(needsCarefulReasoning ? { reasoning: 'low' } : undefined)
    admin = getSupabaseAdmin()
  }
  catch (error) {
    console.error('[ai.config]', error instanceof Error ? error.message : 'unknown configuration error')
    const classified = classifyAiProviderError(error, { fallbackCode: 'SERVER_BUSY' })
    return reject(classified.code === 'AI_NOT_CONFIGURED' ? 'SERVER_BUSY' : classified.code, 503, { retryable: true, cause: error })
  }

  const reservation = input.reservationId
    ? await supabase.rpc('consume_reserved_generation', { p_request_id: input.requestId, p_batch_id: input.reservationId, p_story_id: input.storyId, p_kind: input.variant! })
    : await supabase.rpc('reserve_generation', { p_request_id: input.requestId, p_story_id: input.storyId, p_kind: 'chapter' })
  if (reservation.error) {
    const [code, status] = reservationRejection(reservation.error.message)
    return reject(code, status, { cause: reservation.error, details: { rpcMessage: reservation.error.message } })
  }
  const priorStatus = input.reservationId ? reservation.data : reservation.data?.[0]?.request_status
  if (!priorStatus) return reject('GENERATION_STATUS_UNAVAILABLE', 503, { retryable: true })
  if (priorStatus !== 'reserved') return reject('REQUEST_ALREADY_PROCESSED', 409, { status: priorStatus })
  const { data: runningState, error: runningError } = await admin.rpc('mark_generation_running', { p_request_id: input.requestId })
  if (runningError || !runningState || runningState === 'missing') {
    return reject('GENERATION_STATUS_UNAVAILABLE', 503, { retryable: true, cause: runningError })
  }
  if (runningState !== 'claimed') return reject('REQUEST_ALREADY_RUNNING', 409, { status: runningState })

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
        await diagnostics.settle(admin, hasText, reason)
      } finally {
        await diagnostics.flush()
      }
    })()
  }
  const interrupted = () => request.signal.aborted ? 'aborted' : 'timeout'

  try {
    // A withdrawal can finish while the request is waiting to reserve credits.
    // Compare the revision again once the reservation excludes visibility changes.
    if (story.chapter_visibility_revision != null) {
      const current = await supabase.from('stories').select('chapter_visibility_revision').eq('id', storyId).single()
      if (current.error || current.data?.chapter_visibility_revision !== story.chapter_visibility_revision) {
        await settle('chapter_visibility_changed')
        return reject('CONTINUITY_CONTEXT_PENDING', 409, { cause: current.error })
      }
    }

    const { promptRequestIds } = input
    const existingPlan = initialState.data.chapterPlans.find(plan => plan.chapter === input.sequence)
    let resumedReferences: string[] | undefined
    let inheritedPlan: ReturnType<typeof planAtBreakpoint>
    let background: string
    let activeDirections = ''
    let planDirections = ''
    let planSources: Parameters<typeof formatWritingDirections>[0] = []
    let referenceDirections: { key: string; text: string }[] = []
    let effectiveOriginalGoal = ''
    try {
      const { sources, writingContexts } = await resolveChapterInstructions(admin, {
        storyId: input.storyId, chapterId: input.draftId, sequence: input.sequence, settings, premise: story.premise || '',
        prompt: input.legacyInstruction ?? (input.isDefaultInstruction || latestDirection ? '' : input.instruction), content: input.continuation || '',
        prompt_request_ids: promptRequestIds, instruction_state: instructionState,
        preferences: reviewPreferences, memoryRevision: story.chapter_visibility_revision,
      })
      inheritedPlan = planAtBreakpoint(writingContexts, instructionState, existingLength, existingPlan)
      if (!latestDirection) resumedReferences = writingContexts.find(context =>
        context.requestId === instructionState?.unfinishedContinuation)?.manualReferenceIds
      background = sources.find(source => source.key === 'premise')?.text || ''
      const chapterGoal = sources.find(source => source.kind === 'chapter')
      effectiveOriginalGoal = chapterGoal?.text.trim() || ''
      const activeSources = activeBreakpointDirections(sources, {
        hasProse,
        existingLength,
        currentRequestId: input.requestId,
        originalChapterGoal: effectiveOriginalGoal,
      })
      planSources = applyRetiredPlanDirections([...(chapterGoal ? [chapterGoal] : []), ...activeSources],
        inheritedPlan?.planChanges?.retiredDirections)
      referenceDirections = [...(latestDirection ? [{ key: input.requestId, text: latestDirection }] : []), ...planSources]
      planDirections = formatWritingDirections(planSources, { mode: hasProse ? 'continuation' : 'chapter' })
    } catch (error) {
      await settle(promptSnapshotUnavailable)
      return reject(promptSnapshotUnavailable, 503, { retryable: true, cause: error })
    }
    const authorInstruction = advancedStoryInstruction(settings, story.premise || '')
    const missingPlan = !existingPlan && !inheritedPlan
    const chapterLength = chapterLengths[input.length]
    const lengthRange = chapterLength.range
    const redirect = Boolean(input.refreshPlan || requestsChapterPlanChange(latestDirection) || instructionState?.planRefreshPending)
    const scopedRefresh = hasProse && redirect && Boolean(latestDirection)
    const refreshPlan = Boolean(redirect ||
      (!input.reservationId && (!inheritedPlan && isPresetChapterPlan(existingPlan) || (hasExplicitInstruction && !hasProse && !input.previousRequestId))))
    let selectedContext: Awaited<ReturnType<typeof writingReferencesForRequest>>
    try {
      const catalog = writingReferenceCatalog(initialState.data, input.sequence, loreCards || [])
      selectedContext = await writingReferencesForRequest(supabase, input.storyId, catalog,
        referenceDirections, input.referenceIds?.length ? input.referenceIds : resumedReferences,
        latestDirection ? input.requestId : instructionState?.unfinishedContinuation ?? 'chapter')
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
        ? { ok: true, state: initialState.data }
        : await ensureChapterPlan({
            admin, storyId: input.storyId, userId: user.id, sequence: input.sequence,
            directions: planDirections, latestDirection,
            existingProse: (refreshPlan || instructionState?.splitFromChapterId || missingPlan) ? input.continuation : undefined,
            refresh: refreshPlan, scopedRefresh, continuationPlan: inheritedPlan?.plan, referencePrompt, references,
            inheritedPlanChanges: inheritedPlan?.planChanges, directionSources: planSources,
            reviewPreferences,
            premise: background, outline: story.long_term_outline, settings, priorEnding,
            lengthRange, loreCards: loreCards || [], signal,
          })
    } catch (error) {
      ensuredPlan = { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
      console.error('[chapter.plan.unexpected]', { requestId: input.requestId, storyId: input.storyId, error: error instanceof Error ? error.message : 'unknown' })
    }
    if (!ensuredPlan.ok) {
      const code = request.signal.aborted ? 'GENERATION_CONNECTION_INTERRUPTED' : deadline.aborted ? 'GENERATION_TIMEOUT' : ensuredPlan.error
      const status = code === 'CONTINUITY_CONTEXT_PENDING' ? 409
        : code === 'GENERATION_TIMEOUT' || code === 'GENERATION_CONNECTION_INTERRUPTED' ? 408 : 503
      await settle(code)
      return reject(code, status, { retryable: status >= 500 || status === 408 })
    }
    const serialState = SerialStateSchema.safeParse(ensuredPlan.state)
    if (!serialState.success) {
      await settle('chapter_plan_invalid')
      return reject('CHAPTER_PLAN_UNAVAILABLE', 503, { retryable: true, cause: serialState.error })
    }
    const locale = (settings.language as string) || 'zh'
    const currentSources = applyRetiredPlanDirections(planSources, ensuredPlan.planChanges?.retiredDirections)
    effectiveOriginalGoal = currentSources.find(source => source.kind === 'chapter')?.text.trim() || ''
    activeDirections = formatWritingDirections(currentSources.filter(source => source.kind !== 'chapter'),
      { mode: hasProse ? 'continuation' : 'chapter', locale })
    const prompts = getPromptProvider(locale)
    const tagIds = Array.isArray(settings.tagIds) ? settings.tagIds.filter((id): id is string => typeof id === 'string') : []
    const elementIds = Array.isArray(settings.elementIds) ? settings.elementIds.filter((id): id is string => typeof id === 'string') : []
    const discipline = analyzeDisciplineContext({
      creationMode: typeof settings.creationMode === 'string' ? settings.creationMode : undefined,
      styleId: typeof settings.styleId === 'string' ? settings.styleId : undefined,
      tagIds,
      elementIds,
      background,
      notes: typeof settings.notes === 'string' ? settings.notes : undefined,
      reviewPreferences,
      chapterGoal: effectiveOriginalGoal,
      activeDirections,
      latestDirection,
      authorInstruction,
      sequence: input.sequence,
    })
    const baseSystem = authorInstruction === undefined
      ? prompts.getSystemPrompt({ suppressDefaultTrope: discipline.suppressDisciplineGuidance })
      : advancedWritingSystem(locale, { suppressDefaultTrope: discipline.suppressDisciplineGuidance })
    const continuationTask = hasProse ? sameChapterContinuationTask(input.sequence, locale) : ''
    const system = [
      baseSystem,
      continuationTask,
      latestDirection ? localizedContinuationPriorityNote(locale) : '',
    ].filter(Boolean).join('\n')

    const focusText = [latestDirection, activeDirections, effectiveOriginalGoal].filter(Boolean).join('\n')
    const sceneFocus = [latestDirection || effectiveOriginalGoal, activeDirections, input.continuation?.slice(-1500)].filter(Boolean).join('\n')
    const memory = writingMemory(withoutReferencedFacts(serialState.data, references), input.sequence, sceneFocus, authorInstruction !== undefined)
    const establishedPov = resolveEstablishedPov({
      state: serialState.data,
      advanced: authorInstruction !== undefined,
      brief: authorInstruction,
      directions: [latestDirection, activeDirections, effectiveOriginalGoal],
      existingProse: input.continuation,
    })
    const formattedMemory = formatWritingMemory(memory, locale, { establishedPov })
    const handoffSearchText = formatHandoffSearchText(memory)
    const priorText = [
      referencePrompt,
      formattedMemory,
      priorEnding && chapterHandoffPrompt(priorEnding),
      !hasProse && memory.handoff ? localizedHandoffReminder(locale).trim() : '',
    ].filter(Boolean).join('\n\n')
    const existingProseText = hasProse ? chapterContextWindow(input.continuation, { locale, focusText }) : ''

    const continuationPlan = ensuredPlan.continuationPlan ?? inheritedPlan?.plan
    const currentPlan = continuationPlan ?? serialState.data.chapterPlans.find(plan => plan.chapter === input.sequence)
    const planOverriddenByLatest = Boolean(hasProse && latestDirection && !continuationPlan && currentPlan)
    const planSearchText = currentPlan
      ? `${currentPlan.objective}\n${currentPlan.beats.join('\n')}\n${currentPlan.requiredPayoffs.join('\n')}`
      : ''
    const searchText = [
      authorInstruction ?? '',
      background,
      reviewPreferences,
      hasExplicitInstruction ? '' : planSearchText,
      sceneFocus,
      input.continuation,
      handoffSearchText,
    ].filter(Boolean).join('\n').toLowerCase()
    const loreText = activeLorePrompt(loreCards || [], searchText, card =>
      `${card.pinned && authorInstruction === undefined ? `${formatPinnedLorePrefix(card.category, card.name, locale)}\n` : ''}${prompts.formatLoreCard(card.name, card.category, card.content, card.entity_state, card.aliases)}`,
    undefined, sceneFocus)

    const variantInstruction = prompts.getVariantInstruction(input.variant)
    const outline = writingOutline(settings, story.long_term_outline, locale)
    const chapterPlanText = authorInstruction === undefined
      ? formatChapterPlanForWriting(serialState.data, input.sequence, {
          isWeakReference: hasExplicitInstruction,
          overriddenByLatest: planOverriddenByLatest,
          continuationPlan,
          locale,
        })
      : ''

    const prompt = (
      authorInstruction !== undefined
        ? buildAdvancedWritingPrompt({
            locale,
            authorInstruction: input.sequence === 1 ? authorInstruction : (background || authorInstruction),
            continuity: priorText,
            outline,
            lore: loreText,
            reviewPreferences,
            existingProse: existingProseText || undefined,
            chapterInstruction: effectiveOriginalGoal || undefined,
            activeDirections,
            continuationInstruction: latestDirection || undefined,
            variantInstruction,
            task: localizedAdvancedTask({
              locale,
              sequence: input.sequence,
              hasProse,
              continuationTask,
              lengthRange,
            }),
          })
        : hasProse
          ? prompts.buildContinuationPrompt
            ? prompts.buildContinuationPrompt({
                premise: background,
                longTermOutline: outline,
                chapterPlanText,
                planOverriddenByLatest,
                loreText,
                priorText,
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
                  premise: background,
                  longTermOutline: outline,
                  chapterPlanText,
                  loreText,
                  priorText,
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
                premise: background,
                longTermOutline: outline,
                chapterPlanText,
                loreText,
                priorText,
                reviewPreferences,
                instruction: latestDirection || effectiveOriginalGoal,
                variantInstruction,
                sequence: input.sequence,
                lengthRange,
                storyLength: (settings.storyLength as 'long' | 'short') || 'long',
                hasExplicitInstruction,
              }),
              activeDirections,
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

    const continuing = Boolean(input.continuation?.trim() || input.previousRequestId)
    const recorded = await recordGenerationPrompt(admin, {
      ...input,
      sequence: input.sequence,
      mode: input.variant ? 'candidate' : continuing ? 'continuation' : 'chapter',
      model: provider.modelName,
      instruction: continuing ? input.legacyInstruction ?? input.instruction : input.instruction,
      chapterInstruction: input.legacyInstruction ?? (input.isDefaultInstruction ? undefined : input.instruction),
      scopeStart: existingLength,
      isDefault: input.isDefaultInstruction,
      historyIncomplete: continuing && !input.previousRequestId,
      writingContext: ensuredPlan.continuationPlan || references.length
        ? { ...writingContextForSnapshot(selectedContext), continuationPlan: ensuredPlan.continuationPlan, planChanges: ensuredPlan.planChanges } : undefined,
      system, prompt,
    })
    if (!recorded) {
      await settle(promptSnapshotUnavailable)
      return reject(promptSnapshotUnavailable, 503, { retryable: true })
    }
    signal.throwIfAborted()

    const modelAbort = new AbortController()
    const idleAbort = new AbortController()
    const result = streamText({
      model: provider.model, system, prompt,
      temperature: input.temperature ?? DEFAULT_GENERATION_TEMPERATURE, headers: { 'x-opencode-session': `novel-mvp-story-${story.id}` },
      abortSignal: AbortSignal.any([signal, modelAbort.signal, idleAbort.signal]),
      maxOutputTokens: chapterLength.tokens,
      maxRetries: 1,
      onError: () => { /* Stream errors are handled and logged while consuming the result. */ },
    })

    async function* settledStream() {
      let reason = 'stream_incomplete'
      let lengthLimitReached = false
      let idleTimedOut = false
      let finishReason: string | undefined
      let idleTimer: ReturnType<typeof setTimeout> | undefined
      const resetIdle = () => {
        if (idleTimer !== undefined) clearTimeout(idleTimer)
        idleTimer = setTimeout(() => {
          idleTimedOut = true
          idleAbort.abort(new DOMException('Generation stream stalled', 'TimeoutError'))
        }, STREAM_IDLE_MS)
        if (typeof idleTimer === 'object' && 'unref' in idleTimer) idleTimer.unref()
      }
      resetIdle()

      try {
        for await (const part of result.fullStream) {
          if (part.type === 'text-delta' || part.type === 'reasoning-delta' || part.type === 'text-start' || part.type === 'start-step') {
            resetIdle()
          }
          if (part.type === 'text-delta') {
            const text = chapterTextWithinLimit(part.text, MAX_CHAPTER_LENGTH - existingLength - characters)
            characters += text.length
            if (!hasText && text.trim()) {
              hasText = true
              diagnostics.firstProse()
              void Promise.resolve(admin.rpc('mark_generation_output', { p_request_id: input.requestId }))
                .then(({ error }) => { if (error) throw error })
                .catch(err => {
                  console.error('[credits.output-marker.failed]', { requestId: input.requestId })
                  void logAppError({
                    requestId: input.requestId,
                    source: 'credits_output_marker',
                    route: '/api/generate',
                    level: 'error',
                    errorCode: 'OUTPUT_MARKER_FAILED',
                    userId: user?.id,
                    storyId,
                    error: err,
                  })
                })
            }
            if (text) yield { ...part, text }
            if (text.length < part.text.length) {
              lengthLimitReached = true
              reason = chapterLengthLimit
              modelAbort.abort()
              throw new GenerationMessage(chapterLengthLimit)
            }
          } else if (part.type === 'error') {
            throw part.error || new Error('Provider stream failed')
          } else {
            if (part.type === 'abort') {
              if (lengthLimitReached) {
                reason = chapterLengthLimit
                throw new GenerationMessage(chapterLengthLimit)
              }
              if (idleTimedOut || deadline.aborted) {
                reason = idleTimedOut ? 'idle_timeout' : 'timeout'
                throw new GenerationMessage('GENERATION_TIMEOUT')
              }
              reason = interrupted()
              throw new GenerationMessage(reason === 'timeout' ? 'GENERATION_TIMEOUT' : 'GENERATION_CONNECTION_INTERRUPTED')
            }
            if (part.type === 'finish') {
              finishReason = part.finishReason
              reason = `finish:${part.finishReason}`
              console.info('[ai.generate.finish]', { requestId: input.requestId, provider: provider.provider, finishReason: part.finishReason, characters, elapsedMs: Date.now() - startedAt, usage: part.totalUsage })
            }
            yield part
          }
        }
        if (!hasText || finishReason !== 'stop') {
          const outcomeCode = !hasText ? 'GENERATION_NO_PROSE' : finishReason === 'length' ? 'GENERATION_OUTPUT_LIMIT' : 'GENERATION_INCOMPLETE'
          await logAppError({
            requestId: input.requestId,
            source: 'generate_stream',
            route: '/api/generate',
            level: 'warn',
            errorCode: outcomeCode,
            httpStatus: 200,
            userId: user?.id,
            storyId,
            provider: provider.provider,
            details: { finishReason: finishReason ?? null, characters, elapsedMs: Date.now() - startedAt, sequence: input.sequence },
          })
        }
      } catch (error) {
        if (lengthLimitReached || reason === chapterLengthLimit) {
          reason = chapterLengthLimit
          throw error instanceof GenerationMessage ? error : new GenerationMessage(chapterLengthLimit)
        }
        if (idleTimedOut || deadline.aborted) {
          reason = idleTimedOut ? 'idle_timeout' : 'timeout'
          await logAppError({
            requestId: input.requestId,
            source: 'generate_stream',
            route: '/api/generate',
            level: 'error',
            errorCode: 'GENERATION_TIMEOUT',
            httpStatus: 408,
            userId: user?.id,
            storyId,
            provider: provider.provider,
            error,
            details: { reason, characters, elapsedMs: Date.now() - startedAt, sequence: input.sequence },
          })
          throw new GenerationMessage('GENERATION_TIMEOUT')
        }
        if (request.signal.aborted) {
          reason = 'aborted'
          await logAppError({
            requestId: input.requestId,
            source: 'generate_stream',
            route: '/api/generate',
            level: 'warn',
            errorCode: 'GENERATION_CONNECTION_INTERRUPTED',
            httpStatus: 499,
            userId: user?.id,
            storyId,
            provider: provider.provider,
            error,
            details: { reason, characters, elapsedMs: Date.now() - startedAt, sequence: input.sequence },
          })
          throw new GenerationMessage('GENERATION_CONNECTION_INTERRUPTED')
        }
        const classified = classifyAiProviderError(error, { fallbackCode: 'PROVIDER_UNAVAILABLE' })
        reason = safeOutcome(classified.code.toLowerCase())
        console.error('[ai.generate.error]', { requestId: input.requestId, provider: provider.provider, reason, upstreamStatus: classified.upstreamStatus, characters, elapsedMs: Date.now() - startedAt, error: error instanceof Error ? error.message : 'unknown' })
        await logAppError({
          requestId: input.requestId,
          source: 'generate_stream',
          route: '/api/generate',
          level: 'error',
          errorCode: classified.code,
          httpStatus: classified.status,
          userId: user?.id,
          storyId,
          provider: provider.provider,
          upstreamStatus: classified.upstreamStatus,
          error,
          details: { reason, characters, elapsedMs: Date.now() - startedAt, sequence: input.sequence },
        })
        throw new GenerationMessage(classified.code)
      } finally {
        if (idleTimer !== undefined) clearTimeout(idleTimer)
        if (reason === 'stream_incomplete' && signal.aborted) reason = interrupted()
        if (reason === 'aborted' || reason === 'timeout' || reason === 'idle_timeout') {
          console.info('[ai.generate.interrupted]', { requestId: input.requestId, provider: provider.provider, reason, characters, elapsedMs: Date.now() - startedAt })
        }
        diagnostics.modelEnd(safeOutcome(reason))
        await settle(reason)
      }
    }
    return chapterStreamResponse(settledStream(), { requestId: input.requestId })
  } catch (error) {
    if (error instanceof AiThrottleTimeoutError) {
      await settle('throttle_queue_timeout')
      console.warn('[ai.generate.throttle]', { requestId: input.requestId, error: error.message })
      return reject('SERVER_BUSY', 503, { retryable: true, cause: error })
    }
    if (signal.aborted) {
      await settle(interrupted())
      return reject(request.signal.aborted ? 'GENERATION_CONNECTION_INTERRUPTED' : 'GENERATION_TIMEOUT', 408, { retryable: true, cause: error })
    }
    const classified = classifyAiProviderError(error, { fallbackCode: 'GENERATION_SETUP_FAILED', fallbackStatus: 500 })
    await settle(safeOutcome(classified.code.toLowerCase()))
    console.error('[ai.generate.setup]', { requestId: input.requestId, code: classified.code, error: error instanceof Error ? error.message : 'unknown' })
    return reject(classified.code, classified.status, {
      retryable: classified.retryable,
      cause: error,
      provider: provider.provider,
      upstreamStatus: classified.upstreamStatus,
    })
  }
}
