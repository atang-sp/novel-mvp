import { createHash } from 'node:crypto'
import { readRefillContext, refillHandoffPrompt, refillLore, storeRefillPlan } from '@/lib/refill-context'
import { classifyAiProviderError } from '@/lib/app-error-log'
import { applyRetiredPlanDirections, planAtBreakpoint } from '@/lib/scoped-chapter-plan'
import { activeBreakpointDirections, finishContinuation, formatWritingDirections, requestsChapterPlanChange } from '@/lib/chapter-instructions'
import { resolveChapterInstructions } from '@/lib/resolve-chapter-instructions'
import { streamText } from 'ai'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { checkAiAccess } from '@/lib/ai-access'
import { DEFAULT_GENERATION_TEMPERATURE } from '@/lib/ai-config'
import { acquireAiSlot, AiThrottleTimeoutError } from '@/lib/ai-throttle'
import { chapterStreamResponse, GenerationMessage, streamFinishErrorCode } from '@/lib/chapter-stream'
import { chapterLengths, generationTarget, outputTokenBudget } from '@/lib/chapter-lengths'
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
import { generationCancelled } from '@/lib/generation-cancellation'
import { generationDiagnostics, reservationRejection, unassociatedGenerationRejection } from '@/lib/generation-diagnostics'
import { recordLatencyMetric } from '@/lib/latency-metrics'
import { measureContextSections } from '@/lib/context-budget'
import { requestSchema } from '@/lib/generate-request-schema'

const requestIdentity = z.object({ requestId: z.string().uuid(), storyId: z.string().uuid() })

export const maxDuration = 240
export const runtime = 'nodejs'

