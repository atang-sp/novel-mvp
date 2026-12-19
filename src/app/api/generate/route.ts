import { generationTiming } from '@/lib/generation-timing'
import { createHash } from 'node:crypto'
import { readRefillContext, refillHandoffPrompt, refillLore, storeRefillPlan } from '@/lib/refill-context'
import { classifyAiProviderError } from '@/lib/app-error-log'
import { applyRetiredPlanDirections, planAtBreakpoint } from '@/lib/scoped-chapter-plan'
import { activeBreakpointDirections, finishContinuation, formatWritingDirections, needsCarefulReasoning, requestsChapterPlanChange } from '@/lib/chapter-instructions'
import { resolveChapterInstructions } from '@/lib/resolve-chapter-instructions'
import { reasoningFallback, mergeGenerationUsage } from '@/lib/reasoning-fallback'
import { streamText } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { checkAiAccess } from '@/lib/ai-access'
import { DEFAULT_GENERATION_TEMPERATURE } from '@/lib/ai-config'
import { acquireAiSlot, AiThrottleTimeoutError } from '@/lib/ai-throttle'
import { chapterStreamResponse, GenerationMessage, streamFinishErrorCode } from '@/lib/chapter-stream'
import { effectiveProseTarget, generationTarget, outputTokenBudget } from '@/lib/chapter-lengths'
import { MAX_CHAPTER_LENGTH, chapterLengthLimit } from '@/lib/chapter-limits'
import { getPromptProvider } from '@/lib/prompts'
import { activeLorePrompt, formatPinnedLorePrefix } from '@/lib/lore-activation'
import { SerialStateSchema, formatChapterPlanForWriting, isPresetChapterPlan } from '@/lib/serial-continuity'
import { advancedStoryInstruction, advancedWritingSystem, buildAdvancedWritingPrompt, isAdvancedStory, localizedAdvancedTask } from '@/lib/prompts/advanced'
import { analyzeDisciplineContext } from '@/lib/prompts/shared'
import { checkChapterPlanLimit, ensureChapterPlan } from '@/lib/chapter-planning'
import { formatHandoffSearchText, formatWritingMemory, resolveEstablishedPov, writingMemory, writingOutline } from '@/lib/memory-context'
import { formatWritingReferences, withoutReferencedFacts, writingContextForSnapshot, writingReferenceCatalog, writingReferencesForRequest } from '@/lib/writing-references'
import { chapterContextWindow, chapterEnding, chapterHandoffPrompt } from '@/lib/chapter-handoff'
import { promptSnapshotUnavailable } from '@/lib/generation-prompt'
import { recordGenerationPrompt } from '@/lib/record-generation-prompt'
import { sameChapterContinuationTask } from '@/lib/chapter-boundary'
import { chapterGenerationRun, generationInterruption } from '@/lib/chapter-generation-run'
import { createLeadingChapterHeaderFilter } from '@/lib/prose-filter'
import { generationCancelled } from '@/lib/generation-cancellation'
import { generationDiagnostics, reservationRejection, unassociatedGenerationRejection } from '@/lib/generation-diagnostics'
import { recordLatencyMetric } from '@/lib/latency-metrics'
import { enforceContextBudget, GENERATION_CONTEXT_CHAR_BUDGET } from '@/lib/context-budget'
import { requestSchema } from '@/lib/generate-request-schema'
import { polishSpChapterDraft, resolveSpPolishMode, shouldEvaluateSpChapterPolish } from '@/lib/sp-chapter-polish'

const requestIdentity = z.object({ requestId: z.string().uuid(), storyId: z.string().uuid() })

export const maxDuration = 240
export const runtime = 'nodejs'

function sceneProgression(locale: string) {
  if (locale === 'en') return 'Follow the latest requested length and pace, including a quiet scene. Count only new prose. Skip completed beats. Develop the next compatible beat through interaction, choices, actions and consequences. Avoid recap, repeated feelings, identical similes, circular inner monologue, filler silence, padding, forced twists or a formulaic ending. Output only new prose in this chapter.'
  if (locale === 'ja') return '分量と速度は作者の最新の指定を優先し、静かな場面も尊重する。新規本文だけを数え、済んだ展開を繰り返さない。対話と選択、行動とその結果を丁寧に描く。水増しや感情・比喩の反復、堂々巡りの内省、無意味な沈黙、無理な逆転や締めを避け、この章の新規本文だけを出力する。'
  if (locale === 'zh-TW') return '篇幅只計新增正文，優先遵從作者最新的篇幅與節奏要求，尊重慢寫。略過計畫中已發生的事，展開相容的後續互動、選擇、行動與後果。避免重述、反覆抒情、重複同一比喻或心理打轉、空洞沉默湊字、強加衝突或反轉、刻意收尾。只輸出本章新增正文。'
  return '篇幅只计新增正文，优先遵从作者最新的篇幅与节奏要求，尊重慢写。略过计划中已发生的事，展开相容的后续互动、选择、行动与后果。避免重述、反复抒情、重复同一比喻或心理打转、空洞沉默凑字、强加冲突或反转、刻意收尾。只输出本章新增正文。'
}

