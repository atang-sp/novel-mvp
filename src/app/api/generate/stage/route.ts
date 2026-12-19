import { generationTiming } from '@/lib/generation-timing'
import { classifyAiProviderError } from '@/lib/app-error-log'
import { GenerationMessage, streamFinishErrorCode } from '@/lib/chapter-stream'
import { applyRetiredPlanDirections, planAtBreakpoint } from '@/lib/scoped-chapter-plan'
import { resolveChapterInstructions } from '@/lib/resolve-chapter-instructions'
import { activeBreakpointDirections, finishContinuation, formatWritingDirections, instructionStateSchema, needsCarefulReasoning, requestsChapterPlanChange } from '@/lib/chapter-instructions'
import { reasoningFallback } from '@/lib/reasoning-fallback'
import { streamText } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { checkAiAccess } from '@/lib/ai-access'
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
import { recordGenerationPrompt } from '@/lib/record-generation-prompt'
import { MAX_CHAPTER_LENGTH, chapterLengthLimit } from '@/lib/chapter-limits'
import { outputTokenBudget, stageLengthTarget } from '@/lib/chapter-lengths'
import { formatWritingMemory, resolveEstablishedPov, writingMemory, writingOutline } from '@/lib/memory-context'
import { factSelectionSchema } from '@/lib/generation-writing-context'
import { formatWritingReferences, withoutReferencedFacts, writingContextForSnapshot, writingReferenceCatalog, writingReferencesForRequest } from '@/lib/writing-references'
import { chapterGenerationRun, generationInterruption } from '@/lib/chapter-generation-run'
import { createLeadingChapterHeaderFilter } from '@/lib/prose-filter'
import { generationCancelled } from '@/lib/generation-cancellation'
import { generationDiagnostics, reservationRejection, unassociatedGenerationRejection } from '@/lib/generation-diagnostics'

const requestIdentity = z.object({ requestId: z.string().uuid(), storyId: z.string().uuid() })

export const maxDuration = 240
export const runtime = 'nodejs'