function sceneProgression(locale: string) {
  if (locale === 'en') return 'Follow the latest requested length and pace, including a quiet scene. Count only new prose. Skip completed beats. Develop the next compatible beat through interaction, choices, actions and consequences. Avoid recap, repeated feelings, padding, forced twists or a formulaic ending. Output only new prose in this chapter.'
  if (locale === 'ja') return '分量と速度は作者の最新の指定を優先し、静かな場面も尊重する。新規本文だけを数え、済んだ展開を繰り返さない。対話と選択、行動とその結果を丁寧に描く。水増しや感情の反復、無理な逆転や締めを避け、この章の新規本文だけを出力する。'
  if (locale === 'zh-TW') return '篇幅只計新增正文，優先遵從作者最新的篇幅與節奏要求，尊重慢寫。略過計畫中已發生的事，展開相容的後續互動、選擇、行動與後果。避免重述、反覆抒情、湊字、強加衝突或反轉、刻意收尾。只輸出本章新增正文。'
  return '篇幅只计新增正文，优先遵从作者最新的篇幅与节奏要求，尊重慢写。略过计划中已发生的事，展开相容的后续互动、选择、行动与后果。避免重述、反复抒情、凑字、强加冲突或反转、刻意收尾。只输出本章新增正文。'
}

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
  // Count planning and queue time against the same deadline and leave time to settle credits.
  const deadline = AbortSignal.timeout((maxDuration - 15) * 1000)
  const baseSignal = AbortSignal.any([request.signal, deadline])
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    const requestId = z.string().uuid().safeParse(request.headers.get('X-Generation-Request-Id')).data
    const accessStage = !authError || authError.name === 'AuthSessionMissingError' ? 'session_missing' : 'session_check'
    return unassociatedGenerationRejection(requestId, 'UNAUTHORIZED', 401, { accessStage })
  }
  const rateCheck = await getSupabaseAdmin().rpc('check_rate_limit', { p_scope: 'generate:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 20 })
  if (rateCheck.data === false) return unassociatedGenerationRejection(undefined, 'RATE_LIMITED', 429)
  const access = await checkAiAccess(user.id, 'generate')
  if (!access.ok) {
    const accessRequestId = z.string().uuid().safeParse(request.headers.get('X-Generation-Request-Id')).data
    return unassociatedGenerationRejection(accessRequestId, access.error, access.status, { userId: user.id, accessStage: access.stage })
  }
  const raw = await request.json().catch(() => null)
  const identity = requestIdentity.safeParse(raw)
  const requestId = z.string().uuid().safeParse(raw?.requestId).data
  if (!identity.success) return unassociatedGenerationRejection(requestId, 'INVALID_REQUEST', 400)
  const parsed = requestSchema.safeParse(raw)
  const { storyId } = identity.data
  const { data: story, error: storyError } = await supabase.from('stories')
    .select('id, premise, long_term_outline, settings, last_memory_sequence, last_allocated_sequence, review_preferences, chapter_visibility_revision, memory_rebuild_from, review_context_version')
    .eq('id', storyId).eq('user_id', user.id).single()
  if (storyError && storyError.code !== 'PGRST116') return unassociatedGenerationRejection(requestId, 'CONTINUITY_CONTEXT_UNAVAILABLE', 503)
  if (!story) return unassociatedGenerationRejection(requestId, 'STORY_NOT_FOUND', 404)
  const diagnostics = generationDiagnostics({ ...identity.data, userId: user.id }, parsed.success && parsed.data.variant ? 'candidate' : parsed.success && (parsed.data.continuation?.trim() || parsed.data.previousRequestId) ? 'continuation' : 'chapter', startedAt)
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
  const needsCarefulReasoning = Boolean(
    latestDirection || instructionState?.continuationThroughEnd?.length || instructionState?.unfinishedContinuation ||
    (hasExplicitInstruction && /不要|不得|禁止|排除|只写|转向|改|暂不|跳过|取消|免去|不写|except|never|must not|skip|cancel/i.test(latestDirection || input.instruction)),
  )

  const reasoning: 'off' | 'low' = needsCarefulReasoning ? 'low' : 'off'

  const tailGap = story.chapter_visibility_revision > 0 && story.last_allocated_sequence > story.last_memory_sequence
  const segments = supabase.from('story_segments')
  const latestChapter = tailGap ? segments.select('sequence, content') : segments.select('sequence')
  const [{ data: latestSegment, error: segmentsError }, { data: allLoreCards, error: loreError }, modelConfig] = await Promise.all([
    latestChapter.eq('story_id', storyId).order('sequence', { ascending: false }).limit(1),
    supabase.from('lore_cards').select('id, name, aliases, category, content, entity_state, pinned, archived').eq('story_id', storyId),
    getAiModel({ purpose: 'generate', ...(reasoning === 'low' ? { reasoning } : {}) })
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
    const defaultProseTarget = Math.round(chapterLengths[input.length].max * 0.9)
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
    } catch {
      return run.reject('CONTINUITY_CONTEXT_UNAVAILABLE', 503, { retryable: true })
    }
    const { references } = selectedContext
    const referencePrompt = formatWritingReferences(references)
    let ensuredPlan: Awaited<ReturnType<typeof ensureChapterPlan>>
    try {
      if (authorInstruction === undefined && (missingPlan || refreshPlan)) {
        const limit = await checkChapterPlanLimit(admin, user.id)
        if (!limit.ok) {
          return run.reject(limit.status === 429 ? 'RATE_LIMITED' : 'RATE_LIMIT_UNAVAILABLE', limit.status)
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
            premise: background, outline: outlineSource, settings, priorEnding, refillGuidance,
            saveRefillPlan: refill && context ? plan => storeRefillPlan(admin, storyId, refill, input.draftId!,
              context.draft?.plan_version ?? null, story.review_context_version, plan) : undefined,
            lengthRange, loreCards: loreCards || [], signal, beforeModel: run.beforeModel,
          })
    } catch { ensuredPlan = { ok: false, error: 'CHAPTER_PLAN_UNAVAILABLE' } }
    if (!ensuredPlan.ok) {
      const code = request.signal.aborted ? 'GENERATION_CONNECTION_INTERRUPTED' : deadline.aborted ? 'GENERATION_TIMEOUT' : ensuredPlan.error
      const status = code === 'CONTINUITY_CONTEXT_PENDING' ? 409
        : code === 'GENERATION_TIMEOUT' || code === 'GENERATION_CONNECTION_INTERRUPTED' ? 408 : 503
      return run.reject(code, status, { retryable: status >= 500 || status === 408 })
    }
    const serialState = SerialStateSchema.safeParse(ensuredPlan.state)
    if (!serialState.success) {
      return run.reject('CHAPTER_PLAN_UNAVAILABLE', 503)
    }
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
      ? prompts.getSystemPrompt({
          suppressDefaultTrope: discipline.suppressDisciplineGuidance,
          recentDisciplineLog: serialState.data.disciplineLog,
          sequence: input.sequence,
        })
      : advancedWritingSystem(locale, { suppressDefaultTrope: discipline.suppressDisciplineGuidance })
    const continuationTask = hasProse ? sameChapterContinuationTask(input.sequence, locale) : ''
    const system = [
      baseSystem,
      sceneProgression(locale),
      target.useDefaultLength && (locale === 'en'
        ? `Unless directed otherwise, plan about ${defaultProseTarget} new characters privately. Give the response to each decision room to unfold before moving on. Do not stop at the first beat.`
        : locale === 'ja' ? `作者の指定がなければ、追加の本文約${defaultProseTarget}文字を目安に配分する。最初の展開で止めず、選択への反応とその先まで描く。`
          : locale === 'zh-TW' ? `作者未指定時，以新增約${defaultProseTarget}字安排場景。第一個節拍完成後，繼續寫出對方的回應、試探和決定帶來的實際變化。不要輸出篇幅規劃。`
            : `作者未指定时，按新增约${defaultProseTarget}字预先分配场景篇幅，直接写正文。不要在第一个节拍完成时停笔，留足篇幅让人物在互动中试探、做决定、面对结果。慢场景可以留在原地，细写态度和关系怎样逐步变化。`),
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
    const formattedMemory = formatWritingMemory(memory, locale, {
      establishedPov,
      negatesPunishment: discipline.negatesPunishment,
      sequence: input.sequence,
      advanced: authorInstruction !== undefined,
    })
    const handoffSearchText = formatHandoffSearchText(memory)
    const priorText = [
      referencePrompt,
      formattedMemory,
      priorEnding && chapterHandoffPrompt(priorEnding),
      refillGuidance,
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
    const outline = writingOutline(settings, outlineSource, locale)
    const chapterPlanText = authorInstruction === undefined
      ? formatChapterPlanForWriting(serialState.data, input.sequence, {
          isWeakReference: hasExplicitInstruction,
          overriddenByLatest: planOverriddenByLatest,
          continuationPlan,
          locale,
        })
      : ''

    const contextMeasurement = measureContextSections([
      { label: 'system', content: system, priority: 1 },
      { label: 'outline', content: outline, priority: 3 },
      { label: 'memory', content: formattedMemory, priority: 2 },
      { label: 'lore', content: loreText, priority: 3 },
      { label: 'existingProse', content: existingProseText, priority: 1 },
      { label: 'priorText', content: priorText, priority: 2 },
      { label: 'chapterPlan', content: chapterPlanText, priority: 3 },
      { label: 'activeDirections', content: activeDirections, priority: 1 },
      { label: 'latestDirection', content: latestDirection, priority: 1 },
    ])
    console.info('[ai.generate.context]', {
      requestId: input.requestId,
      sequence: input.sequence,
      totalChars: contextMeasurement.totalChars,
      sections: contextMeasurement.sections.map(s => ({ label: s.label, chars: s.chars })),
    })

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

    const interrupted = () => run.cancelled ? generationCancelled : request.signal.aborted ? 'aborted' : 'timeout'

    try {
      run.setSlot(await acquireAiSlot(undefined, signal))
    } catch (error) {
      if (signal.aborted) return run.reject(...generationInterruption(error, request, deadline))
      if (error instanceof AiThrottleTimeoutError) {
        console.warn('[ai.generate.throttle]', { requestId: input.requestId, error: error.message })
        return run.reject('SERVER_BUSY', 503, { retryable: true })
      }
      throw error
    }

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
      writingContext: ensuredPlan.continuationPlan || references.length
        ? { ...writingContextForSnapshot(selectedContext), continuationPlan: ensuredPlan.continuationPlan, planChanges: ensuredPlan.planChanges } : undefined,
      system, prompt,
    })
    if (!recorded) return run.reject(promptSnapshotUnavailable, 503, { retryable: true })
    const maxOutputTokens = outputTokenBudget(target.tokens, reasoning)
    await run.beforeModel()
    const modelAbort = new AbortController()
    const priorAttempts = provider.attempts
    const modelStartedAt = Date.now()
    const result = streamText({
      model: provider.model, system, prompt,
      temperature: input.temperature ?? DEFAULT_GENERATION_TEMPERATURE, headers: { 'x-opencode-session': `novel-mvp-story-${story.id}` },
      abortSignal: AbortSignal.any([signal, modelAbort.signal]),
      maxOutputTokens,
      maxRetries: 1,
      onError: () => { /* Stream errors are handled and logged while consuming the result. */ },
    })
    async function* settledStream() {
      let firstTextMs: number | undefined
      let reason = 'stream_incomplete'
      let finishReason: string | undefined
      let totalUsage: unknown
      const failureDetails = () => ({
        finishReason: finishReason ?? null,
        model: provider.modelName,
        reasoning,
        maxOutputTokens,
        sequence: input.sequence,
        ...(totalUsage ? { usage: totalUsage } : {}),
      })
      try {
        for await (const part of result.fullStream) {
          if (part.type === 'text-delta') {
            const { text, truncated } = await run.acceptProse(part.text)
            if (text) {
              firstTextMs ??= Date.now() - startedAt
              yield { ...part, text }
            }
            if (truncated) {
              reason = chapterLengthLimit
              modelAbort.abort()
              throw new GenerationMessage(chapterLengthLimit)
            }
          } else if (part.type === 'error') {
            throw part.error
          } else {
            if (part.type === 'abort') {
              reason = interrupted()
              throw new GenerationMessage(reason === 'timeout' ? 'GENERATION_TIMEOUT' : 'GENERATION_CONNECTION_INTERRUPTED')
            }
            if (part.type === 'finish') {
              finishReason = part.finishReason
              totalUsage = part.totalUsage
              reason = `finish:${finishReason}`
              console.info('[ai.generate.finish]', { requestId: input.requestId, provider: provider.provider, finishReason: part.finishReason, characters: run.characters, elapsedMs: Date.now() - startedAt, usage: part.totalUsage })
            }
            yield part
          }
        }
        const finishError = streamFinishErrorCode(run.hasProse, finishReason)
        if (finishError) {
          diagnostics.streamFailure(finishError, provider.provider, 200, run.characters, undefined, null, failureDetails())
        }
      } catch (error) {
        if (reason !== chapterLengthLimit) {
          reason = signal.aborted ? interrupted() : error instanceof GenerationMessage ? error.message : 'provider_error'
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
        diagnostics.recordUsage(provider.modelName, totalUsage)
        void recordLatencyMetric({
          requestId: input.requestId,
          userId: user!.id,
          storyId,
          operation: 'generate',
          totalMs: modelEndedAt - startedAt,
          firstTextMs,
          contextMs: modelStartedAt - startedAt,
          characters: run.characters,
          retried: provider.attempts - priorAttempts > 1,
          modelMs: modelEndedAt - modelStartedAt,
          resultCode: reason === 'finish:stop' && !run.hasProse ? 'no_prose' : reason,
          httpStatus: reason.startsWith('finish') ? 200 : 500,
        })
        if (await run.settle(reason)) throw new GenerationMessage(generationCancelled)
      }
    }
    return chapterStreamResponse(settledStream(), { requestId: input.requestId })
  } catch (error) {
    console.error('[ai.generate.setup]', error instanceof Error ? error.message : 'unknown')
    if (request.signal.aborted || deadline.aborted || error instanceof GenerationMessage) {
      return run.reject(...generationInterruption(error, request, deadline))
    }
    const failure = classifyAiProviderError(error, { fallbackCode: 'GENERATION_SETUP_FAILED', fallbackStatus: 500 })
    return run.reject(failure.code, failure.status, { cause: error, provider: provider.provider, upstreamStatus: failure.upstreamStatus })
  }
}