function localizedHandoffReminder(locale: string): string {
  if (locale === 'en') {
    return '\n\n[Continuity Handoff Note] Carry forward established locations, clothing/exposure state, injuries, possessions, emotional tension, and unfinished business directly from the previous chapter’s ending without recapping. For a jump in time or place, signal the shift and account for changes relevant to the scene.'
  }
  if (locale === 'zh-TW') {
    return '\n\n[前情銜接提醒] 直接承接上一章末尾的地點、衣物與暴露狀態、傷情痛感、物品歸屬、情緒張力與待辦事項起筆，不要復述前情。遇到時空跳轉時，標明轉場並交代與場景相關的變化。'
  }
  if (locale === 'ja') {
    return '\n\n[直前の章からの引き継ぎ注意] 前章末尾の場所・衣服や露出状態・負傷と痛み・所持品・感情の緊張・未完了事項を要約せず直接引き継いで書き始めてください。時間や場所が変わる場合は切り替わりを示し、場面に関わる変化を伝えてください。'
  }
  return '\n\n[前情衔接提醒] 直接承接上一章末尾的地点、衣物与暴露状态、伤情痛感、物品归属、情绪张力与待办事项起笔，不要复述前情。遇到时空跳转时，标明转场并交代与场景相关的变化。'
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
  const timing = generationTiming()
  const startedAt = Date.now()
  // Count planning and queue time against the same deadline and leave time to settle credits.
  const deadline = AbortSignal.timeout((maxDuration - 15) * 1000)
  const baseSignal = AbortSignal.any([request.signal, deadline])
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  timing.mark('auth')
  if (authError || !user) {
    const requestId = z.string().uuid().safeParse(request.headers.get('X-Generation-Request-Id')).data
    const accessStage = !authError || authError.name === 'AuthSessionMissingError' ? 'session_missing' : 'session_check'
    return unassociatedGenerationRejection(requestId, 'UNAUTHORIZED', 401, { accessStage })
  }
  const rateCheck = await getSupabaseAdmin().rpc('check_rate_limit', { p_scope: 'generate:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 20 })
  if (rateCheck.data === false) return unassociatedGenerationRejection(undefined, 'RATE_LIMITED', 429)
  const raw = await request.json().catch(() => null)
  const identity = requestIdentity.safeParse(raw)
  const requestId = z.string().uuid().safeParse(raw?.requestId).data
  // Authenticated, owner-filtered read. No reservation or model work until both gates pass.
  timing.mark('accessStart')
  const [access, owned] = await Promise.all([
    timing.measure('accessMs', checkAiAccess(user.id, 'generate')),
    identity.success ? timing.measure('storyMs', supabase.from('stories')
      .select('id, premise, long_term_outline, settings, last_memory_sequence, last_allocated_sequence, review_preferences, chapter_visibility_revision, memory_rebuild_from, review_context_version')
      .eq('id', identity.data.storyId).eq('user_id', user.id).single()) : null,
  ])
  if (!access.ok) {
    const accessRequestId = z.string().uuid().safeParse(request.headers.get('X-Generation-Request-Id')).data
    return unassociatedGenerationRejection(accessRequestId, access.error, access.status, { userId: user.id, accessStage: access.stage })
  }
  if (!identity.success || !owned) return unassociatedGenerationRejection(requestId, 'INVALID_REQUEST', 400)
  const parsed = requestSchema.safeParse(raw)
  const { storyId } = identity.data
  const { data: story, error: storyError } = owned
  timing.mark('contextStart')
  if (storyError && storyError.code !== 'PGRST116') return unassociatedGenerationRejection(requestId, 'CONTINUITY_CONTEXT_UNAVAILABLE', 503)
  if (!story) return unassociatedGenerationRejection(requestId, 'STORY_NOT_FOUND', 404)
  const diagnostics = generationDiagnostics({ ...identity.data, userId: user.id }, parsed.success && parsed.data.variant ? 'candidate' : parsed.success && (parsed.data.continuation?.trim() || parsed.data.previousRequestId) ? 'continuation' : 'chapter', startedAt, timing)
  const { reject } = diagnostics
  if (!parsed.success) return reject('INVALID_REQUEST', 400)
  const input = parsed.data
  const { refill } = input
  const existingLength = input.continuation?.length ?? 0
  if (existingLength >= MAX_CHAPTER_LENGTH) return reject(chapterLengthLimit, 409)
  const liveSettings = (story.settings || {}) as Record<string, unknown>
  if (!input.instruction && (!input.isDefaultInstruction || !isAdvancedStory(liveSettings))) {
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
  const activeDirectionText = latestDirection || (!input.isDefaultInstruction ? input.instruction : '')
  const reasoning: 'off' | 'low' = needsCarefulReasoning({
    refreshPlan: input.refreshPlan,
    planRefreshPending: instructionState?.planRefreshPending,
    activeDirection: activeDirectionText,
  }) ? 'low' : 'off'

  const tailGap = story.chapter_visibility_revision > 0 && story.last_allocated_sequence > story.last_memory_sequence
  const segments = supabase.from('story_segments')
  const latestChapter = tailGap ? segments.select('sequence, content') : segments.select('sequence')
  const [{ data: latestSegment, error: segmentsError }, { data: allLoreCards, error: loreError }, modelConfig] = await Promise.all([
    latestChapter.eq('story_id', storyId).order('sequence', { ascending: false }).limit(1),
    supabase.from('lore_cards').select('id, name, aliases, category, content, entity_state, pinned, archived').eq('story_id', storyId),
    getAiModel({ purpose: 'generate', ...(reasoning === 'low' ? { reasoning } : {}) }, timing.http('write'))
      .then(provider => ({ provider }), (error: unknown) => ({ error })),
  ])
  if (segmentsError || loreError) return reject('CONTINUITY_CONTEXT_UNAVAILABLE', 503)
  if ([...(story.premise || '')].length > 40000) return reject('PREMISE_TOO_LONG', 409)

  const latestRetained = latestSegment?.[0]?.sequence ?? 0
  const lastChapter = latestSegment?.[0]
  const tailEnding = tailGap && lastChapter && 'content' in lastChapter ? chapterEnding(lastChapter.content) : ''
  let admin: ReturnType<typeof getSupabaseAdmin>
  try {
    if ('error' in modelConfig) throw modelConfig.error
    admin = getSupabaseAdmin()
  }
  catch (error) {
    console.error('[ai.config]', error instanceof Error ? error.message : 'unknown configuration error')
    const failure = classifyAiProviderError(error, { fallbackCode: 'SERVER_BUSY' })
    return reject(failure.code, failure.status, { retryable: failure.retryable, cause: error, upstreamStatus: failure.upstreamStatus })
  }

  const { provider } = modelConfig
  const context = refill ? await readRefillContext(supabase, admin, storyId, refill, story, input.draftId) : null
  if (context && !context.ok) return reject(context.code, context.status)
  if (context) input.sequence = context.sequence
  const settings = context?.settings ?? liveSettings
  const outlineSource = refill ? undefined : story.long_term_outline
  const loreCards = refill ? refillLore(allLoreCards || []) : allLoreCards
  const priorEnding = context?.priorEnding ?? tailEnding
  const refillGuidance = context ? refillHandoffPrompt(context.sequence, context.handoff, String(settings.language || 'zh')) : undefined
  const initialState = SerialStateSchema.safeParse(settings.serialState)
  if (!initialState.success || story.memory_rebuild_from != null || story.last_memory_sequence !== latestRetained ||
    (!refill && input.sequence !== (story.last_allocated_sequence ?? latestRetained) + 1)) {
    return reject('CONTINUITY_CONTEXT_PENDING', 409)
  }

  timing.mark('reserveStart')
  if (input.reservationId) {
    const reservation = await supabase.rpc('consume_reserved_generation', {
      p_request_id: input.requestId, p_batch_id: input.reservationId, p_story_id: input.storyId, p_kind: input.variant!,
    })
    if (reservation.error) return reject(...reservationRejection(reservation.error.message))
    if (!reservation.data) return reject('GENERATION_STATUS_UNAVAILABLE', 503)
    if (reservation.data !== 'reserved') return reject('REQUEST_ALREADY_PROCESSED', 409, { status: reservation.data })
    const { data: claim, error: claimError } = await admin.rpc('claim_gacha_candidate', {
      p_request_id: input.requestId, p_batch_id: input.reservationId,
      p_input_hash: createHash('sha256').update(JSON.stringify({ ...input, requestId: undefined, variant: undefined })).digest('hex'),
    })
    if (claim === 'sibling_running') return reject('GACHA_CANDIDATE_BUSY', 409)
    if (claim === 'expired' || claim === 'conflict') return reject('REQUEST_ALREADY_PROCESSED', 409)
    if (claimError || !claim || claim === 'missing') return reject('GENERATION_STATUS_UNAVAILABLE', 503)
    if (claim !== 'claimed') return reject('REQUEST_ALREADY_RUNNING', 409, { status: claim })
  } else {
    const reservation = await admin.rpc('reserve_cancellable_generation', {
      p_request_id: input.requestId, p_story_id: input.storyId, p_user_id: user.id, p_max_duration: maxDuration,
    })
    if (reservation.error) return reject(...reservationRejection(reservation.error.message))
    if (!reservation.data) return reject('GENERATION_STATUS_UNAVAILABLE', 503)
    if (reservation.data === 'cancelled') return reject(generationCancelled, 409)
    if (reservation.data === 'running') return reject('REQUEST_ALREADY_RUNNING', 409, { status: reservation.data })
    if (reservation.data !== 'claimed') return reject('REQUEST_ALREADY_PROCESSED', 409, { status: reservation.data })
  }
  timing.mark('reserved')
  const run = chapterGenerationRun({ ...input, admin, baseSignal, diagnostics, cancellable: !input.reservationId, existingLength })
  const { signal } = run

  try {
    // The reservation serializes with withdrawals. Check that the context read
    // before the reservation still belongs to the same memory revision.
    if (story.chapter_visibility_revision != null) {
      const current = await supabase.from('stories').select('chapter_visibility_revision, review_context_version').eq('id', storyId).single()
      if (current.error || current.data?.chapter_visibility_revision !== story.chapter_visibility_revision ||
        (refill && current.data?.review_context_version !== story.review_context_version)) {
        return run.reject('CONTINUITY_CONTEXT_PENDING', 409)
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
      inheritedPlan = !refill || existingPlan ? planAtBreakpoint(writingContexts, instructionState, existingLength, existingPlan) : undefined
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
    } catch {
      return run.reject(promptSnapshotUnavailable, 503, { retryable: true })
    }
    const authorInstruction = advancedStoryInstruction(settings, story.premise || '')
    const missingPlan = !existingPlan && !inheritedPlan
    const locale = (settings.language as string) || 'zh'
    const target = generationTarget(hasProse ? latestDirection : input.instruction, existingLength, locale, input.length)
    const lengthRange = target.range
    const redirect = Boolean(input.refreshPlan || requestsChapterPlanChange(latestDirection) || instructionState?.planRefreshPending)
    const scopedRefresh = hasProse && redirect && Boolean(latestDirection)
    const refreshPlan = Boolean(redirect || (!input.reservationId && !inheritedPlan && isPresetChapterPlan(existingPlan)))
    let selectedContext: Awaited<ReturnType<typeof writingReferencesForRequest>>
    try {
      const catalog = writingReferenceCatalog(initialState.data, input.sequence, loreCards || [])
      selectedContext = await writingReferencesForRequest(supabase, input.storyId, catalog,
        referenceDirections, input.referenceIds?.length ? input.referenceIds : resumedReferences,
        latestDirection ? input.requestId : instructionState?.unfinishedContinuation ?? 'chapter')
    } catch {
      return run.reject('CONTINUITY_CONTEXT_UNAVAILABLE', 503, { retryable: true })
    }
    const { references } = selectedContext
    const referencePrompt = formatWritingReferences(references)
    const storyRow = story
    const initialSerialState = initialState.data
    const interrupted = () => run.cancelled ? generationCancelled : request.signal.aborted ? 'aborted' : 'timeout'
    async function* settledStream() {
      let firstTextMs: number | undefined
      let modelStartedAt = startedAt
      let reason = 'stream_incomplete'
      let finishReason: string | undefined
      let totalUsage: unknown
      let polishUsage: unknown
      let draftProse = ''
      let maxOutputTokens = 0
      let modelStarted = false
      let retried = false
      let modelDetails: Record<string, unknown> = {}
      let usageFn: (last: unknown) => unknown = last => last
      const modelAbort = new AbortController()
      const priorAttempts = provider.attempts
      const leadingHeaderFilter = createLeadingChapterHeaderFilter(!input.continuation?.trim())
      const failureDetails = () => ({
        finishReason: finishReason ?? null,
        model: provider.modelName,
        reasoning,
        maxOutputTokens,
        sequence: input.sequence,
        ...(totalUsage ? { usage: totalUsage } : {}),
        ...modelDetails,
      })
      try {
        timing.mark('planStart')
        timing.mark(authorInstruction !== undefined ? 'authorPlan' : missingPlan || refreshPlan ? 'generatePlan' : 'reusePlan')
        let ensuredPlan: Awaited<ReturnType<typeof ensureChapterPlan>>
        try {
          if (authorInstruction === undefined && (missingPlan || refreshPlan)) {
            yield { type: 'stage' as const, stage: 'planning' as const }
            const limit = await checkChapterPlanLimit(admin, user!.id)
            if (!limit.ok) {
              throw new GenerationMessage(limit.status === 429 ? 'RATE_LIMITED' : 'RATE_LIMIT_UNAVAILABLE')
            }
          }
          ensuredPlan = authorInstruction !== undefined
            ? { ok: true, state: initialSerialState }
            : await ensureChapterPlan({
                admin, storyId: input.storyId, userId: user!.id, sequence: input.sequence,
                directions: planDirections, latestDirection,
                existingProse: (refreshPlan || instructionState?.splitFromChapterId || missingPlan) ? input.continuation : undefined,
                refresh: refreshPlan, scopedRefresh, continuationPlan: inheritedPlan?.plan, referencePrompt, references,
                inheritedPlanChanges: inheritedPlan?.planChanges, directionSources: planSources,
                reviewPreferences,
                premise: background, outline: outlineSource, settings, priorEnding, refillGuidance,
                saveRefillPlan: refill && context ? plan => storeRefillPlan(admin, storyId, refill, input.draftId!,
                  context.draft?.plan_version ?? null, storyRow.review_context_version, plan) : undefined,
                lengthRange, loreCards: loreCards || [], signal, beforeModel: run.beforeModel, timing,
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
        const serialState = SerialStateSchema.safeParse(ensuredPlan.state)
        if (!serialState.success) {
          throw new GenerationMessage('CHAPTER_PLAN_UNAVAILABLE')
        }
        const resolvedSerialState = serialState.data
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
        const continuationPlan = ensuredPlan.continuationPlan ?? inheritedPlan?.plan
        const currentPlan = continuationPlan ?? serialState.data.chapterPlans.find(plan => plan.chapter === input.sequence)
        const planOverriddenByLatest = Boolean(hasProse && latestDirection && !continuationPlan && currentPlan)
        const focusText = [latestDirection, activeDirections, effectiveOriginalGoal].filter(Boolean).join('\n')
        const isAdvanced = authorInstruction !== undefined
        const hasSpLedger =
          (serialState.data.disciplineLog?.length ?? 0) > 0 ||
          (serialState.data.injuries?.some(i => !i.healedBy) ?? false) ||
          (serialState.data.houseRules?.length ?? 0) > 0 ||
          (serialState.data.pendingPunishments?.some(p => !p.resolvedBy) ?? false)
        const includeSpContinuity = !isAdvanced || !discipline.suppressDisciplineGuidance || (discipline.negatesPunishment && hasSpLedger)
        const requestsNonExecutionStructure = /(?:只训不打|只訓不打|不落刑|打断|打斷|闯入|闖入|中断|中斷|暂缓执行|暫緩執行|先记账|先記帳|interrupt|lecture only)/i.test(focusText)
        const planBeat = currentPlan && 'disciplineBeat' in currentPlan
          ? currentPlan.disciplineBeat
          : serialState.data.chapterPlans.find(plan => plan.chapter === input.sequence)?.disciplineBeat
        const rawPlanSpec = currentPlan && 'disciplineSpec' in currentPlan
          ? currentPlan.disciplineSpec
          : serialState.data.chapterPlans.find(plan => plan.chapter === input.sequence)?.disciplineSpec
        const activeDisciplineSpec = !discipline.negatesPunishment && !planOverriddenByLatest ? rawPlanSpec : undefined
        const proseTarget = effectiveProseTarget(input.length, {
          beatCount: currentPlan?.beats.length,
          hasDisciplineSpec: Boolean(activeDisciplineSpec),
        })
        const requireExecution =
          !discipline.suppressDisciplineGuidance &&
          !discipline.negatesPunishment &&
          !requestsNonExecutionStructure &&
          (discipline.hasExplicitPunishmentIntent || planBeat === 'scene' || Boolean(activeDisciplineSpec))

        const baseSystem = !isAdvanced
          ? prompts.getSystemPrompt({
              suppressDefaultTrope: discipline.suppressDisciplineGuidance,
              recentDisciplineLog: serialState.data.disciplineLog,
              sequence: input.sequence,
              requireExecution,
            })
          : advancedWritingSystem(locale, {
              suppressDefaultTrope: discipline.suppressDisciplineGuidance,
              recentDisciplineLog: serialState.data.disciplineLog,
              sequence: input.sequence,
              requireExecution,
            })
        const continuationTask = hasProse ? sameChapterContinuationTask(input.sequence, locale) : ''
        const system = [
          baseSystem,
          sceneProgression(locale),
          target.useDefaultLength && (locale === 'en'
            ? `Unless directed otherwise, allocate about ${proseTarget} new characters naturally across the planned beats. Each beat must drive concrete action, dialogue friction, or state change; stop cleanly once the beats resolve instead of padding with repeated feelings or filler silence.`
            : locale === 'ja' ? `作者の指定がなければ、追加の本文約${proseTarget}文字を目安に各ビートへ自然に配分する。各ビートで具体的な行動・対話・状態変化を進め、同じ感情の反復や無意味な沈黙で字数を稼がず達成次第収束させる。`
              : locale === 'zh-TW' ? `作者未指定篇幅時，按新增約${proseTarget}字自然分配各節拍篇幅，直接寫正文。每個節拍須推進具體的行動、對白交鋒或狀態變化；寫完即收束，嚴禁為湊字數反覆描寫同一情緒、無意義沉默或原地打轉。`
                : `作者未指定篇幅时，按新增约${proseTarget}字自然分配各节拍篇幅，直接写正文。每个节拍须推进具体的行动、对白交锋或状态变化；写完即收束，严禁为凑字数反复描写同一情绪、无意义沉默或原地打转。`),
          continuationTask,
          latestDirection ? localizedContinuationPriorityNote(locale) : '',
        ].filter(Boolean).join('\n')

        const sceneFocus = [latestDirection || effectiveOriginalGoal, activeDirections, input.continuation?.slice(-1500)].filter(Boolean).join('\n')
        const memory = writingMemory(withoutReferencedFacts(serialState.data, references), input.sequence, sceneFocus, isAdvanced, {
          includeSpContinuity,
        })
        const establishedPov = resolveEstablishedPov({
          state: serialState.data,
          advanced: isAdvanced,
          brief: authorInstruction,
          directions: [latestDirection, activeDirections, effectiveOriginalGoal],
          existingProse: input.continuation,
        })
        const formattedMemory = formatWritingMemory(memory, locale, {
          establishedPov,
          negatesPunishment: discipline.negatesPunishment,
          sequence: input.sequence,
          advanced: isAdvanced,
          includeSpContinuity,
          requireExecution,
        })
        const handoffSearchText = formatHandoffSearchText(memory)
        const handoffAndRefs = [
          referencePrompt,
          priorEnding && chapterHandoffPrompt(priorEnding),
          refillGuidance,
          !hasProse && memory.handoff ? localizedHandoffReminder(locale).trim() : '',
        ].filter(Boolean).join('\n\n')
        const existingProseText = hasProse ? chapterContextWindow(input.continuation, { locale, focusText }) : ''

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
          `${card.pinned && !isAdvanced ? `${formatPinnedLorePrefix(card.category, card.name, locale)}\n` : ''}${prompts.formatLoreCard(card.name, card.category, card.content, card.entity_state, card.aliases)}`,
        undefined, sceneFocus)

        const variantInstruction = prompts.getVariantInstruction(input.variant)
        const outline = writingOutline(settings, outlineSource, locale)
        const chapterPlanText = !isAdvanced
          ? formatChapterPlanForWriting(serialState.data, input.sequence, {
              isWeakReference: hasExplicitInstruction,
              overriddenByLatest: planOverriddenByLatest,
              continuationPlan,
              locale,
              negatesPunishment: discipline.negatesPunishment,
            })
          : ''

        const rawPremise = isAdvanced
          ? (input.sequence === 1 ? authorInstruction : (background || authorInstruction))
          : background
        const budgetInput = [
          { label: 'system', content: system, priority: 1 },
          { label: 'chapterGoal', content: effectiveOriginalGoal, priority: 1 },
          { label: 'activeDirections', content: activeDirections, priority: 1 },
          { label: 'latestDirection', content: latestDirection, priority: 1 },
          { label: 'existingProse', content: existingProseText, priority: 1 },
          { label: 'handoffAndRefs', content: handoffAndRefs, priority: 1 },
          { label: 'premise', content: rawPremise, priority: isAdvanced ? 1 : 2 },
          { label: 'reviewPreferences', content: reviewPreferences, priority: 2 },
          { label: 'chapterPlan', content: chapterPlanText, priority: 2 },
          { label: 'memory', content: formattedMemory, priority: 2 },
          { label: 'outline', content: outline, priority: 3 },
          { label: 'lore', content: loreText, priority: 3 },
        ]
        const rawTotalChars = budgetInput.reduce((sum, section) => sum + section.content.length, 0)
        const budgeted = enforceContextBudget(budgetInput, GENERATION_CONTEXT_CHAR_BUDGET)
        const sectionByLabel = new Map(budgeted.sections.map(s => [s.label, s.content]))
        const budgetedPremise = sectionByLabel.get('premise') ?? ''
        const budgetedOutline = sectionByLabel.get('outline') ?? ''
        const budgetedLore = sectionByLabel.get('lore') ?? ''
        const budgetedMemory = sectionByLabel.get('memory') ?? ''
        const budgetedChapterPlan = sectionByLabel.get('chapterPlan') ?? ''
        const budgetedReviewPreferences = sectionByLabel.get('reviewPreferences') ?? ''
        const budgetedPriorText = [
          referencePrompt,
          budgetedMemory,
          priorEnding && chapterHandoffPrompt(priorEnding),
          refillGuidance,
          !hasProse && memory.handoff ? localizedHandoffReminder(locale).trim() : '',
        ].filter(Boolean).join('\n\n')

        console.info('[ai.generate.context]', {
          requestId: input.requestId,
          sequence: input.sequence,
          rawTotalChars,
          totalChars: budgeted.totalChars,
          dropped: budgeted.dropped,
          sections: budgeted.sections.map(s => ({ label: s.label, chars: s.content.length })),
        })

        const prompt = (
          isAdvanced
            ? buildAdvancedWritingPrompt({
                locale,
                authorInstruction: budgetedPremise,
                continuity: budgetedPriorText,
                outline: budgetedOutline,
                lore: budgetedLore,
                reviewPreferences: budgetedReviewPreferences,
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
                    premise: budgetedPremise,
                    longTermOutline: budgetedOutline,
                    chapterPlanText: budgetedChapterPlan,
                    planOverriddenByLatest,
                    loreText: budgetedLore,
                    priorText: budgetedPriorText,
                    reviewPreferences: budgetedReviewPreferences,
                    existingProse: existingProseText,
                    originalChapterGoal: effectiveOriginalGoal,
                    activeDirections,
                    continuationInstruction: latestDirection,
                    variantInstruction,
                    sequence: input.sequence,
                    lengthRange,
                    storyLength: (settings.storyLength as 'long' | 'short') || 'long',
                    continuationTask,
                    disciplineSpec: activeDisciplineSpec,
                  })
                : [
                    prompts.buildGenerationPrompt({
                      premise: budgetedPremise,
                      longTermOutline: budgetedOutline,
                      chapterPlanText: budgetedChapterPlan,
                      loreText: budgetedLore,
                      priorText: budgetedPriorText,
                      reviewPreferences: budgetedReviewPreferences,
                      instruction: latestDirection || effectiveOriginalGoal,
                      continuation: existingProseText,
                      disciplineSpec: activeDisciplineSpec,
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
              : prompts.buildGenerationPrompt({
                  premise: budgetedPremise,
                  longTermOutline: budgetedOutline,
                  chapterPlanText: budgetedChapterPlan,
                  loreText: budgetedLore,
                  priorText: budgetedPriorText,
                  reviewPreferences: budgetedReviewPreferences,
                  instruction: latestDirection || effectiveOriginalGoal,
                  activeDirections,
                  disciplineSpec: activeDisciplineSpec,
                  variantInstruction,
                  sequence: input.sequence,
                  lengthRange,
                  storyLength: (settings.storyLength as 'long' | 'short') || 'long',
                  hasExplicitInstruction,
                })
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
            console.warn('[ai.generate.throttle]', { requestId: input.requestId, error: error.message })
            throw new GenerationMessage('SERVER_BUSY')
          }
          throw error
        }

        const continuing = Boolean(input.continuation?.trim() || input.previousRequestId)
        timing.mark('snapshotStart')
        const recorded = await recordGenerationPrompt(admin, {
          ...input,
          baseContent: input.continuation, basePrompt: input.legacyInstruction,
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
        timing.mark('snapshotEnd')
        if (!recorded) throw new GenerationMessage(promptSnapshotUnavailable)
        maxOutputTokens = outputTokenBudget(target.tokens, reasoning)
        await run.beforeModel()
        yield { type: 'stage' as const, stage: 'writing' as const }
        timing.mark('modelStart')
        modelStartedAt = Date.now()
        modelStarted = true
        const result = reasoningFallback({
          provider, reasoning, requestId: input.requestId, beforeModel: run.beforeModel, timing,
          deadlineAt: startedAt + (maxDuration - 15) * 1000,
          open: (model, maxRetries) => streamText({
            model, system, prompt,
            temperature: input.temperature ?? DEFAULT_GENERATION_TEMPERATURE, headers: { 'x-opencode-session': `novel-mvp-story-${storyRow.id}` },
            abortSignal: AbortSignal.any([signal, modelAbort.signal]),
            maxOutputTokens,
            maxRetries,
            onError: () => { /* Stream errors are handled and logged while consuming the result. */ },
          }).fullStream,
        })
        usageFn = result.usage
        try {
          for await (const part of result.fullStream) {
            if (part.type === 'text-delta') {
              const cleaned = leadingHeaderFilter.push(part.text)
              if (cleaned) {
                const { text, truncated } = await run.acceptProse(cleaned)
                if (text) {
                  firstTextMs ??= Date.now() - startedAt
                  draftProse += text
                  yield { ...part, text }
                }
                if (truncated) {
                  reason = chapterLengthLimit
                  modelAbort.abort()
                  throw new GenerationMessage(chapterLengthLimit)
                }
              }
            } else if (part.type === 'error') {
              throw part.error
            } else {
              if (part.type === 'abort') {
                reason = interrupted()
                throw new GenerationMessage(reason === 'timeout' ? 'GENERATION_TIMEOUT' : 'GENERATION_CONNECTION_INTERRUPTED')
              }
              if (part.type === 'finish') {
                const tail = leadingHeaderFilter.flush()
                if (tail) {
                  const { text, truncated } = await run.acceptProse(tail)
                  if (text) {
                    firstTextMs ??= Date.now() - startedAt
                    draftProse += text
                    yield { type: 'text-delta' as const, text }
                  }
                  if (truncated) {
                    reason = chapterLengthLimit
                    modelAbort.abort()
                    throw new GenerationMessage(chapterLengthLimit)
                  }
                }
                finishReason = part.finishReason
                totalUsage = part.totalUsage
                reason = `finish:${finishReason}`
                console.info('[ai.generate.finish]', { requestId: input.requestId, provider: provider.provider, finishReason: part.finishReason, characters: run.characters, elapsedMs: Date.now() - startedAt, usage: part.totalUsage })
                const spPolishMode = resolveSpPolishMode()
                if (
                  finishReason === 'stop' &&
                  run.hasProse &&
                  draftProse.trim() &&
                  !signal.aborted &&
                  shouldEvaluateSpChapterPolish({
                    mode: spPolishMode,
                    sequence: input.sequence,
                    isAdvanced,
                    hasContinuation: hasProse,
                    variant: input.variant,
                    suppressDisciplineGuidance: discipline.suppressDisciplineGuidance,
                    negatesPunishment: discipline.negatesPunishment,
                    locale,
                    requireExecution,
                    planBeat,
                    tagIds,
                    elementIds,
                    disciplineLog: resolvedSerialState.disciplineLog,
                  })
                ) {
                  try {
                    const needsPolishLlm = spPolishMode === 'hybrid' || spPolishMode === 'llm'
                    let recentChaptersForPolish: { chapter: number; content: string }[] = []
                    if (needsPolishLlm) {
                      yield { type: 'stage' as const, stage: 'polishing' as const }
                      try {
                        const { data: recentRows } = await supabase
                          .from('story_segments')
                          .select('sequence, content')
                          .eq('story_id', storyId)
                          .lt('sequence', input.sequence)
                          .order('sequence', { ascending: false })
                          .limit(5)
                        recentChaptersForPolish = (recentRows ?? [])
                          .filter((r): r is { sequence: number; content: string } => typeof r.sequence === 'number' && typeof r.content === 'string' && r.content.trim().length > 0)
                          .map(r => ({ chapter: r.sequence, content: r.content }))
                          .reverse()
                      } catch {
                        recentChaptersForPolish = []
                      }
                    }
                    const remainingBudgetMs = maxDuration * 1000 - (Date.now() - startedAt) - 15_000
                    const polishResult = await polishSpChapterDraft({
                      draftText: draftProse,
                      mode: spPolishMode,
                      locale: locale === 'zh-TW' ? 'zh-TW' : 'zh',
                      sequence: input.sequence,
                      state: resolvedSerialState,
                      priorEnding,
                      recentChapters: recentChaptersForPolish,
                      expectExecution: requireExecution,
                      disciplineSpec: activeDisciplineSpec,
                      directions: [latestDirection, activeDirections, effectiveOriginalGoal],
                      remainingBudgetMs,
                      signal,
                      getPolishModel: () => getAiModel({ purpose: 'generate', reasoning: 'off' }),
                    })
                    polishUsage = polishResult.usage
                    if (polishResult.changed) {
                      // Settlement and recovery must keep the streamed draft until the author opts in.
                      yield { type: 'polish-candidate' as const, text: polishResult.text }
                    }
                    if (polishResult.triggered) {
                      console.info('[ai.generate.sp-polish]', {
                        requestId: input.requestId,
                        sequence: input.sequence,
                        mode: polishResult.mode,
                        strategy: polishResult.strategy,
                        triggered: polishResult.triggered,
                        changed: polishResult.changed,
                        llmCalled: polishResult.llmCalled,
                        patchesApplied: polishResult.patchesApplied,
                        polishMs: polishResult.polishMs,
                        defectsBefore: {
                          spFindings: polishResult.defectsBefore.spFindingsCount,
                          euphemisms: polishResult.defectsBefore.euphemismCount,
                          formalButtocks: polishResult.defectsBefore.formalButtocksCount,
                          duplicateParagraphs: polishResult.defectsBefore.duplicateParagraphCount,
                          semantic: polishResult.defectsBefore.semanticDefects.length,
                        },
                        defectsAfter: {
                          spFindings: polishResult.defectsAfter.spFindingsCount,
                          euphemisms: polishResult.defectsAfter.euphemismCount,
                          formalButtocks: polishResult.defectsAfter.formalButtocksCount,
                          duplicateParagraphs: polishResult.defectsAfter.duplicateParagraphCount,
                          semantic: polishResult.defectsAfter.semanticDefects.length,
                        },
                        ...(polishResult.fallbackReason ? { fallbackReason: polishResult.fallbackReason } : {}),
                        ...(polishResult.usage ? { usage: polishResult.usage } : {}),
                      })
                    }
                  } catch (polishError) {
                    console.warn('[ai.generate.sp-polish.error]', {
                      requestId: input.requestId,
                      sequence: input.sequence,
                      error: polishError instanceof Error ? polishError.message : 'unknown',
                    })
                  }
                }
              }
              yield part
            }
          }
        } finally {
          retried = result.retried
          modelDetails = result.details
        }
        const tailAfterLoop = leadingHeaderFilter.flush()
        if (tailAfterLoop) {
          const { text, truncated } = await run.acceptProse(tailAfterLoop)
          if (text) {
            firstTextMs ??= Date.now() - startedAt
            draftProse += text
            yield { type: 'text-delta' as const, text }
          }
          if (truncated) {
            reason = chapterLengthLimit
            modelAbort.abort()
            throw new GenerationMessage(chapterLengthLimit)
          }
        }
        const finishError = streamFinishErrorCode(run.hasProse, finishReason)
        if (finishError) {
          diagnostics.streamFailure(finishError, provider.provider, 200, run.characters, undefined, null, failureDetails())
        }
      } catch (error) {
        if (reason !== chapterLengthLimit) {
          reason = signal.aborted ? interrupted() : error instanceof GenerationMessage ? error.message : modelStarted ? 'provider_error' : 'GENERATION_SETUP_FAILED'
          console.error('[ai.generate.error]', { requestId: input.requestId, provider: provider.provider, reason, characters: run.characters, elapsedMs: Date.now() - startedAt, error: error instanceof Error ? error.message : 'unknown' })
        }
        modelAbort.abort()
        if (run.cancelled || reason === chapterLengthLimit) throw error
        if (signal.aborted) {
          const code = reason === 'timeout' ? 'GENERATION_TIMEOUT' : 'GENERATION_CONNECTION_INTERRUPTED'
          diagnostics.streamFailure(code, provider.provider, 408, run.characters, error, null, failureDetails())
          throw new GenerationMessage(code)
        }
        if (error instanceof GenerationMessage) {
          diagnostics.streamFailure(error.message, provider.provider, 503, run.characters, error, null, failureDetails())
          throw error
        }
        if (!modelStarted) {
          diagnostics.streamFailure('GENERATION_SETUP_FAILED', provider.provider, 500, 0, error, null, failureDetails())
          throw new GenerationMessage('GENERATION_SETUP_FAILED')
        }
        const failure = classifyAiProviderError(error, { fallbackCode: 'PROVIDER_UNAVAILABLE' })
        diagnostics.streamFailure(failure.code, provider.provider, failure.status, run.characters, error, failure.upstreamStatus, failureDetails())
        throw new GenerationMessage(failure.code)
      } finally {
        if (reason === 'stream_incomplete' && signal.aborted) reason = interrupted()
        if (reason === 'aborted' || reason === 'timeout') {
          console.info('[ai.generate.interrupted]', { requestId: input.requestId, provider: provider.provider, reason, characters: run.characters, elapsedMs: Date.now() - startedAt })
        }
        if (reason.startsWith('finish') || reason === chapterLengthLimit) {
          run.recordStreamSuccess()
        } else if (reason === 'provider_error') {
          run.recordStreamFailure(new Error(reason))
        }
        const modelEndedAt = Date.now()
        diagnostics.modelEnd(reason)
        diagnostics.recordUsage(provider.modelName, mergeGenerationUsage(usageFn(totalUsage), polishUsage))
        void recordLatencyMetric({
          requestId: input.requestId,
          userId: user!.id,
          storyId,
          operation: 'generate',
          totalMs: modelEndedAt - startedAt,
          firstTextMs,
          contextMs: modelStartedAt - startedAt,
          characters: run.characters,
          retried: retried || provider.attempts - priorAttempts > 1,
          modelMs: modelEndedAt - modelStartedAt,
          resultCode: reason === 'finish:stop' && !run.hasProse ? 'no_prose' : reason,
          httpStatus: reason.startsWith('finish') ? 200 : 500,
        })
        if (await run.settle(reason)) throw new GenerationMessage(generationCancelled)
      }
    }
    return chapterStreamResponse(settledStream(), { requestId: input.requestId, onFirstWrite: () => timing.mark('write') })
  } catch (error) {
    console.error('[ai.generate.setup]', error instanceof Error ? error.message : 'unknown')
    if (request.signal.aborted || deadline.aborted || error instanceof GenerationMessage) {
      return run.reject(...generationInterruption(error, request, deadline))
    }
    const failure = classifyAiProviderError(error, { fallbackCode: 'GENERATION_SETUP_FAILED', fallbackStatus: 500 })
    return run.reject(failure.code, failure.status, { cause: error, provider: provider.provider, upstreamStatus: failure.upstreamStatus })
  }
}