const schema = z.object({
  refill: z.never().optional(),
  requestId: z.string().uuid(),
  storyId: z.string().uuid(),
  ...generationPromptReference,
  recovery: z.object({
    revision: z.number().int().nonnegative(), throughEnd: z.boolean().optional(),
    next: z.union([z.literal(2), z.literal(3)]).optional(), baseState: instructionStateSchema.nullish(),
  }).optional(),
  instruction: z.string().trim().max(4000).optional(),
  supplementalInstruction: z.string().trim().max(4000).optional(),
  length: z.enum(['initial', 'serial', 'standard', 'short']).optional(),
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
  const timing = generationTiming()
  const startedAt = Date.now()
  const deadline = AbortSignal.timeout((maxDuration - 15) * 1000)
  const baseSignal = AbortSignal.any([deadline, request.signal])
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  timing.mark('auth')
  if (authError || !user) {
    const requestId = z.string().uuid().safeParse(request.headers.get('X-Generation-Request-Id')).data
    const accessStage = !authError || authError.name === 'AuthSessionMissingError' ? 'session_missing' : 'session_check'
    return unassociatedGenerationRejection(requestId, 'UNAUTHORIZED', 401, { route: '/api/generate/stage', accessStage })
  }
  const raw = await request.json().catch(() => null)
  const identity = requestIdentity.safeParse(raw)
  const requestId = z.string().uuid().safeParse(raw?.requestId).data
  // Authenticated, owner-filtered read. No reservation or model work until both gates pass.
  timing.mark('accessStart')
  const [access, owned] = await Promise.all([
    timing.measure('accessMs', checkAiAccess(user.id, 'generate')),
    identity.success ? timing.measure('storyMs', supabase.from('stories')
      .select('id, premise, settings, last_memory_sequence, last_allocated_sequence, review_preferences, long_term_outline, chapter_visibility_revision, memory_rebuild_from').eq('id', identity.data.storyId).eq('user_id', user.id).single()) : null,
  ])
  if (!access.ok) {
    const accessRequestId = z.string().uuid().safeParse(request.headers.get('X-Generation-Request-Id')).data
    return unassociatedGenerationRejection(accessRequestId, access.error, access.status, { route: '/api/generate/stage', userId: user.id, accessStage: access.stage })
  }
  if (!identity.success || !owned) return unassociatedGenerationRejection(requestId, 'INVALID_REQUEST', 400)
  const parsed = schema.safeParse(raw)
  const { storyId } = identity.data
  const { data: story, error: storyError } = owned
  timing.mark('contextStart')
  if (storyError && storyError.code !== 'PGRST116') return unassociatedGenerationRejection(requestId, 'CONTINUITY_CONTEXT_UNAVAILABLE', 503)
  if (!story) return unassociatedGenerationRejection(requestId, 'STORY_NOT_FOUND', 404)
  const diagnostics = generationDiagnostics({ ...identity.data, userId: user.id }, parsed.success ? `stage:${parsed.data.stage}` : 'stage', startedAt, timing)
  const { reject } = diagnostics
  if (!parsed.success) return reject('INVALID_REQUEST', 400)
  const input = parsed.data
  const existingLength = input.context.length + input.partial.length
  if (existingLength >= MAX_CHAPTER_LENGTH) return reject(chapterLengthLimit, 409)
  if ([...(story.premise || '')].length > 40000) return reject('PREMISE_TOO_LONG', 409)

  const effectiveInstructionState = input.supplementalInstruction
    ? finishContinuation(input.instructionState)
    : input.instructionState

  const continuingDirection = input.supplementalInstruction || effectiveInstructionState?.unfinishedContinuation ||
    effectiveInstructionState?.continuationThroughEnd?.length
  const reasoning: 'off' | 'low' = needsCarefulReasoning({
    refreshPlan: input.refreshPlan,
    planRefreshPending: input.instructionState?.planRefreshPending,
    activeDirection: continuingDirection ? input.supplementalInstruction : '',
  }) ? 'low' : 'off'
  const [{ data: existing, error: segmentError }, { data: loreCards, error: loreError }, modelConfig] = await Promise.all([
    supabase.from('story_segments').select('id').eq('story_id', input.storyId).eq('sequence', 1).maybeSingle(),
    supabase.from('lore_cards').select('id, name, aliases, category, content, entity_state, pinned, archived').eq('story_id', input.storyId),
    getAiModel({ purpose: 'generate', ...(reasoning === 'low' ? { reasoning } : {}) }, timing.http('write'))
      .then(provider => ({ provider }), (error: unknown) => ({ error })),
  ])
  if (segmentError) return reject('CONTINUITY_CONTEXT_UNAVAILABLE', 503)
  if (story.memory_rebuild_from != null) return reject('CONTINUITY_CONTEXT_PENDING', 409)
  if (existing || story.last_allocated_sequence > 0) return reject('CHAPTER_ALREADY_SAVED', 409)
  if (loreError) return reject('CONTINUITY_CONTEXT_UNAVAILABLE', 503)

  const settings = (story.settings || {}) as Record<string, unknown>
  const reviewPreferences = (story.review_preferences || '').trim()
  const serialState = SerialStateSchema.safeParse(settings.serialState)
  if (story.last_memory_sequence !== 0) {
    return reject('CONTINUITY_CONTEXT_PENDING', 409)
  }
  if (!serialState.success) return reject('CHAPTER_PLAN_UNAVAILABLE', 503, { retryable: true })

  let provider: Awaited<ReturnType<typeof getAiModel>>
  let admin: ReturnType<typeof getSupabaseAdmin>
  try {
    if ('error' in modelConfig) throw modelConfig.error
    provider = modelConfig.provider
    admin = getSupabaseAdmin()
  }
  catch (error) {
    console.error('[ai.stage.config]', error instanceof Error ? error.message : 'unknown')
    const failure = classifyAiProviderError(error, { fallbackCode: 'SERVER_BUSY' })
    return reject(failure.code, failure.status, { retryable: failure.retryable, cause: error, upstreamStatus: failure.upstreamStatus })
  }

  timing.mark('reserveStart')
  const reservation = await admin.rpc('reserve_cancellable_generation', {
    p_request_id: input.requestId, p_story_id: input.storyId, p_user_id: user.id, p_max_duration: maxDuration,
  })
  if (reservation.error) return reject(...reservationRejection(reservation.error.message))
  if (!reservation.data) return reject('GENERATION_STATUS_UNAVAILABLE', 503)
  if (reservation.data === 'cancelled') return reject(generationCancelled, 409)
  if (reservation.data === 'running') return reject('REQUEST_ALREADY_RUNNING', 409, { status: reservation.data })
  if (reservation.data !== 'claimed') return reject('REQUEST_ALREADY_PROCESSED', 409, { status: reservation.data })
  timing.mark('reserved')
  const run = chapterGenerationRun({ ...input, admin, baseSignal, diagnostics, cancellable: true, existingLength })
  const { signal } = run

  try {
    // The reservation serializes with withdrawals. Check that the context read
    // before the reservation still belongs to the same memory revision.
    if (story.chapter_visibility_revision != null) {
      const current = await supabase.from('stories').select('chapter_visibility_revision').eq('id', storyId).single()
      if (current.error || current.data?.chapter_visibility_revision !== story.chapter_visibility_revision) {
        return run.reject('CONTINUITY_CONTEXT_PENDING', 409)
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
    } catch {
      return run.reject(promptSnapshotUnavailable, 503, { retryable: true })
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
    const stageLength = stageLengthTarget(input.length ?? 'initial', authorInstruction === undefined ? 4 - input.stage : 1, existingLength, input.instruction)
    const redirect = Boolean(input.refreshPlan || requestsChapterPlanChange(input.supplementalInstruction || '') ||
      effectiveInstructionState?.planRefreshPending)
    const scopedRefresh = hasExistingProse && redirect && Boolean(input.supplementalInstruction)
    const refreshPlan = Boolean(redirect || (!inheritedPlan && isPresetChapterPlan(existingPlan)))
    const missingPlan = !existingPlan && !inheritedPlan
    let selectedContext: Awaited<ReturnType<typeof writingReferencesForRequest>>
    try {
      const catalog = writingReferenceCatalog(serialState.data, 1, loreCards || [])
      selectedContext = await writingReferencesForRequest(supabase, input.storyId, catalog,
        referenceDirections, input.referenceIds?.length ? input.referenceIds : resumedReferences,
        input.supplementalInstruction ? input.requestId : effectiveInstructionState?.unfinishedContinuation ?? (chapterGoal ? 'chapter' : 'opening'))
    } catch {
      return run.reject('CONTINUITY_CONTEXT_UNAVAILABLE', 503, { retryable: true })
    }
    const { references } = selectedContext
    const referencePrompt = formatWritingReferences(references)
    const encoder = new TextEncoder()
    const interrupted = () => run.cancelled ? generationCancelled : request.signal.aborted ? 'aborted' : 'timeout'
    const currentSerialState = serialState.data
    const storyRow = story

    return new Response(new ReadableStream({
      async start(controller) {
        let streamOpen = true
        const write = (event: { type: 'delta'; text: string } | { type: 'stage'; stage: 'planning' | 'writing' } | { type: 'finish' } | { type: 'ping' } | { type: 'error'; code: string; message: string }) => {
          if (!streamOpen) return
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
            if (event.type === 'delta') timing.mark('write')
          }
          catch { streamOpen = false /* The reader disconnected; settlement still runs below. */ }
        }
        const keepaliveMs = Number(process.env.STAGE_STREAM_KEEPALIVE_MS) || 8_000
        const keepalive = keepaliveMs > 0 ? setInterval(() => write({ type: 'ping' }), keepaliveMs) : undefined
        if (keepalive && typeof keepalive === 'object' && 'unref' in keepalive) keepalive.unref()

        let finishReason: string | undefined
        let totalUsage: unknown
        let outcome = 'stream_incomplete'
        let maxOutputTokens = 0
        let modelStarted = false
        let modelDetails: Record<string, unknown> = {}
        let usageFn: (last: unknown) => unknown = last => last
        const modelAbort = new AbortController()
        const failureDetails = () => ({
          finishReason: finishReason ?? null,
          model: provider.modelName,
          reasoning,
          maxOutputTokens,
          stage: input.stage,
          ...(totalUsage ? { usage: totalUsage } : {}),
          ...modelDetails,
        })

        try {
          timing.mark('planStart')
          timing.mark(authorInstruction !== undefined ? 'authorPlan' : missingPlan || refreshPlan ? 'generatePlan' : 'reusePlan')
          let ensuredPlan: Awaited<ReturnType<typeof ensureChapterPlan>>
          try {
            if (authorInstruction === undefined && (missingPlan || refreshPlan)) {
              write({ type: 'stage', stage: 'planning' })
              const limit = await checkChapterPlanLimit(admin, user.id)
              if (!limit.ok) {
                throw new GenerationMessage(limit.status === 429 ? 'RATE_LIMITED' : 'RATE_LIMIT_UNAVAILABLE')
              }
            }
            ensuredPlan = authorInstruction !== undefined
              ? { ok: true, state: currentSerialState }
              : await ensureChapterPlan({
                  admin, storyId: input.storyId, userId: user.id, sequence: 1,
                  directions: planDirections, latestDirection: input.supplementalInstruction,
                  existingProse: (input.context + input.partial) || undefined,
                  reviewPreferences,
                  refresh: refreshPlan, scopedRefresh, continuationPlan: inheritedPlan?.plan, referencePrompt, references,
                  inheritedPlanChanges: inheritedPlan?.planChanges, directionSources: planSources,
                  premise: background, outline: storyRow.long_term_outline, settings,
                  lengthRange: stageLength ? `${stageLength.range} 字` : undefined, loreCards: loreCards || [], signal, beforeModel: run.beforeModel, timing,
                })
          } catch (planError) {
            if (planError instanceof GenerationMessage) throw planError
            ensuredPlan = { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' }
          }
          timing.mark('planEnd')
          if (!ensuredPlan.ok) {
            const code = request.signal.aborted ? 'GENERATION_CONNECTION_INTERRUPTED' : deadline.aborted ? 'GENERATION_TIMEOUT' : ensuredPlan.error
            throw new GenerationMessage(code)
          }
          const currentState = SerialStateSchema.safeParse(ensuredPlan.state)
          if (!currentState.success) {
            throw new GenerationMessage('CHAPTER_PLAN_UNAVAILABLE')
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
          const continuationPlan = ensuredPlan.continuationPlan ?? inheritedPlan?.plan
          const plan1 = continuationPlan ?? currentState.data.chapterPlans.find(plan => plan.chapter === 1)
          const focusText = [input.supplementalInstruction, ...remainingDirections.map(source => source.text), instruction].filter(Boolean).join('\n')
          const isAdvanced = authorInstruction !== undefined
          const hasSpLedger =
            (currentState.data.disciplineLog?.length ?? 0) > 0 ||
            (currentState.data.injuries?.some(i => !i.healedBy) ?? false) ||
            (currentState.data.houseRules?.length ?? 0) > 0 ||
            (currentState.data.pendingPunishments?.some(p => !p.resolvedBy) ?? false)
          const includeSpContinuity = !isAdvanced || !discipline.suppressDisciplineGuidance || (discipline.negatesPunishment && hasSpLedger)
          const requestsNonExecutionStructure = /(?:只训不打|只訓不打|不落刑|打断|打斷|闯入|闖入|中断|中斷|暂缓执行|暫緩執行|先记账|先記帳|interrupt|lecture only)/i.test(focusText)
          const planBeat = plan1 && 'disciplineBeat' in plan1
            ? plan1.disciplineBeat
            : currentState.data.chapterPlans.find(plan => plan.chapter === 1)?.disciplineBeat
          const rawPlanSpec = plan1 && 'disciplineSpec' in plan1
            ? plan1.disciplineSpec
            : currentState.data.chapterPlans.find(plan => plan.chapter === 1)?.disciplineSpec
          const planOverriddenByLatest = Boolean(hasExistingProse && input.supplementalInstruction && !continuationPlan && plan1)
          const activeDisciplineSpec = !discipline.negatesPunishment && !planOverriddenByLatest ? rawPlanSpec : undefined
          const requireExecution =
            !discipline.suppressDisciplineGuidance &&
            !discipline.negatesPunishment &&
            !requestsNonExecutionStructure &&
            (discipline.hasExplicitPunishmentIntent || planBeat === 'scene' || Boolean(activeDisciplineSpec))

          const baseSystem = !isAdvanced
            ? prompts.getSystemPrompt({
                suppressDefaultTrope: discipline.suppressDisciplineGuidance,
                recentDisciplineLog: currentState.data.disciplineLog,
                sequence: 1,
                requireExecution,
              })
            : advancedWritingSystem(locale, {
                suppressDefaultTrope: discipline.suppressDisciplineGuidance,
                recentDisciplineLog: currentState.data.disciplineLog,
                sequence: 1,
                requireExecution,
              })
          const continuationTask = hasExistingProse ? sameChapterContinuationTask(1, locale) : ''
          const system = [
            baseSystem,
            continuationTask,
            input.supplementalInstruction || continuationSources.length ? localizedStageContinuationPriorityNote(locale) : '',
          ].filter(Boolean).join('\n')

          const plan1SearchText = plan1
            ? `${plan1.objective}\n${plan1.beats.join('\n')}\n${plan1.requiredPayoffs.join('\n')}`
            : ''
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

          const chapterPlanText = authorInstruction === undefined
            ? formatChapterPlanForWriting(currentState.data, 1, {
                isWeakReference: Boolean(chapterGoal || input.supplementalInstruction || continuationSources.length),
                overriddenByLatest: planOverriddenByLatest,
                continuationPlan,
                locale,
                negatesPunishment: discipline.negatesPunishment,
              })
            : ''
          const activeDirections = formatWritingDirections(remainingDirections, {
            mode: hasExistingProse ? 'continuation' : 'chapter',
            includePremise: false,
            locale,
          })
          const rawMemory = writingMemory(withoutReferencedFacts(currentState.data, references), 1, sceneFocus, isAdvanced, {
            includeSpContinuity,
          })
          const establishedPov = resolveEstablishedPov({
            state: currentState.data,
            advanced: isAdvanced,
            brief: authorInstruction,
            directions: [input.supplementalInstruction ?? '', remainingText, instruction],
            existingProse: rawExistingProse,
          })
          const formattedMemory = formatWritingMemory(rawMemory, locale, {
            establishedPov,
            negatesPunishment: discipline.negatesPunishment,
            sequence: 1,
            advanced: isAdvanced,
            includeSpContinuity,
            requireExecution,
          })
          const memory = [referencePrompt, formattedMemory].filter(Boolean).join('\n\n')
          const outline = writingOutline(settings, storyRow.long_term_outline, locale)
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
                    disciplineSpec: activeDisciplineSpec,
                  }),
                  continuationTask
                    ? `${locale.startsWith('zh') ? '[本次输出要求]' : '[Output for this request]'}\n${continuationTask}`
                    : '',
                ].filter(Boolean).join('\n\n')
          ).toWellFormed()

          try {
            timing.mark('queueStart')
            run.setSlot(await acquireAiSlot(undefined, signal))
            timing.mark('queueEnd')
          } catch (error) {
            if (signal.aborted) {
              const [code] = generationInterruption(error, request, deadline)
              throw new GenerationMessage(code)
            }
            if (error instanceof AiThrottleTimeoutError) {
              console.warn('[ai.stage.throttle]', { requestId: input.requestId, error: error.message })
              throw new GenerationMessage('SERVER_BUSY')
            }
            throw error
          }

          const snapshotInstruction = chapterGoal?.text || authorInstruction || instruction
          timing.mark('snapshotStart')
          const recorded = await recordGenerationPrompt(admin, {
            ...input,
            baseContent: input.context + input.partial, basePrompt: input.instruction,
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
          timing.mark('snapshotEnd')
          if (!recorded) throw new GenerationMessage(promptSnapshotUnavailable)
          maxOutputTokens = outputTokenBudget(stageLength ? stageLength.tokens : 8192, reasoning)
          await run.beforeModel()
          write({ type: 'stage', stage: 'writing' })
          timing.mark('modelStart')
          modelStarted = true

          const result = reasoningFallback({
            provider, reasoning, requestId: input.requestId, beforeModel: run.beforeModel, timing,
            deadlineAt: startedAt + (maxDuration - 15) * 1000,
            open: (model, maxRetries) => streamText({
              model, system, prompt,
              temperature: DEFAULT_GENERATION_TEMPERATURE, maxOutputTokens,
              maxRetries,
              abortSignal: AbortSignal.any([signal, modelAbort.signal]),
              onError: () => { /* The stream loop handles provider errors. */ },
            }).fullStream,
          })
          usageFn = result.usage
          const leadingHeaderFilter = createLeadingChapterHeaderFilter(true)
          try {
            for await (const part of result.fullStream) {
              if (part.type === 'text-delta' && part.text) {
                const cleaned = leadingHeaderFilter.push(part.text)
                if (cleaned) {
                  const { text, truncated } = await run.acceptProse(cleaned)
                  if (text) write({ type: 'delta', text })
                  if (truncated) {
                    outcome = chapterLengthLimit
                    modelAbort.abort()
                    throw new GenerationMessage(chapterLengthLimit)
                  }
                }
              } else if (part.type === 'finish') {
                const tail = leadingHeaderFilter.flush()
                if (tail) {
                  const { text, truncated } = await run.acceptProse(tail)
                  if (text) write({ type: 'delta', text })
                  if (truncated) {
                    outcome = chapterLengthLimit
                    modelAbort.abort()
                    throw new GenerationMessage(chapterLengthLimit)
                  }
                }
                finishReason = part.finishReason
                totalUsage = part.totalUsage
                console.info('[ai.stage.finish]', { requestId: input.requestId, stage: input.stage, provider: provider.provider, finishReason: part.finishReason, characters: run.characters, elapsedMs: Date.now() - startedAt, usage: part.totalUsage })
              }
              else if (part.type === 'error') throw part.error
              else if (part.type === 'abort') signal.throwIfAborted()
            }
          } finally {
            modelDetails = result.details
          }
          const tailAfterLoop = leadingHeaderFilter.flush()
          if (tailAfterLoop) {
            const { text, truncated } = await run.acceptProse(tailAfterLoop)
            if (text) write({ type: 'delta', text })
            if (truncated) {
              outcome = chapterLengthLimit
              modelAbort.abort()
              throw new GenerationMessage(chapterLengthLimit)
            }
          }
          outcome = `finish:${finishReason || 'incomplete'}`
          const finishError = streamFinishErrorCode(run.hasProse, finishReason)
          if (finishError) throw new GenerationMessage(finishError)
          if (await run.settle(outcome)) throw new GenerationMessage(generationCancelled)
          write({ type: 'finish' })
        } catch (error) {
          modelAbort.abort()
          if (outcome !== chapterLengthLimit && !outcome.startsWith('finish:')) {
            outcome = signal.aborted ? interrupted() : error instanceof GenerationMessage ? error.message : modelStarted ? 'provider_error' : 'GENERATION_SETUP_FAILED'
          }
          if (run.cancelled) {
            write({ type: 'error', code: generationCancelled, message: generationCancelled })
          } else if (outcome === chapterLengthLimit) {
            write({ type: 'error', code: chapterLengthLimit, message: chapterLengthLimit })
          } else if (signal.aborted) {
            const code = outcome === 'timeout' ? 'GENERATION_TIMEOUT' : 'GENERATION_CONNECTION_INTERRUPTED'
            diagnostics.streamFailure(code, provider.provider, 408, run.characters, error, null, failureDetails())
            write({ type: 'error', code, message: code })
          } else if (error instanceof GenerationMessage) {
            const finishFailure = outcome.startsWith('finish:')
            const status = finishFailure ? 200
              : error.message === 'CONTINUITY_CONTEXT_PENDING' ? 409
              : error.message === 'RATE_LIMITED' ? 429
              : 503
            diagnostics.streamFailure(error.message, provider.provider, status, run.characters, finishFailure ? undefined : error, null, failureDetails())
            write({ type: 'error', code: error.message, message: error.message })
          } else if (!modelStarted) {
            console.error('[ai.stage.setup]', error instanceof Error ? error.message : 'unknown')
            diagnostics.streamFailure('GENERATION_SETUP_FAILED', provider.provider, 500, 0, error, null, failureDetails())
            write({ type: 'error', code: 'GENERATION_SETUP_FAILED', message: 'GENERATION_SETUP_FAILED' })
          } else {
            const failure = classifyAiProviderError(error, { fallbackCode: 'PROVIDER_UNAVAILABLE' })
            diagnostics.streamFailure(failure.code, provider.provider, failure.status, run.characters, error, failure.upstreamStatus, failureDetails())
            write({ type: 'error', code: failure.code, message: failure.code })
          }
        } finally {
          clearInterval(keepalive)
          if (outcome === 'stream_incomplete' && signal.aborted) outcome = interrupted()
          if (outcome.startsWith('finish') || outcome === chapterLengthLimit) {
            run.recordStreamSuccess()
          } else if (outcome === 'provider_error') {
            run.recordStreamFailure(new Error(outcome))
          }
          diagnostics.modelEnd(outcome)
          diagnostics.recordUsage(provider.modelName, usageFn(totalUsage))
          await run.settle(outcome)
          streamOpen = false
          try { controller.close() } catch { /* The reader disconnected. */ }
        }
      },
    }), { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', 'X-Request-Id': input.requestId } })
  } catch (error) {
    console.error('[ai.stage.setup]', error instanceof Error ? error.message : 'unknown')
    if (request.signal.aborted || deadline.aborted || error instanceof GenerationMessage) {
      return run.reject(...generationInterruption(error, request, deadline))
    }
    const failure = classifyAiProviderError(error, { fallbackCode: 'GENERATION_SETUP_FAILED', fallbackStatus: 500 })
    return run.reject(failure.code, failure.status, { cause: error, provider: provider.provider, upstreamStatus: failure.upstreamStatus })
  }
}
