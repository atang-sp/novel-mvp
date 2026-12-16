import { readRefillContext, refillHandoffPrompt, refillLore, type RefillHandoff } from '@/lib/refill-context'
import { type RefillTarget } from '@/lib/refill-target'
import { applyRetiredPlanDirections, planForSaveReview } from '@/lib/scoped-chapter-plan'
import { advancedStoryInstruction } from '@/lib/prompts/advanced'
import { APICallError, generateText, NoObjectGeneratedError, Output, streamText } from 'ai'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { evaluateRequestSchema, revisionGoalSchema, REVIEW_BUDGET_MS, PARAGRAPH_REVIEW_BUDGET_MS, MIN_GENERATION_MS, STREAM_IDLE_MS, MAX_QUEUE_WAIT_MS, PLAN_EVIDENCE_GUIDANCE, preflightMessages, localizedErrorMessage, type Locale } from '@/lib/eval-route-schema'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import {
  CORE_CHAPTER_PROMPT,
  CRITIC_CHAPTER_PROMPT,
  SP_EVAL_RUBRIC_ADDON,
  calibrateLiteraryScores,
  checkNeedsRevision,
  inspectSpChapterQuality,
  isSpEvaluationEnabled,
  missingPlanEvidenceIssues,
  reviewParagraphs,
  validateCriticChapter,
  validateSpEvaluationFindings,
  type ReviewSources,
  type SpEvalFinding,
} from '@/lib/eval-judge'
import { hasRequiredLocalArc, inspectChapter, parseJsonObject, serialPromptState, advancedSerialPromptState, SerialStateSchema, type ContinuityIssue, type SerialState } from '@/lib/serial-continuity'
import { acquireAiRequestGuard } from '@/lib/ai-request-guard'
import { acquireAiSlot, AiThrottleTimeoutError, recordCircuitSuccess, recordCircuitFailure, isProviderFailure } from '@/lib/ai-throttle'
import { hasEarlierParagraph } from '@/lib/paragraph-summary'
import { activeLorePrompt } from '@/lib/lore-activation'
import type { WritingReference } from '@/lib/generation-writing-context'
import { ambiguousReferenceTarget, formatWritingReferences, referenceAliases, selectWritingReferences, verifyWritingReferences,
  withoutReferencedFacts, writingReferenceCatalog, type ReferenceCandidate } from '@/lib/writing-references'
import { serialMemoryCards, writingOutline } from '@/lib/memory-context'
import { chapterEnding } from '@/lib/chapter-handoff'
import { refineParagraphSpan } from '@/lib/refine-patch'
import { PARAGRAPH_REVIEW_PROMPT, paragraphReplacement, validateParagraphReview } from '@/lib/paragraph-review'
import { chapterDirection, instructionStateSchema, instructionsForPrompt, relocateInstructionState, type InstructionSource } from '@/lib/chapter-instructions'
import { instructionStateForReview, resolveChapterInstructions, type ChapterInstructionInput } from '@/lib/resolve-chapter-instructions'
import { EXTRACTION_PROMPT, RequirementExtractionError, REQUIREMENT_REVIEW_PROMPT, REQUIREMENT_SOURCE_REVIEW_PROMPT, addAuthorRequirements, extractAuthorRequirements, hash, requirementChecklistVersion, reviewOriginalRequirements, verifiedPlanOverrides, type Requirement } from '@/lib/author-requirements'
import { ESTABLISHED_FACT_REVIEW_PROMPT, FACT_COMPARISON_INSTRUCTIONS, requiredFactChecks, type FactReviewSources } from '@/lib/established-fact-review'
import { assessFactEvidence, reviewScopePrompt, supplementScopedQuotes, SCOPE_EVIDENCE_PROMPT, FACT_EVIDENCE_SUPPLEMENT_PROMPT } from '@/lib/fact-evidence-supplement'
import { lookupSaveReview, rememberSaveReview } from '@/lib/save-review-cache'
import { issueChapterReceipt } from '@/lib/chapter-receipt'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { classifyAiProviderError, logAppError } from '@/lib/app-error-log'
import { operationDiagnostics, type OperationScope } from '@/lib/operation-diagnostics'
import { recordLatencyMetric } from '@/lib/latency-metrics'

export const maxDuration = 240
export const runtime = 'nodejs'

export async function POST(request: Request) {
  const requestId = resolveRequestId(request)
  const routeStartedAt = Date.now()
  const reviewDeadline = routeStartedAt + REVIEW_BUDGET_MS
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return apiJsonError('UNAUTHORIZED', 401, requestId)
  }

  const parsed = evaluateRequestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return apiJsonError('INVALID_REQUEST', 400, requestId, { extra: { details: parsed.error.flatten() } })
  }

  const submittedText = parsed.data.content || parsed.data.text || ''
  const rawText = submittedText.trim()
  const { revisionSuggestion, paragraph } = parsed.data
  const manualRevisionInstruction = parsed.data.revisionScope && parsed.data.instruction?.trim()
  if (!paragraph && rawText.length < 10) {
    return withRequestId(Response.json({ error: 'TEXT_TOO_SHORT', message: '文字过短，无需质检。', requestId }, { status: 400 }), requestId)
  }
  const targetSpan = paragraph && refineParagraphSpan(rawText, paragraph.number)
  const paragraphEdit = paragraph?.replacement !== undefined ? paragraphReplacement(rawText, paragraph.number, paragraph.replacement) : null
  if (paragraph && (!targetSpan || (paragraph.replacement !== undefined && !paragraphEdit))) {
    return apiJsonError('INVALID_SUGGESTION_PATCH', 422, requestId)
  }

  const paragraphRevisionSource = paragraphEdit && paragraph?.replacement !== undefined
    ? chapterDirection('paragraph-revision', 'revision', paragraph.revisionInstruction,
      { start: paragraphEdit.span.start, end: paragraphEdit.span.start + paragraph.replacement.length })
    : undefined
  const intersectsReviewedParagraph = (range: InstructionSource['range']) =>
    !targetSpan || range === null || range === 'chapter' || (range.start < targetSpan.end && targetSpan.start < range.end)
  const followsEditedParagraph = (range: InstructionSource['range']) =>
    !!paragraphEdit && range !== null && range !== 'chapter' && paragraphEdit.span.end <= range.start

  const savePreflight = parsed.data.purpose === 'save'
  let guard: Extract<Awaited<ReturnType<typeof acquireAiRequestGuard>>, { ok: true }> | undefined
  let failureCode = 'REVIEW_PROVIDER_ERROR'
  let phase: 'context' | 'requirements' | 'paragraph' | 'review' | 'validation' | 'receipt' = 'context'
  let modelCalls = 0
  let modelMs = 0
  let contextMs: number | undefined
  let retried = false
  let reused: boolean | undefined
  let failureStatus: number | undefined
  let resultCode = 'NOT_COMPLETED'
  let blockingRuleIds: string[] = []
  const startedAt = Date.now()
  const diagScope: OperationScope | null = parsed.data.storyId
    ? { requestId, storyId: parsed.data.storyId, userId: user.id }
    : null
  let firstProgress: number | null = null
  let lastProgress: number | null = null
  const trace = z.string().uuid().safeParse(request.headers.get('X-Revision-Trace')).data
  const diag = diagScope ? operationDiagnostics(diagScope, 'eval', startedAt, {
    trace, kind: trace || parsed.data.revisionId || parsed.data.revisionOriginal ? 'revision_check' : parsed.data.purpose ?? 'legacy',
    characters: rawText.length,
  }) : null
  try {
  if (!savePreflight) {
    const acquired = await acquireAiRequestGuard(user.id, 'evaluate')
    if (!acquired.ok) {
      failureStatus = acquired.status
      resultCode = acquired.error
      await logAppError({ requestId, source: 'eval_guard', route: '/api/evaluate', level: acquired.status >= 500 ? 'error' : 'warn', errorCode: acquired.error, httpStatus: acquired.status, userId: user.id, storyId: parsed.data.storyId, details: { accessStage: acquired.stage } })
      return apiJsonError(acquired.error, acquired.status, requestId, { extra: { retryable: acquired.status === 503 } })
    }
    guard = acquired
  }
  let continuityIssues: ContinuityIssue[] = []
  let advanced = false
  let contextComplete = false
  let serialState: SerialState | null = null
  let spTagIds: string[] = []
  let spElementIds: string[] = []
  let scopedReviewPlan: ReturnType<typeof planForSaveReview>
  let chapterPlan: SerialState['chapterPlans'][number] | undefined
  let reviewedMemorySequence = 0
  let reviewedContextVersion = 0
  let reviewPreferencesVersion: number | undefined
  let outputLocale: Locale = parsed.data.locale || 'zh'
  const reviewPreferencesAreCurrent = async () => {
    if (!parsed.data.storyId) return true
    const { data, error } = await supabase.from('stories').select('review_preferences_version')
      .eq('id', parsed.data.storyId).eq('user_id', user.id).maybeSingle()
    if (error || !data) {
      failureCode = 'REVIEW_CONTEXT_UNAVAILABLE'
      throw new Error('Review preferences unavailable')
    }
    const latest = data.review_preferences_version ?? 0
    if (latest === reviewPreferencesVersion) return true
    reviewPreferencesVersion = latest
    failureCode = 'REVIEW_PREFERENCES_CHANGED'
    return false
  }
  const preflightFailure = (code: keyof typeof preflightMessages, issues: ContinuityIssue[] = []) => {
    resultCode = code
    blockingRuleIds = issues.map(issue => issue.code)
    const language = outputLocale === 'zh-TW' ? 1 : outputLocale === 'en' ? 2 : outputLocale === 'ja' ? 3 : 0
    return withRequestId(Response.json({ reviewStatus: 'incomplete', errorCode: code, requestId, retryable: false, base_score: 100,
      evaluations: [], final_score: 0, feedback: preflightMessages[code][language],
      continuityIssues: issues, needsRevision: true, reviewPreferencesVersion }), requestId)
  }
  let savedPremise = ''
  let instructionInput: ChapterInstructionInput = {
    prompt: parsed.data.chapterInstruction ?? (parsed.data.revisionScope ? '' : parsed.data.instruction || ''),
    prompt_request_ids: parsed.data.promptRequestIds ?? [],
    instruction_state: instructionStateForReview(parsed.data.instructionState, submittedText),
  }
  const chapterId = parsed.data.replacementSegmentId ?? parsed.data.draftId
  let effective: Awaited<ReturnType<typeof resolveChapterInstructions>> = {
    sources: [chapterDirection('chapter', 'chapter', instructionInput.prompt)].filter(source => source !== undefined), historyIncomplete: false, writingContexts: [],
  }
  let promptDraftId = chapterId
  let refillHandoff: RefillHandoff | null = null
  let refillGuidance = ''
  let receiptRefill: (RefillTarget & { planVersion: string | null }) | undefined
  let savedChapterInstruction = ''
  let reviewPreferences = ''
  let priorChapterExcerpt = ''
  let revisionOriginal = parsed.data.revisionOriginal || ''
  let reviewingSavedText = false
  let suggestionContext = ''
  let longTermDirection = ''
  let relevantLore = '无'
  let focusedReferences: WritingReference[] = []
  const referenceIdsBySource = new Map<string, string[]>()
  const manuallyPickedBySource = new Map<string, string[]>()
  const referenceCandidates = new Map<string, ReferenceCandidate>()
  if (parsed.data.storyId && parsed.data.sequence) {
    // Read the version before all dependent context reads; issuance checks it again.
    const loadStory = () => supabase.from('stories').select('premise, settings, last_memory_sequence, last_allocated_sequence, memory_rebuild_from, chapter_visibility_revision, review_context_version, review_preferences, review_preferences_version, long_term_outline')
      .eq('id', parsed.data.storyId).eq('user_id', user.id).maybeSingle()
    let storyResult = await loadStory()
    const { splitFromChapterId } = instructionInput.instruction_state ?? {}
    if (savePreflight && !parsed.data.refill && storyResult.data && !parsed.data.replacementSegmentId && parsed.data.draftId &&
      (splitFromChapterId || storyResult.data.chapter_visibility_revision > 0) &&
      advancedStoryInstruction(storyResult.data.settings, storyResult.data.premise ?? '') === undefined) {
      const state = SerialStateSchema.safeParse(storyResult.data.settings?.serialState)
      if (state.success && !state.data.chapterPlans.some(plan => plan.chapter === parsed.data.sequence)) {
        reviewPreferencesVersion = storyResult.data.review_preferences_version ?? 0
        const { prepareDraftChapterPlan } = await import('@/lib/draft-chapter-planning')
        const status = await prepareDraftChapterPlan(getSupabaseAdmin(), {
          ...instructionInput, content: rawText,
          storyId: parsed.data.storyId, userId: user.id, chapterId: parsed.data.draftId,
          sequence: parsed.data.sequence, splitFromChapterId, signal: request.signal,
        }).catch(async (planError) => {
          await logAppError({ requestId, source: 'eval_preflight', route: '/api/evaluate', errorCode: 'DRAFT_CHAPTER_PLAN_FAILED', httpStatus: 503, userId: user.id, storyId: parsed.data.storyId, error: planError })
          return 'unavailable' as const
        })
        if (status !== 'ready') return preflightFailure(status === 'pending' ? 'PREVIOUS_MEMORY_PENDING' : 'CONTINUITY_CONTEXT_PENDING')
        storyResult = await loadStory()
      }
    }
    const story = storyResult.data
    if (storyResult.error) {
      await logAppError({ requestId, source: 'eval_context', route: '/api/evaluate', errorCode: 'STORY_CONTEXT_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId: parsed.data.storyId, error: storyResult.error })
      return savePreflight ? preflightFailure('CONTINUITY_CONTEXT_PENDING') : apiJsonError('STORY_CONTEXT_UNAVAILABLE', 503, requestId)
    }
    if (!story) {
      failureStatus = 404
      resultCode = 'STORY_NOT_FOUND'
      return apiJsonError(resultCode, 404, requestId)
    }
    if (!parsed.data.replacementSegmentId && story.memory_rebuild_from != null) {
      return savePreflight ? preflightFailure('PREVIOUS_MEMORY_PENDING')
        : apiJsonError('CONTINUITY_CONTEXT_PENDING', 409, requestId)
    }
    reviewedContextVersion = story.review_context_version
    reviewPreferences = story.review_preferences || ''
    reviewPreferencesVersion = story.review_preferences_version ?? 0
    const refill = parsed.data.refill
    const context = refill ? await readRefillContext(supabase, getSupabaseAdmin(), parsed.data.storyId, refill, story, parsed.data.draftId) : null
    if (context && !context.ok) return savePreflight && context.code === 'CONTINUITY_CONTEXT_PENDING'
      ? preflightFailure('PREVIOUS_MEMORY_PENDING') : apiJsonError(context.code, context.status, requestId)
    if (context) parsed.data.sequence = context.sequence
    const [priorResult, loreResult] = await Promise.all([
      context ? { data: context.previousSequence ? [{ sequence: context.previousSequence, content: context.previousContent }] : [], error: null } :
      supabase.from('story_segments').select('sequence, content').eq('story_id', parsed.data.storyId)
        .lt('sequence', parsed.data.sequence).order('sequence', { ascending: false }).limit(1),
      supabase.from('lore_cards')
        .select('id, name, aliases, category, content, entity_state, pinned, archived').eq('story_id', parsed.data.storyId),
    ])
    const { data: prior, error: priorError } = priorResult
    const previousSequence = prior?.[0]?.sequence ?? 0
    const nextAllocated = (story.last_allocated_sequence ?? story.last_memory_sequence) + 1
    const settings = context?.settings ?? story.settings ?? {}
    spTagIds = Array.isArray((settings as Record<string, unknown>).tagIds)
      ? ((settings as Record<string, unknown>).tagIds as unknown[]).filter((id): id is string => typeof id === 'string')
      : []
    spElementIds = Array.isArray((settings as Record<string, unknown>).elementIds)
      ? ((settings as Record<string, unknown>).elementIds as unknown[]).filter((id): id is string => typeof id === 'string')
      : []
    longTermDirection = writingOutline(settings, refill || parsed.data.replacementSegmentId ? undefined : story.long_term_outline)
    const authorInstruction = advancedStoryInstruction(story.settings || {}, story.premise || '')
    advanced = authorInstruction !== undefined
    if (!parsed.data.locale) {
      const savedLocale = (story.settings as Record<string, unknown>)?.language
      if (savedLocale === 'zh' || savedLocale === 'zh-TW' || savedLocale === 'en' || savedLocale === 'ja') outputLocale = savedLocale
    }
    let rawState: unknown = settings.serialState
    if (refill && context) {
      refillHandoff = context.handoff
      refillGuidance = refillHandoffPrompt(context.sequence, context.handoff, outputLocale)
      receiptRefill = { ...refill, planVersion: context.draft?.plan_version ?? null }
      if (savePreflight && !advanced && !context.savedPlan) {
        if (loreResult.error) return preflightFailure('CONTINUITY_CONTEXT_PENDING')
        const { prepareRefillPlan } = await import('@/lib/refill-planning')
        const plan = await prepareRefillPlan(getSupabaseAdmin(), refill, context, {
          ...instructionInput, storyId: parsed.data.storyId, userId: user.id, draftId: parsed.data.draftId!,
          premise: story.premise || '', content: rawText, reviewPreferences, memoryRevision: story.chapter_visibility_revision,
          contextVersion: reviewedContextVersion, loreCards: refillLore(loreResult.data || []), signal: request.signal,
        })
        if (!plan.ok) return preflightFailure(plan.error === 'CONTINUITY_CONTEXT_PENDING' ? 'PREVIOUS_MEMORY_PENDING' : 'CHAPTER_PLAN_MISSING')
        rawState = plan.state
        receiptRefill.planVersion = plan.refillPlanVersion ?? receiptRefill.planVersion
      }
    }
    if (parsed.data.replacementSegmentId) {
      const { data: segment } = await supabase.from('story_segments').select('id, content, prompt_used, prompt_request_ids, instruction_state, prompt_draft_id').eq('id', parsed.data.replacementSegmentId).eq('story_id', parsed.data.storyId).eq('sequence', parsed.data.sequence).single()
      if (!segment) return Response.json({ error: 'SEGMENT_NOT_FOUND' }, { status: 404 })
      promptDraftId = segment.prompt_draft_id ?? chapterId
      revisionOriginal = segment.content
      instructionInput = {
        prompt: segment.prompt_used || '', prompt_request_ids: segment.prompt_request_ids ?? [],
        instruction_state: relocateInstructionState(instructionStateSchema.parse(segment.instruction_state ?? {}), segment.content, rawText) ?? {},
      }
      if (paragraph && revisionOriginal.trim() !== rawText) return Response.json({ error: 'SOURCE_CHANGED' }, { status: 409 })
      reviewingSavedText = rawText === revisionOriginal.trim() && !parsed.data.restoreVersionId && !manualRevisionInstruction
      if (revisionSuggestion) {
        const original = revisionOriginal.trim()
        const span = refineParagraphSpan(original, revisionSuggestion.paragraph)
        const before = span && original.slice(span.start, span.end)
        const normalizeNewlines = (text: string) => text.replace(/\r\n?/g, '\n')
        if (!span || !before || !normalizeNewlines(before).includes(normalizeNewlines(revisionSuggestion.quote))) {
          return Response.json({ error: 'SOURCE_CHANGED' }, { status: 409 })
        }
        const prefix = original.slice(0, span.start)
        const suffix = original.slice(span.end)
        const after = rawText.slice(prefix.length, rawText.length - suffix.length)
        if (paragraphReplacement(original, revisionSuggestion.paragraph, after)?.content !== rawText) {
          return Response.json({ error: 'INVALID_SUGGESTION_PATCH' }, { status: 422 })
        }
        instructionInput.instruction_state = relocateInstructionState(instructionStateSchema.parse(segment.instruction_state ?? {}),
          original, rawText, { ...span, replacementLength: after.length }) ?? {}
        suggestionContext = JSON.stringify({ ...revisionSuggestion, before, after })
      }
      if (parsed.data.restoreVersionId) {
        const { data: archived, error } = await supabase.from('story_segment_versions').select('content, instruction_state')
          .eq('story_id', parsed.data.storyId).eq('segment_id', segment.id).eq('id', parsed.data.restoreVersionId).maybeSingle()
        if (error || archived?.content?.trim() !== rawText) return Response.json({ error: 'SOURCE_CHANGED' }, { status: 409 })
        instructionInput.instruction_state = instructionStateForReview(instructionStateSchema.parse(archived.instruction_state ?? {}), archived.content)
      }
      const { data: snapshot } = await getSupabaseAdmin().from('serial_state_snapshots').select('state').eq('story_id', parsed.data.storyId).eq('chapter', previousSequence).single()
      rawState = snapshot?.state
    }
    const revisionText = manualRevisionInstruction || revisionSuggestion?.revisionInstruction
    if (revisionText && parsed.data.revisionId) {
      const range = revisionSuggestion ? refineParagraphSpan(rawText, revisionSuggestion.paragraph) : 'chapter' as const
      if (!range || parsed.data.revisionScope === 'selection') return Response.json({ error: 'INVALID_SUGGESTION_PATCH' }, { status: 422 })
      instructionInput.instruction_state = { ...instructionInput.instruction_state,
        revisions: [...(instructionInput.instruction_state?.revisions ?? []), { id: parsed.data.revisionId, text: revisionText, range }] }
    }
    try {
      effective = await resolveChapterInstructions(supabase, {
        ...instructionInput, storyId: parsed.data.storyId, chapterId: promptDraftId, sequence: parsed.data.sequence,
        premise: story.premise || '', settings, content: rawText, preferences: reviewPreferences,
        memoryRevision: story.chapter_visibility_revision,
      })
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : 'PROMPT_HISTORY_UNAVAILABLE'
      return Response.json({ error: code }, { status: code === 'INVALID_PROMPT_HISTORY' ? 422 : 503 })
    }
    savedPremise = effective.sources.find(source => source.kind === 'premise')?.text || ''
    const stateResult = SerialStateSchema.safeParse(rawState)
    priorChapterExcerpt = chapterEnding(prior?.[0]?.content)
    if (stateResult.success && !advanced) {
      const base = stateResult.data.chapterPlans.find(plan => plan.chapter === parsed.data.sequence)
      scopedReviewPlan = planForSaveReview(refill && !context?.savedPlan ? [] : effective.writingContexts, instructionInput.instruction_state, rawText.length, base)
      effective.sources = applyRetiredPlanDirections(effective.sources, scopedReviewPlan?.retiredDirections)
    }
    savedChapterInstruction = effective.sources.find(source => source.kind === 'chapter')?.text || ''
    if (savePreflight) {
      if (priorError) return preflightFailure('CONTINUITY_CONTEXT_PENDING')
      if ((!refill && (parsed.data.sequence !== nextAllocated || story.last_memory_sequence !== previousSequence)) || !stateResult.success ||
        stateResult.data.lastReviewedChapter !== previousSequence ||
        (previousSequence > 0 && !prior?.[0]?.content?.trim())) return preflightFailure('PREVIOUS_MEMORY_PENDING')
      if (!advanced && !scopedReviewPlan) return preflightFailure('CHAPTER_PLAN_MISSING')
    }
    const { data: loreCards, error: loreError } = loreResult
    if (loreError && !savePreflight) return Response.json({ error: 'LORE_CONTEXT_PENDING' }, { status: 503 })
    // A saved chapter is reviewed against its prior snapshot, never future memory cards.
    const reviewLore = refill || parsed.data.replacementSegmentId
      ? [...refillLore(loreCards || []),
        ...(stateResult.success ? serialMemoryCards(stateResult.data).map(card => ({ ...card, pinned: false })) : [])]
      : (loreCards || []).filter(card => card.name !== '全书连续性档案')
    if (!priorError && stateResult.success) {
      reviewedMemorySequence = refill || parsed.data.replacementSegmentId ? previousSequence : story.last_memory_sequence
      serialState = stateResult.data
      // Legacy directives were inferred from keywords, not explicit user requirements.
      serialState.themeDirectives = []
      if (!advanced) {
        chapterPlan = scopedReviewPlan?.plan
        if (chapterPlan && scopedReviewPlan?.hasScopedPlan) serialState = { ...serialState, chapterPlans: [
          ...serialState.chapterPlans.filter(plan => plan.chapter !== parsed.data.sequence), chapterPlan,
        ] }
        if (parsed.data.replacementSegmentId && !chapterPlan) {
          // A plan added after the prior snapshot belongs to this chapter.
          // Recover it without bringing later facts or character state into the review.
          const currentState = SerialStateSchema.safeParse((story.settings as Record<string, unknown>)?.serialState)
          chapterPlan = currentState.data?.chapterPlans.find(plan => plan.chapter === parsed.data.sequence)
          if (chapterPlan) serialState = { ...serialState, chapterPlans: [...serialState.chapterPlans, chapterPlan] }
        }
      }
      if (!paragraph) continuityIssues = inspectChapter(rawText, serialState, parsed.data.sequence, (prior || []).map(item => item.content), advanced)
      if (savePreflight) {
        const blocking = continuityIssues.filter(issue => issue.blocking)
        if (blocking.length) return preflightFailure('DETERMINISTIC_BLOCKED', blocking)
      }
      try {
        if (!paragraph && await hasEarlierParagraph(getSupabaseAdmin(), parsed.data.storyId, parsed.data.sequence, rawText)) {
          const issue = { code: 'REPEATED_PARAGRAPH', detail: '整段正文与前章重复', blocking: true }
          if (savePreflight) return preflightFailure('DETERMINISTIC_BLOCKED', [issue])
          continuityIssues.push(issue)
        }
      } catch (dupError) {
        await logAppError({ requestId, source: 'eval_context', route: '/api/evaluate', errorCode: 'CONTINUITY_CONTEXT_PENDING', httpStatus: 503, userId: user.id, storyId: parsed.data.storyId, error: dupError })
        return savePreflight ? preflightFailure('CONTINUITY_CONTEXT_PENDING') : apiJsonError('CONTINUITY_CONTEXT_PENDING', 503, requestId)
      }
      const hasHandoff = previousSequence === 0 || Boolean(priorChapterExcerpt) && (!advanced || prior?.[0]?.sequence === previousSequence)
      const reviewedThroughPrevious = serialState.lastReviewedChapter === previousSequence
      contextComplete = hasHandoff && reviewedThroughPrevious && (advanced || !!chapterPlan || reviewingSavedText || (!!refill && !savePreflight)) &&
        (!!refill || !!parsed.data.replacementSegmentId || (story.last_memory_sequence === previousSequence && parsed.data.sequence === nextAllocated))
    }
    if (loreError) {
      await logAppError({ requestId, source: 'eval_context', route: '/api/evaluate', errorCode: 'LORE_CONTEXT_PENDING', httpStatus: 503, userId: user.id, storyId: parsed.data.storyId, error: loreError })
      return savePreflight ? preflightFailure('CONTINUITY_CONTEXT_PENDING') : apiJsonError('LORE_CONTEXT_PENDING', 503, requestId)
    }
    if (serialState) {
      const catalog = writingReferenceCatalog(serialState, parsed.data.sequence, reviewLore)
      const current = new Map(catalog.map(item => [item.id, item]))
      for (const item of catalog) referenceCandidates.set(item.id, item)
      const fromHistory = new Map<string, WritingReference>()
      for (const context of effective.writingContexts) {
        for (const reference of context.references ?? []) {
          fromHistory.set(reference.id, reference)
          if (!referenceCandidates.has(reference.id)) referenceCandidates.set(reference.id, { ...reference, names: [reference.label] })
        }
      }
      const selected = new Set<string>()
      const relevantSources = effective.sources.filter(source => intersectsReviewedParagraph(source.range) || followsEditedParagraph(source.range))
      if (paragraphRevisionSource) relevantSources.push(paragraphRevisionSource)
      for (const source of relevantSources) {
        if (source.range === null || !['chapter', 'opening', 'continuation', 'revision'].includes(source.kind)) continue
        const capture = effective.writingContexts.find(context => context.requestId === source.key && context.referenceBindings?.[source.key]) ??
          effective.writingContexts.find(context => context.referenceBindings?.[source.key])
        const bound = capture?.referenceBindings?.[source.key]
        if (capture?.manualReferenceIds?.length) manuallyPickedBySource.set(source.key, capture.manualReferenceIds)
        // Historical drafts without bindings use the same selector against the
        // current archive. A captured target stays fixed as evidence is rebuilt.
        const ids = bound ?? selectWritingReferences(catalog, source.text).map(item => item.id)
        if (ids.length) referenceIdsBySource.set(source.key, ids)
        for (const id of ids) selected.add(id)
      }
      if (!paragraph) {
        for (const id of fromHistory.keys()) selected.add(id)
        for (const entry of catalog) if (entry.kind === 'promise') selected.add(entry.id)
      }
      const ids = [...selected].slice(0, 24)
      try {
        const verified = await verifyWritingReferences(supabase, parsed.data.storyId, ids.flatMap(id => current.get(id) ?? []))
        const byId = new Map(verified.map(item => [item.id, item]))
        focusedReferences = ids.flatMap<WritingReference>(id => {
          const entry = byId.get(id)
          const old = fromHistory.get(id)
          return entry ? [entry] : old ? [{ ...old, verified: false }] : []
        })
      } catch (refError) {
        await logAppError({ requestId, source: 'eval_context', route: '/api/evaluate', errorCode: 'CONTINUITY_CONTEXT_PENDING', httpStatus: 503, userId: user.id, storyId: parsed.data.storyId, error: refError })
        return savePreflight ? preflightFailure('CONTINUITY_CONTEXT_PENDING') : apiJsonError('CONTINUITY_CONTEXT_PENDING', 503, requestId)
      }
    }
    relevantLore = activeLorePrompt(reviewLore, [rawText, paragraph?.replacement, savedChapterInstruction, manualRevisionInstruction, paragraphRevisionSource?.text].filter(Boolean).join('\n'), card =>
      `${card.name}（${card.category}）：${card.content}${card.entity_state ? `\n当前状态：${JSON.stringify(card.entity_state)}` : ''}`, 4000)
  }
  if (revisionOriginal && parsed.data.revisionSelection && !revisionOriginal.includes(parsed.data.revisionSelection)) {
    return apiJsonError('SOURCE_CHANGED', 409, requestId)
  }

  contextMs = Date.now() - routeStartedAt
  diag?.contextLoaded()

  // Load configuration while the save guard runs. No model request starts before authorization.
  const [acquired, modelConfig] = await Promise.all([
    guard ?? acquireAiRequestGuard(user.id, 'evaluate'),
    getAiModel({ purpose: 'judge' }).then(ai => ({ ai }), (error: unknown) => ({ error })),
  ])
  if (!acquired.ok) {
    failureStatus = acquired.status
    resultCode = acquired.error
    await logAppError({ requestId, source: 'eval_guard', route: '/api/evaluate', level: acquired.status >= 500 ? 'error' : 'warn', errorCode: acquired.error, httpStatus: acquired.status, userId: user.id, storyId: parsed.data.storyId, details: { accessStage: acquired.stage } })
    return apiJsonError(acquired.error, acquired.status, requestId, { extra: { retryable: acquired.status === 503 } })
  }
  guard = acquired
  if ('error' in modelConfig) {
    failureStatus = 503
    resultCode = 'REVIEW_PROVIDER_CONFIG'
    await logAppError({ requestId, source: 'eval_config', route: '/api/evaluate', errorCode: resultCode, httpStatus: 503, userId: user.id, storyId: parsed.data.storyId, error: modelConfig.error })
    return apiJsonError(resultCode, 503, requestId)
  }

  const { ai } = modelConfig
  try {
    const inputInstruction = parsed.data.instruction || ''
    const mirrorsChapterInstruction = parsed.data.chapterInstruction?.trim() === inputInstruction.trim()
    const reviewInstruction = instructionInput.instruction_state?.chapterGoalCleared
      ? manualRevisionInstruction || ''
      : mirrorsChapterInstruction ? savedChapterInstruction : inputInstruction
    const ignoreOldPlan = instructionInput.instruction_state?.planRefreshPending &&
      !scopedReviewPlan?.hasScopedPlan
    if (ignoreOldPlan) chapterPlan = undefined
    const reviewState = serialState && withoutReferencedFacts(serialState, focusedReferences)
    const plan = reviewState && (advanced || chapterPlan || ignoreOldPlan)
      ? advanced ? advancedSerialPromptState(reviewState, parsed.data.sequence!, 4000)
        : serialPromptState(ignoreOldPlan ? { ...reviewState, chapterPlans: [] } : reviewState, parsed.data.sequence!, 4000)
      : undefined
    const extractRequirements = (sources: typeof effective.sources) => sources.length === 0 ? Promise.resolve([]) : extractAuthorRequirements(getSupabaseAdmin(), sources, async (missing, retry) => {
      const remaining = Math.min(60000, reviewDeadline - Date.now() - MIN_GENERATION_MS)
      if (remaining <= 0) throw new Error('Requirement extraction budget exhausted')
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(remaining)])
      signal.throwIfAborted()
      if (retry) retried = true
      if (retry) console.warn('[ai.evaluate.requirements_retry]', { requestId, failures: retry })
      const release = await acquireAiSlot(Math.min(MAX_QUEUE_WAIT_MS, remaining), signal)
      const extractionStart = Date.now()
      try {
        signal.throwIfAborted()
        modelCalls++
        const response = await generateText({
          model: ai.model as Parameters<typeof generateText>[0]['model'],
          output: Output.json(),
          system: retry ? `${EXTRACTION_PROMPT} The previous output failed verification. Include each input version exactly once. Copy every quote directly from that source without editing spacing, punctuation or wording.` : EXTRACTION_PROMPT,
          prompt: JSON.stringify(missing),
          temperature: 0, maxRetries: 0, maxOutputTokens: 8000, abortSignal: signal,
        })
        if (response.finishReason === 'length') return undefined
        if (response.finishReason !== 'stop') throw new Error('Requirement extraction incomplete')
        const extracted = parseJsonObject(response.text) as { sources?: unknown } | null
        return extracted?.sources
      } catch (error) {
        if (error instanceof SyntaxError || NoObjectGeneratedError.isInstance(error)) return undefined
        throw error
      } finally {
        modelMs += Date.now() - extractionStart
        release()
      }
    })
    const canSupplementRequirements = effective.sources.length > 0 && !paragraph
    const checklistVersion = canSupplementRequirements ? requirementChecklistVersion(effective.sources,
      [user.id, parsed.data.storyId, chapterId, parsed.data.sequence, reviewedContextVersion, reviewPreferencesVersion,
        ...(receiptRefill ? [receiptRefill.segmentId, receiptRefill.visibilityVersion, receiptRefill.planVersion] : [])]) : undefined
    const confirmation = parsed.data.requirementConfirmation
    phase = 'requirements'
    let requirements = await extractRequirements(effective.sources)
    diag?.requirementsExtracted()
    if (checklistVersion && confirmation?.version === checklistVersion) {
      const supplemented = addAuthorRequirements(effective.sources, requirements, confirmation.items)
      if (!supplemented) {
        failureStatus = 422
        resultCode = 'INVALID_REQUIREMENT_CONFIRMATION'
        return Response.json({ error: resultCode, reviewPreferencesVersion }, { status: 422 })
      }
      requirements = supplemented
    }
    const isChapterRevision = !!manualRevisionInstruction && !!parsed.data.revisionId && parsed.data.revisionScope === 'chapter'
    const reviewSources: ReviewSources = {
      premise: [savedPremise],
      chapterInstruction: effective.sources.filter(source => ['chapter', 'opening', 'continuation'].includes(source.kind)).map(source => source.text),
      continuation: effective.sources.filter(source => source.kind === 'continuation' && source.range).map(source => source.text),
      instruction: [reviewInstruction],
      revisionInstruction: [...effective.sources.filter(source => source.kind === 'revision').map(source => source.text), revisionSuggestion?.revisionInstruction || ''],
      lore: [relevantLore],
      priorChapter: [priorChapterExcerpt],
      serialFacts: plan ? [
        plan.protagonist || '',
        ...plan.characters.flatMap(character => [character.name, character.role, character.physicalState || '', character.mentalState || '']),
        ...plan.facts.map(fact => fact.value),
        ...plan.timeline.map(event => event.value),
        ...focusedReferences.flatMap(item => item.verified && item.quote ? [item.quote] : []),
      ] : [],
    }
    const reviewFactRequirements = !!parsed.data.storyId && !!parsed.data.sequence && (!!paragraph || !!chapterId && effective.sources.length > 0)
    const factRecords = reviewFactRequirements ? serialState?.facts.filter(fact => plan?.facts.some(item => item.key === fact.key)) ?? [] : []
    const factQuotes: string[] = []
    let remainingFactQuoteChars = 2400
    for (const record of factRecords) {
      const { quote } = record.evidence
      if (quote.length > remainingFactQuoteChars) continue
      factQuotes.push(quote)
      remainingFactQuoteChars -= quote.length
    }
    const focusedById = new Map(focusedReferences.map(item => [item.id, item]))
    const referenceTargetsForRequirement = (item: Requirement) => {
      if (!requiredFactChecks(item)) return []
      const candidates = (referenceIdsBySource.get(item.source.key) ?? []).flatMap(id => referenceCandidates.get(id) ?? [])
      const manual = (manuallyPickedBySource.get(item.source.key) ?? []).filter(id => candidates.some(target => target.id === id))
      const matches = selectWritingReferences(candidates, item.quote)
      const relevantManual = manual.filter(id => matches.some(target => target.id === id))
      if (matches.length) return selectWritingReferences(candidates, item.quote, relevantManual)
      return manual.length ? candidates.filter(target => manual.includes(target.id)) : candidates
    }
    const languageInstruction = outputLocale === 'ja' ? '利用者向けの説明は日本語で書き、引用は原文のままにしてください。' : outputLocale === 'en'
      ? 'Write all user-facing explanations in English. Copy evidence quotes exactly from the story text and keep them in the original language.'
      : outputLocale === 'zh-TW'
        ? '所有面向使用者的說明、評語和細節都請使用繁體中文。證據引文須逐字引用正文，並保留原文語言。'
        : '所有面向使用者的说明、评语和细节都请使用简体中文。证据引文须逐字引用正文，并保留原文语言。'
    const factSources: ((requirement: Requirement) => FactReviewSources) | undefined = reviewFactRequirements ? requirement => {
      const targets = referenceTargetsForRequirement(requirement)
      if (!targets.length) return { ...reviewSources, serialFacts: [...(reviewSources.serialFacts ?? []), ...factQuotes] }
      const entries = targets.map(({ id }) => focusedById.get(id))
      const verified = entries.filter(item => item?.verified)
      return {
        selected: true,
        unavailable: entries.some(item => !item?.verified) || ambiguousReferenceTarget(targets, requirement.quote),
        aliases: referenceAliases([...referenceCandidates.values()], verified.filter(item => item !== undefined)),
        serialFacts: verified.flatMap(item => item?.quote ?? []),
        lore: verified.flatMap(item => item?.kind === 'lore' ? [item.value] : []),
      }
    } : undefined
    const factChecklistFields = (item: Requirement) => {
      const factCount = reviewFactRequirements ? requiredFactChecks(item) : 0
      return factCount ? { factCount, referenceIds: referenceTargetsForRequirement(item).map(target => target.id) } : {}
    }
    const supplementFactEvidence = async (prompt: string, scoped = false) => {
      const deadline = paragraph ? Math.min(reviewDeadline, routeStartedAt + PARAGRAPH_REVIEW_BUDGET_MS + 15_000) : reviewDeadline
      const remaining = Math.min(20_000, deadline - Date.now() - 2000)
      if (request.signal.aborted || remaining < 1000) return null
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(remaining)])
      let release: (() => void) | undefined
      let supplementStart: number | undefined
      try {
        release = await acquireAiSlot(Math.min(2500, remaining), signal)
        signal.throwIfAborted()
        supplementStart = Date.now()
        modelCalls++
        const response = await generateText({
          model: ai.model, output: Output.json(), prompt,
          system: scoped ? SCOPE_EVIDENCE_PROMPT + '\n' + languageInstruction : `${FACT_EVIDENCE_SUPPLEMENT_PROMPT}\n${FACT_COMPARISON_INSTRUCTIONS}\n${languageInstruction}`,
          maxOutputTokens: 4000, maxRetries: 0, temperature: 0, abortSignal: signal,
        })
        if (response.finishReason !== 'stop' || signal.aborted) return null
        return parseJsonObject(response.text)
      } catch {
        console.warn('[eval.fact_supplement]', { code: signal.aborted ? 'ABORTED' : 'UNAVAILABLE' })
        return null
      } finally {
        if (supplementStart !== undefined) modelMs += Date.now() - supplementStart
        release?.()
      }
    }
    async function runStreamWithRetry<T>(
      budgetDeadline: number,
      runAttempt: (ctx: {
        attempt: number
        abortSignal: AbortSignal
        attemptStartedAt: number
        getFirstTextMs: () => number | undefined
        markRetryable: (retryable: boolean) => void
        setCode: (code: string) => void
        onChunk: NonNullable<Parameters<typeof streamText>[0]['onChunk']>
        onError: NonNullable<Parameters<typeof streamText>[0]['onError']>
        throwIfAborted: () => void
      }) => Promise<T>,
      onRetry?: (failedCode: string) => void,
    ): Promise<T> {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const queueBudget = budgetDeadline - Date.now() - MIN_GENERATION_MS
        if (queueBudget <= 0) {
          failureCode = 'REVIEW_TIMEOUT'
          throw new Error('Review budget exhausted before generation')
        }
        const releaseSlot = await acquireAiSlot(queueBudget, request.signal)
        const remaining = budgetDeadline - Date.now()
        if (remaining < MIN_GENERATION_MS) {
          releaseSlot()
          failureCode = 'REVIEW_TIMEOUT'
          throw new Error('Review budget exhausted before generation')
        }
        const attemptAbort = new AbortController()
        const idleTimeout = new DOMException('Review stream stopped making progress', 'TimeoutError')
        const totalTimeout = new DOMException('Review deadline exceeded', 'TimeoutError')
        const attemptStartedAt = Date.now()
        if (attempt > 1) retried = true
        let firstTextMs: number | undefined
        let streamError: unknown
        let retryable = false
        let idleTimer: ReturnType<typeof setTimeout> | undefined
        const startIdleTimer = () => {
          clearTimeout(idleTimer)
          idleTimer = setTimeout(() => attemptAbort.abort(idleTimeout), STREAM_IDLE_MS)
        }
        startIdleTimer()
        const deadlineTimer = setTimeout(() => attemptAbort.abort(totalTimeout), remaining)
        failureCode = 'REVIEW_PROVIDER_ERROR'

        try {
          request.signal.throwIfAborted()
          const result = await runAttempt({
            attempt,
            abortSignal: AbortSignal.any([request.signal, attemptAbort.signal]),
            attemptStartedAt,
            getFirstTextMs: () => firstTextMs,
            markRetryable: value => { retryable = value },
            setCode: code => { failureCode = code },
            onChunk: ({ chunk }) => {
              if ((chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') && chunk.text.trim()) {
                lastProgress = Date.now() - startedAt
                firstProgress ??= lastProgress
                if (chunk.type === 'text-delta') firstTextMs ??= Date.now() - attemptStartedAt
                startIdleTimer()
              }
            },
            onError: ({ error }) => { streamError = error },
            throwIfAborted: () => {
              request.signal.throwIfAborted()
              attemptAbort.signal.throwIfAborted()
              if (streamError) {
                retryable = false
                throw streamError
              }
            },
          })
          recordCircuitSuccess()
          return result
        } catch (error) {
          const cause = streamError ?? error
          const providerError = APICallError.isInstance(cause) ? cause : undefined
          const abortReason = attemptAbort.signal.reason
          if (abortReason === idleTimeout || abortReason === totalTimeout) {
            failureCode = 'REVIEW_TIMEOUT'
            retryable = abortReason === idleTimeout
          } else if (providerError) {
            failureCode = 'REVIEW_PROVIDER_ERROR'
            retryable = providerError.isRetryable && providerError.statusCode !== 429
          }
          if (isProviderFailure(cause)) recordCircuitFailure()
          console.warn('[ai.evaluate.attempt_failed]', {
            attempt, code: failureCode, providerStatus: providerError?.statusCode, firstTextMs,
            elapsedMs: Date.now() - attemptStartedAt, budgetLeftMs: budgetDeadline - Date.now(),
          })
          if (!retryable || attempt === 2 || request.signal.aborted || budgetDeadline - Date.now() <= MIN_GENERATION_MS) throw error
          onRetry?.(failureCode)
        } finally {
          clearTimeout(idleTimer)
          modelMs += Date.now() - attemptStartedAt
          clearTimeout(deadlineTimer)
          releaseSlot()
        }
      }
      throw new Error('Review failed after retry')
    }

    if (paragraph && targetSpan) {
      // Later scoped requirements may cite the paragraph being rewritten as their historical evidence.
      const applicable = requirements.filter(item => intersectsReviewedParagraph(item.source.range) ||
        (followsEditedParagraph(item.source.range) && requiredFactChecks(item) > 0))
      const edited = paragraphEdit
      const revisedRequirements = edited && paragraph.replacement ? applicable.map(item => {
        if (item.source.range === 'chapter' || !item.source.range) return item
        const id = '00000000-0000-4000-8000-000000000000'
        const range = relocateInstructionState({ ranges: { [id]: item.source.range } }, rawText, edited.content,
          { ...targetSpan, replacementLength: paragraph.replacement!.length })?.ranges?.[id] ?? null
        return { ...item, source: { ...item.source, range } }
      }) : applicable
      const additional = paragraphRevisionSource ? await extractRequirements([paragraphRevisionSource]) : []
      const afterRequirements = [...revisedRequirements, ...additional]
      const needsFactEvidence = [...applicable, ...additional].some(requiredFactChecks)
      const paragraphChecklist = (list: Requirement[]) => list.map(item => ({
        id: item.id, quote: item.quote, range: item.source.range, ...factChecklistFields(item),
      }))
      phase = 'paragraph'
      const before = rawText.slice(targetSpan.start, targetSpan.end)
      const precedingText = rawText.slice(Math.max(0, targetSpan.start - 2500), targetSpan.start)
      const followingText = rawText.slice(targetSpan.end, targetSpan.end + 2500)
      const chapterInstruction = savedChapterInstruction || reviewInstruction
      const paragraphDeadline = Math.min(reviewDeadline, routeStartedAt + PARAGRAPH_REVIEW_BUDGET_MS)
      const { result, reported } = await runStreamWithRetry(paragraphDeadline, async ({ abortSignal, markRetryable, setCode, onChunk, onError, throwIfAborted }) => {
        modelCalls++
        const response = streamText({
          model: ai.model,
          output: Output.json(),
          system: `${PARAGRAPH_REVIEW_PROMPT}\n${languageInstruction}
${REQUIREMENT_REVIEW_PROMPT}
Return beforeRequirementFindings and afterRequirementFindings (when a replacement is supplied) for the corresponding checklists. Use exact evidence from the applicable full version. The after version differs from the before version only at the supplied paragraph.${needsFactEvidence ? `\n${FACT_COMPARISON_INSTRUCTIONS}\nPut each factChecks array inside its matching beforeRequirementFindings or afterRequirementFindings entry. Use the updated ranges in afterRequirements for the after version.` : ''}`,
          prompt: JSON.stringify({
            premise: savedPremise, chapterInstruction, reviewPreferences, lore: relevantLore,
            plan, priorChapter: priorChapterExcerpt, precedingText, followingText,
            ...(refillGuidance && { refillTransition: refillGuidance }),
            ...(needsFactEvidence && { serialFactQuotes: factQuotes, referencedFacts: formatWritingReferences(focusedReferences, true) }),
            paragraph: paragraph.number, before, after: paragraph.replacement,
            revisionInstruction: paragraph.revisionInstruction,
            authorSources: instructionsForPrompt(effective.sources),
            ...(applicable.length || additional.length ? {
              chapter: rawText,
              beforeRequirements: paragraphChecklist(applicable),
              afterRequirements: edited ? paragraphChecklist(afterRequirements) : undefined,
            } : {}),
          }),
          temperature: 0.1, maxOutputTokens: 6000, maxRetries: 0,
          abortSignal,
          onChunk,
          onError,
        })
        const responseText = await response.text
        const finishReason = await response.finishReason
        throwIfAborted()
        if (finishReason === 'length') {
          setCode('REVIEW_OUTPUT_TRUNCATED')
          markRetryable(true)
          throw new Error('Paragraph review output token limit reached')
        }
        if (finishReason !== 'stop' || !responseText.trim()) {
          setCode(finishReason === 'content-filter' || !responseText.trim() ? 'REVIEW_EMPTY_OUTPUT' : 'REVIEW_PROVIDER_ERROR')
          markRetryable(finishReason !== 'content-filter')
          throw new Error('Paragraph review incomplete')
        }
        markRetryable(true)
        setCode('REVIEW_INVALID_JSON')
        const parsedReport = parseJsonObject(responseText) as { beforeRequirementFindings?: unknown; afterRequirementFindings?: unknown }
        setCode('REVIEW_INVALID_EVIDENCE')
        const validated = validateParagraphReview(parsedReport, before, paragraph.replacement, {
          ...reviewSources, chapterInstruction: [chapterInstruction], instruction: [], continuation: [], surroundingText: [precedingText, followingText],
        })
        return { result: validated, reported: parsedReport }
      })
      const [previous, revised] = await assessFactEvidence([
        { version: 'before', requirements: applicable, reported: reported.beforeRequirementFindings, content: rawText },
        ...(edited ? [{ version: 'after' as const, requirements: afterRequirements, reported: reported.afterRequirementFindings, content: edited.content }] : []),
      ], factSources, outputLocale, supplementFactEvidence)
      if (previous.length) result.before.requirementFindings = previous
      if (revised && result.after) {
        if (revised.length) result.after.requirementFindings = revised
        const missed = new Set(previous.filter(item => item.status === 'unmet').map(item => item.id))
        const missedNow = new Set(revised.filter(item => item.status === 'unmet').map(item => item.id))
        const addedIds = new Set(additional.map(item => item.id))
        result.requirementsComplete = [...previous, ...revised].every(item => item.status !== 'unverified')
        if (additional.length) result.instructionMet = revised.filter(item => addedIds.has(item.id)).every(item => item.status === 'met')
        result.introducedBlocking ||= [...missedNow].some(id => !missed.has(id))
        result.resolvedBlocking ||= [...missed].some(id => !missedNow.has(id))
      }
      if (!await reviewPreferencesAreCurrent()) {
        failureStatus = 409
        resultCode = 'REVIEW_PREFERENCES_CHANGED'
        return Response.json({ error: resultCode, reviewPreferencesVersion }, { status: 409 })
      }
      resultCode = 'PARAGRAPH_COMPLETE'
      return Response.json({ ...result, reviewPreferencesVersion })
    }
    const revisionContext = suggestionContext
      ? `[单条批注与对应段落的修订前后对照]\n${suggestionContext}\n请照常完成整章评审，并重点核查改后段落是否引入或加重硬伤。批注是编辑建议，revisionInstruction 是用户提供的该段修订要求。已存在且未被加重的问题继续写入整章评审。\n`
      : revisionOriginal && (parsed.data.revisionScope || parsed.data.revisionSelection || rawText !== revisionOriginal.trim())
        ? `[修订范围]\n${parsed.data.revisionScope || '未指定'}\n[修订前正文]\n${revisionOriginal}\n${parsed.data.revisionSelection ? `[允许修改的原文片段]\n${parsed.data.revisionSelection}\n` : ''}比较修订前后，核查本次要求、指定保留内容及范围外是否出现未经要求的实质改动。\n` : ''
    const revisionAdherenceGuidance = manualRevisionInstruction
      ? `[本次修订的要求与需保留的内容]
${manualRevisionInstruction}
requestAdherence 必须在指定范围内逐项核查上述要求。范围外原有内容不计为违反本次排除要求，并须检查范围外是否被擅自改动。
范围内冲突的旧写法要求以本次要求为准，不因删去被明确排除的内容而扣分。只有改稿落实全部要求、保留指定内容且未漏掉无关的必要情节时，才返回 followed=true。
明确排除的内容即使换成同义词、间接描写或相同情节，仍应判为未落实。followed=false 时，basis.source 必须是 "instruction"，basis.quote 逐字引用未落实的要求，detail 指出遗漏或引用改稿里仍有冲突的原句。`
      : 'requestAdherence 只核查适用的明确要求；有依据的遗漏或违背才设 followed 为 false，说明要求如何适用并附 basis。'
    const scopes = new Map<string, { start: number; end: number }>()
    let remainingScopeText = 50000
    for (const { source: { range } } of requirements) {
      if (!range || range === 'chapter' || range.end - range.start > remainingScopeText) continue
      const key = `${range.start}:${range.end}`
      if (scopes.has(key)) continue
      scopes.set(key, range)
      remainingScopeText -= range.end - range.start
    }
    const factOutputGuidance = reviewFactRequirements
      ? '\n逐项返回 requirementFindings。依赖既定事实的要求须附 factChecks。所有以 Quote 结尾的字段只填可以在所引原文找到的逐字短引文。'
      : ''
    const sourceReviewOutput = effective.sources.length
      ? '\n返回逐条核查 requirementFindings，并必须返回 unlistedRequirements 数组。回看指令原文后确实没有漏列项时填 []。'
      : ''
    const coreReview = savePreflight && !manualRevisionInstruction && !revisionSuggestion
    const reviewPrompt = `[用户保存的原始设定]
${savedPremise || '无'}

[本章创作指令]
${savedChapterInstruction || '无单独指令'}
${longTermDirection ? `\n${longTermDirection}\n` : ''}

${manualRevisionInstruction ? `[本次修订要求（详细核查见正文后方）]\n${manualRevisionInstruction}\n\n` : `[用户本次明确指令]\n${reviewInstruction || '无单独指令'}\n\n`}[作品质检偏好]
${reviewPreferences || '无'}

${revisionContext}[相关设定卡]
${relevantLore}

[上一章结尾]
${priorChapterExcerpt || '无'}
${priorChapterExcerpt ? '核对本章与上一章已经确立的状态是否衔接。跨章硬伤须同时引用本章原句与上一章结尾，后者可用 basis.source=priorChapter 或 priorQuote 标注。允许正文明确交代状态变化。' : ''}

${advanced ? '[已确立的故事事实]' : '[全书约束及本章计划]'}
${plan ? JSON.stringify(plan) : '无'}
${focusedReferences.length ? formatWritingReferences(focusedReferences, true) + '\n' : ''}
${factQuotes.length ? `[故事档案的已存原文摘录（serialFacts）]\n${JSON.stringify(factQuotes)}\n` : ''}
[本章正文（段落编号仅供定位，不属于正文）]
${reviewParagraphs(rawText).map((paragraph, index) => `[P${index + 1}] ${paragraph}`).join('\n\n')}

${revisionAdherenceGuidance}
${isChapterRevision ? '同时比较原稿与改稿，独立判断改稿是否实现了修订目标。返回 revisionGoal {status:"met"|"unmet"|"unverified",detail,evidence}。detail 解释具体变化，met 须附逐字摘自改稿的 evidence。' : ''}
[生效指令原文及适用范围]
${JSON.stringify(instructionsForPrompt(effective.sources))}
[适用范围对应的逐字正文]
${reviewScopePrompt(scopes, rawText, coreReview)}
[逐条核查清单]
${JSON.stringify(requirements.map(item => {
  return { id: item.id, quote: item.quote, sourceKey: item.source.key, source: item.source.kind, scope: item.source.range, ...factChecklistFields(item) }
}))}
${effective.sources.length ? REQUIREMENT_SOURCE_REVIEW_PROMPT : ''}
${REQUIREMENT_REVIEW_PROMPT}
${coreReview ? '核对每条清单时，只能从与其 scope 对应的逐字正文中复制 evidence，范围外的前因可用于理解，不能拿后文作为前段证据。按清单里的来源引用依据，续写要求使用 basis.source="continuation"，原句复制到 basis.quote。' : ''}
${focusedReferences.length ? '逐条核查有 referenceIds 的条目时，须比对这些对象的当前原文。用已核实条目的 quote，设定卡使用 value。对象或来源无法确定时填 unverified。' : ''}
${reviewFactRequirements ? ESTABLISHED_FACT_REVIEW_PROMPT + '\n' : ''}只给有明确问题的段落写批注，最多 12 条，严重问题优先；${coreReview ? '' : '每个有批注的段落给一次三项评分。'}引用从目标段逐字复制，优先用 30 字以内的原句。
plotEvidence.quote 复制能证明剧情推进的原句，找不到时留空。${advanced ? '作者允许静态场景、抒情和氛围段落。仅缺少情节推进不足以判为硬伤。' : ''}人物的认知、关系、风险或行动方向发生实质变化，也可作为推进证据。resolvedPromises 只填写已兑现承诺的原 ID 和原句。
${chapterPlan ? `
本章有计划，须填写 planEvidence。objectiveQuote 引用目标推进或完成的原句。beats 和 requiredPayoffs 按计划原文顺序逐项列出，beat/payoff 字段与计划完全一致。找不到证据的 quote 留空。${PLAN_EVIDENCE_GUIDANCE}
若经作者确认或生效的本章指令、修订要求或覆盖后续正文的续写改向指令明确改变了本章走向，并实质取代了尚未完成的计划项，请勿以 PLAN_NOT_FULFILLED 阻断本章，而应在 planOverrides 中按要求报告（填写被取代的计划 item、对应的 requirementId、quote 以及实际正文的 replacementQuote）。
${scopedReviewPlan?.hasScopedPlan ? `[计划项的适用范围（UTF-16，半开区间）]
${JSON.stringify(scopedReviewPlan.promptScopes)}
新的计划项只用适用范围内的正文作证。保留的已完成事项可以用断点前的正文。` : ''}
计划目标：${chapterPlan.objective}
计划节拍：${JSON.stringify(chapterPlan.beats)}
必需回收点：${JSON.stringify(chapterPlan.requiredPayoffs)}` : ''}`
    let reported: { requirementFindings?: unknown; unlistedRequirements?: unknown; requirementConflict?: unknown; planOverrides?: unknown; revisionGoal?: unknown } = {}
    let evidenceGap = false
    let refillHandoffIssues: ContinuityIssue[] = []
    const reviewScopedRequirements = savePreflight && effective.sources.length > 0 &&
      (scopedReviewPlan?.hasScopedPlan || focusedReferences.some(item => item.kind !== 'promise'))
    const checklistOutput = effective.sources.length
      ? '先完整输出 requirementFindings（逐个填写清单 ID）及 unlistedRequirements（无漏项用 []），再输出核查结果、计划证据和批注。两数组是必填字段。\n' : ''
    const spEnabled = isSpEvaluationEnabled({
      tagIds: spTagIds,
      elementIds: spElementIds,
      disciplineLog: serialState?.disciplineLog,
    })
    const system = `${checklistOutput}${coreReview ? CORE_CHAPTER_PROMPT : `${CRITIC_CHAPTER_PROMPT}${spEnabled ? `\n${SP_EVAL_RUBRIC_ADDON}` : ''}`}\n\n${languageInstruction}${factOutputGuidance}${sourceReviewOutput}`
    const basePrompt = [reviewPrompt, refillGuidance, refillHandoff && (outputLocale === 'en'
      ? 'Return refillHandoffIssues (an array, empty if consistent). For each definite transition conflict give detail, draftQuote copied verbatim from this chapter, and nextQuote copied verbatim from the transition target. Allow an explained transition.'
      : '返回 refillHandoffIssues 数组，无衔接冲突则为空。每个明确冲突包括 detail、逐字引用本章的 draftQuote、逐字引用后章衔接目标的 nextQuote。允许正文明确交代过渡。')].filter(Boolean).join('\n\n')
    const cacheKey = coreReview && contextComplete && chapterId && !reviewingSavedText && !parsed.data.revisionOriginal
      ? hash(JSON.stringify([user.id, parsed.data, chapterId, reviewedContextVersion, reviewedMemorySequence,
        reviewPreferencesVersion, instructionInput, effective.sources, receiptRefill, ai.provider, ai.modelName, system, basePrompt]))
      : undefined
    const cachedJson = cacheKey && lookupSaveReview(cacheKey)
    const cached: { review: unknown; scoped?: { key: string; response: unknown } } | undefined =
      cachedJson ? JSON.parse(cachedJson) : undefined
    let freshReview: unknown
    let scopedResponse: { key: string; response: unknown } | undefined
    const validateReview = (parsedReview: unknown) => {
      const reportedComments = (parsedReview as { paragraphComments?: unknown })?.paragraphComments
      if (coreReview && !Array.isArray(reportedComments)) throw new Error('Missing continuity check')
      const blockers = Array.isArray(reportedComments) ? reportedComments.filter(item => item?.severity === 'blocking').length : 0
      const reviewed = validateCriticChapter(parsedReview, rawText, chapterPlan, reviewSources, reviewingSavedText || coreReview)
      if (spEnabled) {
        const modelSpFindings = validateSpEvaluationFindings((parsedReview as { spEvaluation?: unknown })?.spEvaluation, rawText)
        const deterministicSpFindings = inspectSpChapterQuality(rawText, serialState, parsed.data.sequence ?? 1, {
          expectExecution: chapterPlan?.disciplineBeat === 'scene',
        })
        const combined: SpEvalFinding[] = []
        const seenSp = new Set<string>()
        for (const item of [...deterministicSpFindings, ...modelSpFindings]) {
          const key = `${item.dimension}::${item.quote}`
          if (seenSp.has(key)) continue
          seenSp.add(key)
          combined.push(item)
        }
        reviewed.spEvaluation = { enabled: true, findings: combined }
      } else {
        delete reviewed.spEvaluation
      }
      evidenceGap = blockers !== reviewed.paragraphComments?.filter(item => item.severity === 'blocking').length
      const adherence = reviewed.requestAdherence
      if (manualRevisionInstruction && !parsed.data.revisionId && (!adherence || (!adherence.followed && adherence.basis?.source !== 'instruction'))) {
        throw new Error('Missing verified adherence verdict for the requested revision')
      }
      if (manualRevisionInstruction && adherence?.followed) {
        const conflict = reviewed.paragraphComments?.find(comment => comment.severity === 'blocking' && comment.basis?.source === 'instruction')
        if (conflict) reviewed.requestAdherence = { followed: false, detail: conflict.issue, basis: conflict.basis }
      }
      reported = parsedReview as typeof reported
      if (reviewScopedRequirements && (!Array.isArray(reported.requirementFindings) || !Array.isArray(reported.unlistedRequirements))) {
        throw new Error('Missing requirement findings or unlisted requirements')
      }
      if (refillHandoff) {
        const issues = z.array(z.object({
          detail: z.string().trim().min(1).max(800),
          draftQuote: z.string().trim().min(3).max(300),
          nextQuote: z.string().trim().min(3).max(300),
        })).max(10).parse((parsedReview as { refillHandoffIssues?: unknown }).refillHandoffIssues)
        const next = refillHandoff
        refillHandoffIssues = issues.map(issue => {
          if (!rawText.includes(issue.draftQuote) || !next.excerpt.includes(issue.nextQuote)) {
            throw new Error('Invalid refill transition evidence')
          }
          return {
            code: 'REFILL_HANDOFF_CONFLICT', detail: issue.detail, evidence: issue.draftQuote,
            downstream: { sequence: next.sequence, quote: issue.nextQuote }, blocking: true,
          }
        })
      }
      return reviewed
    }
    let correction = ''
    phase = 'review'
    request.signal.throwIfAborted()
    reused = coreReview ? !!cachedJson : undefined
    if (!reused) diag?.modelStarted()
    const modelReview = cached ? validateReview(cached.review) : await runStreamWithRetry(reviewDeadline, async ({ attempt, abortSignal, attemptStartedAt, getFirstTextMs, markRetryable, setCode, onChunk, onError, throwIfAborted }) => {
      modelCalls++
      const response = streamText({
        model: ai.model,
        output: Output.json(),
        system, prompt: correction ? basePrompt + '\n\n' + correction : basePrompt,
        temperature: 0.1,
        maxOutputTokens: 8000,
        abortSignal,
        maxRetries: 0,
        onChunk,
        onError,
      })
      const fullText = await response.text
      const finishReason = await response.finishReason
      const usage = await response.usage
      throwIfAborted()
      console.info('[ai.evaluate.finish]', { storyId: parsed.data.storyId, sequence: parsed.data.sequence, contentHash: createHash('sha256').update(rawText).digest('hex').slice(0, 16), provider: ai.provider, model: ai.modelName, attempt, finishReason, usage, firstTextMs: getFirstTextMs(), attemptMs: Date.now() - attemptStartedAt, elapsedMs: Date.now() - startedAt })
      if (finishReason === 'length') {
        setCode('REVIEW_OUTPUT_TRUNCATED')
        markRetryable(true)
        throw new Error('Review output token limit reached')
      }
      if (finishReason === 'content-filter' || !fullText.trim()) {
        setCode('REVIEW_EMPTY_OUTPUT')
        markRetryable(finishReason !== 'content-filter')
        throw new Error('No review output returned')
      }
      if (finishReason !== 'stop') {
        markRetryable(true)
        throw new Error('Review stream ended before successful completion')
      }
      // Only parse and validate a complete model response.
      markRetryable(true)
      let clean = fullText.trim()
      if (clean.startsWith('```json')) clean = clean.substring(7)
      if (clean.startsWith('```')) clean = clean.substring(3)
      if (clean.endsWith('```')) clean = clean.substring(0, clean.length - 3)

      setCode('REVIEW_INVALID_JSON')
      const parsedReview: unknown = JSON.parse(clean.trim())
      setCode('REVIEW_INVALID_EVIDENCE')
      const reviewed = validateReview(parsedReview)
      if (cacheKey) freshReview = parsedReview
      return reviewed
    }, failedCode => {
      if (failedCode === 'REVIEW_OUTPUT_TRUNCATED' || failedCode === 'REVIEW_INVALID_JSON' || failedCode === 'REVIEW_INVALID_EVIDENCE') {
        correction = `\n\n[重试提醒] 返回完整 JSON。${coreReview ? '完整核查硬性条件，逐字核对冲突双方引文。' : 'literaryScores 包含三个 0–100 整数。'}${chapterPlan ? 'planEvidence 按计划原文逐项列出节拍与回收点，缺少证据时填空字符串。' : ''}${reviewScopedRequirements ? '必须填写 requirementFindings 及 unlistedRequirements 数组。' : ''}所有引用逐字复制原文，resolvedPromises 只列可核证的已兑现承诺。${isChapterRevision ? '返回 revisionGoal，判定为 met 时逐字引用改稿。' : manualRevisionInstruction ? '返回 requestAdherence，未落实时逐字引用本次要求并使用 basis.source="instruction"。' : ''}解释和引文保持简短，批注只列最重要的问题。`
      }
    })
    phase = 'validation'
    diag?.modelCompleted(reused ? 'reused' : modelReview ? 'ok' : 'failed')
    if (diag) {
      const rawComments = Array.isArray((reported as { paragraphComments?: unknown })?.paragraphComments)
        ? ((reported as { paragraphComments: unknown[] }).paragraphComments).length : 0
      diag.reviewQuality({
        jsonValid: !!reported,
        evidenceValid: !!modelReview,
        rubricIncomplete: modelReview?.rubricIncomplete === true,
        scorePending: modelReview?.scorePending === true,
        paragraphCommentsTotal: rawComments,
        paragraphCommentsKept: modelReview?.paragraphComments?.length ?? 0,
        paragraphCommentsDropped: Math.max(0, rawComments - (modelReview?.paragraphComments?.length ?? 0)),
        highScoreUnverified: modelReview?.unverifiedHighScores?.length ?? 0,
      })
    }
    if (refillHandoff && modelReview) continuityIssues.push(...refillHandoffIssues)
    if (!modelReview) throw new Error('Review validation failed')
    const evalResult = modelReview
    if (evalResult.planEvidence && scopedReviewPlan?.hasScopedPlan) {
      evalResult.planEvidence = scopedReviewPlan.scopeEvidence(evalResult.planEvidence, rawText)
    }
    const evidence = evalResult.plotEvidence
    if (!evidence) throw new Error('Missing plot evidence')
    // A fulfilled chapter plan is itself plot progression: the judge sometimes
    // quotes every plan beat yet still leaves the general plot quote empty,
    // which used to trip the NO_PLOT_PROGRESS gate on clearly advancing
    // chapters. Fall back to a validated plan quote before declaring the
    // chapter static; quotes here are already verified verbatim.
    const planProgressQuote = evalResult.planEvidence?.objectiveQuote || evalResult.planEvidence?.beats.find(item => item.quote)?.quote
    if (!evidence.quote && planProgressQuote) evidence.quote = planProgressQuote
    const sourceReview = reviewOriginalRequirements(effective.sources, requirements, reported)
    requirements = sourceReview.requirements
    const protectedQuotes = evalResult.paragraphComments?.flatMap(comment =>
      comment.severity === 'blocking' && comment.basis?.kind === 'requirement' ? [comment.basis.quote] : []) ?? []
    if (evalResult.requestAdherence?.followed === false && evalResult.requestAdherence.basis) {
      protectedQuotes.push(evalResult.requestAdherence.basis.quote)
    }
    const [factFindings] = await assessFactEvidence([
      { version: 'chapter', requirements, reported: sourceReview.findings, content: rawText },
    ], factSources, outputLocale, contextComplete && sourceReview.complete && !sourceReview.conflict ? supplementFactEvidence : undefined, protectedQuotes)
    const findings = coreReview && contextComplete && sourceReview.complete && !sourceReview.conflict && !evidenceGap
      ? await supplementScopedQuotes({ version: 'chapter', requirements, reported: sourceReview.findings, content: rawText },
        factFindings, protectedQuotes, async prompt => {
          // Reuse only the response to the identical scoped request. The
          // verifier still checks each citation before a new receipt is issued.
          const key = hash(SCOPE_EVIDENCE_PROMPT + prompt)
          if (cached?.scoped?.key === key) return cached.scoped.response
          const response = await supplementFactEvidence(prompt, true)
          scopedResponse = { key, response }
          return response
        })
      : factFindings
    evalResult.requirementFindings = findings
    evalResult.requirementConflict = sourceReview.conflict
    const softRevision = isChapterRevision && !requirements.some(item => item.source.key === parsed.data.revisionId)
    if (parsed.data.revisionId && manualRevisionInstruction) {
      const ids = new Set(requirements.filter(item => item.source.key === parsed.data.revisionId).map(item => item.id))
      const revisionFindings = evalResult.requirementFindings.filter(item => ids.has(item.id))
      const missed = revisionFindings.find(item => item.status !== 'met')
      evalResult.requestAdherence = revisionFindings.length ? {
        followed: !missed, detail: missed?.detail || revisionFindings[0].detail,
        ...(missed && { basis: { kind: 'requirement' as const, source: 'instruction' as const, quote: missed.quote } }),
      } : undefined
    }
    if (softRevision) {
      const goal = revisionGoalSchema.safeParse(reported.revisionGoal).data
      const evidence = goal?.evidence && rawText.includes(goal.evidence) ? goal.evidence : undefined
      evalResult.revisionGoal = goal && (goal.status !== 'met' || evidence && !!revisionOriginal && revisionOriginal.trim() !== rawText)
        ? { ...goal, evidence } : { status: 'unverified', detail: '' }
    }
    const preserveUnmatched = (basis: { quote: string }, detail: string) => {
      const findings = evalResult.requirementFindings!
      const known = findings.filter(item => item.quote.includes(basis.quote) || basis.quote.includes(item.quote))
      if (known.length) return known.some(item => item.status !== 'met')
      const source = [...effective.sources].reverse().find(item => item.text.includes(basis.quote))
      if (!source) return true
      findings.push({ id: hash(JSON.stringify([source.key, basis.quote])).slice(0, 24), quote: basis.quote,
        sourceKey: source.key, source: source.kind, range: source.range, detail, status: 'unverified' })
      return true
    }
    evalResult.paragraphComments = evalResult.paragraphComments?.filter(comment =>
      comment.severity !== 'blocking' || comment.basis?.kind !== 'requirement' || preserveUnmatched(comment.basis, comment.issue))
    if (!manualRevisionInstruction && evalResult.requestAdherence?.followed === false && evalResult.requestAdherence.basis &&
      !preserveUnmatched(evalResult.requestAdherence.basis, evalResult.requestAdherence.detail)) delete evalResult.requestAdherence
    evalResult.instructionHistoryIncomplete = effective.historyIncomplete
    if (chapterPlan && evalResult.planEvidence) {
      const { objectiveQuote, beats, requiredPayoffs } = evalResult.planEvidence
      const outstanding = [
        ...(!objectiveQuote ? [chapterPlan.objective] : []),
        ...beats.flatMap(item => item.quote ? [] : [item.beat]),
        ...requiredPayoffs.flatMap(item => item.quote ? [] : [item.payoff]),
      ]
      evalResult.planOverrides = verifiedPlanOverrides(scopedReviewPlan?.hasScopedPlan ? undefined : reported.planOverrides, requirements,
        evalResult.requirementFindings, outstanding, rawText)
      continuityIssues.push(...missingPlanEvidenceIssues(chapterPlan, evalResult.planEvidence, outputLocale,
        new Set(evalResult.planOverrides.map(item => item.item))))
    }
    if (serialState && parsed.data.sequence) {
      const due = serialState.promises.filter(item => !item.resolvedBy && item.dueChapter <= parsed.data.sequence!)
      for (const item of due) if (!evidence.resolvedPromises.some(paid => paid.id === item.id && !!paid.quote && rawText.includes(paid.quote))) continuityIssues.push({ code: 'OVERDUE_PROMISE', detail: item.description, evidence: item.evidence.quote, blocking: true })
      if (!advanced && hasRequiredLocalArc(serialState) && parsed.data.sequence >= serialState.localArc.dueChapter && !serialState.localArc.resolvedBy &&
        (!evidence.localArcPayoffQuote || !rawText.includes(evidence.localArcPayoffQuote))) continuityIssues.push({ code: 'LOCAL_ARC_OPEN', detail: serialState.localArc.goal, blocking: true })
    }
    const requirementsUnverified = evidenceGap || !sourceReview.complete || evalResult.requirementFindings.some(item => item.status === 'unverified')
    const gap = evalResult.requirementFindings.find(item => item.status === 'unverified')
    diag?.validated(sourceReview.conflict ? 'conflict' : evidenceGap ? 'conflict_quote' : !sourceReview.complete
      ? Array.isArray(reported.unlistedRequirements) ? 'invalid_source' : 'missing_coverage'
      : gap?.factEvidenceGap ? `fact:${gap.factEvidenceGap}` : gap ? gap.gap ?? 'unknown' : 'verified')
    const requirementReviewComplete = !requirementsUnverified && !sourceReview.conflict
    const reviewStatus = contextComplete ? 'complete' : 'incomplete'
    if (!contextComplete) continuityIssues.push({ code: 'MISSING_CONTEXT', detail: advanced ? '缺少前情，未完成连续性评审' : '缺少全书计划或前情，未完成连续性评审', blocking: true })
    evalResult.continuityIssues = continuityIssues
    evalResult.reviewStatus = reviewStatus
    calibrateLiteraryScores(evalResult)
    const needsRevision = checkNeedsRevision(evalResult, false)
    const revisionVerified = softRevision ? evalResult.revisionGoal?.status === 'met' : evalResult.requestAdherence?.followed === true
    const canSave = !needsRevision && !!chapterId && (!manualRevisionInstruction || (!!parsed.data.revisionId && revisionVerified))
    // Legacy callers omit purpose. An explicit literary critique must remain read-only.
    const canIssueSaveReceipt = parsed.data.purpose !== 'critique' && canSave && requirementReviewComplete
    if (softRevision) evalResult.revisionAdoptionReady = revisionVerified && (!parsed.data.replacementSegmentId || canSave)
    const adoptionReceipt = parsed.data.purpose !== 'critique' && !!revisionSuggestion && reviewStatus === 'complete' && !!chapterId
    let passedReceiptIssued = false
    if ((canIssueSaveReceipt || adoptionReceipt) && contextComplete && !reviewingSavedText && !parsed.data.revisionOriginal &&
      parsed.data.storyId && parsed.data.sequence && chapterId) {
      phase = 'receipt'
      failureCode = 'REVIEW_RECEIPT_FAILED'
      const { data: issued, error: receiptError } = await issueChapterReceipt(getSupabaseAdmin(), {
        storyId: parsed.data.storyId, userId: user.id, chapterId, sequence: parsed.data.sequence, content: rawText,
        memorySequence: reviewedMemorySequence, contextVersion: reviewedContextVersion, input: instructionInput,
        sources: effective.sources, decision: canIssueSaveReceipt ? 'passed' : 'adopted', refill: receiptRefill,
      })
      if (receiptError) throw new Error(`Review receipt failed: ${receiptError.message}`)
      if (issued !== true) {
        await reviewPreferencesAreCurrent()
        throw new Error('Review context changed during evaluation')
      }
      passedReceiptIssued = canIssueSaveReceipt
      if (cacheKey && freshReview && passedReceiptIssued && !request.signal.aborted) {
        rememberSaveReview(cacheKey, JSON.stringify({ review: freshReview, scoped: scopedResponse }))
      }
    } else if (!await reviewPreferencesAreCurrent()) {
      throw new Error('Review preferences changed during evaluation')
    }

    resultCode = !contextComplete ? 'MISSING_CONTEXT' : sourceReview.conflict ? 'REQUIREMENTS_CONFLICT'
      : !requirementReviewComplete ? 'REQUIREMENTS_UNVERIFIED'
      : evalResult.rubricIncomplete ? 'PARTIAL_RUBRIC' : needsRevision ? 'NEEDS_REVISION' : 'COMPLETE'
    return withRequestId(Response.json({
      ...evalResult,
      needsRevision,
      reviewPreferencesVersion,
      errorCode: requirementsUnverified && !sourceReview.conflict ? 'REQUIREMENTS_UNVERIFIED' : undefined,
      retryable: !sourceReview.conflict && (evidenceGap || !sourceReview.complete ||
        evalResult.requirementFindings.some(item => item.status === 'unverified' && item.range !== null)),
      ...(checklistVersion && { requirementSources: { version: checklistVersion, sources: effective.sources } }),
      requestId, coreReview, reviewContextVersion: reviewedContextVersion,
      saveReviewReady: (savePreflight && passedReceiptIssued) || undefined,
    }), requestId)
  } catch (error) {
    if (error instanceof AiThrottleTimeoutError) failureCode = 'REVIEW_THROTTLED'
    const classified = classifyAiProviderError(error, { fallbackCode: failureCode })
    resultCode = failureCode
    if (paragraph) {
      resultCode = error instanceof AiThrottleTimeoutError ? 'SERVER_BUSY'
        : failureCode === 'REVIEW_TIMEOUT' ? 'REVIEW_TIMEOUT'
        : 'REVIEW_INCOMPLETE'
      await logAppError({
        requestId,
        source: 'eval_paragraph',
        route: '/api/evaluate',
        level: error instanceof AiThrottleTimeoutError ? 'warn' : 'error',
        errorCode: resultCode,
        httpStatus: 503,
        userId: user.id,
        storyId: parsed.data.storyId,
        provider: ai.provider,
        upstreamStatus: classified.upstreamStatus,
        error,
        details: { phase, purpose: parsed.data.purpose || 'paragraph', elapsedMs: Date.now() - startedAt },
      })
      failureStatus = 503
      return apiJsonError(resultCode, 503, requestId, { extra: { retryable: !request.signal.aborted } })
    }
    await logAppError({
      requestId,
      source: 'eval_run',
      route: '/api/evaluate',
      level: error instanceof AiThrottleTimeoutError ? 'warn' : 'error',
      errorCode: failureCode,
      httpStatus: 200,
      userId: user.id,
      storyId: parsed.data.storyId,
      provider: ai.provider,
      upstreamStatus: classified.upstreamStatus,
      error,
      details: {
        phase,
        purpose: parsed.data.purpose || 'legacy',
        classifiedCode: classified.code,
        ...(error instanceof RequirementExtractionError && { extractionFailures: error.failures.slice(0, 12) }),
        retryable: classified.retryable,
        elapsedMs: Date.now() - startedAt,
        budgetLeftMs: reviewDeadline - Date.now(),
      },
    })
    const incompleteMessage = localizedErrorMessage(failureCode, outputLocale)
    return withRequestId(Response.json({
      reviewStatus: 'incomplete',
      errorCode: failureCode,
      requestId,
      retryable: !request.signal.aborted,
      base_score: 100,
      evaluations: [],
      final_score: 0,
      feedback: incompleteMessage,
      reviewPreferencesVersion,
      continuityIssues: [{ code: 'REVIEW_FAILED', detail: incompleteMessage, blocking: true }],
      needsRevision: true,
    }, { status: 200 }), requestId)
  }
  } finally {
    await guard?.release()
    const evalHttpStatus = failureStatus ?? (resultCode === 'NOT_COMPLETED' ? 500 : 200)
    diag?.progress(firstProgress, lastProgress, null, phase)
    diag?.completed(resultCode, evalHttpStatus)
    await diag?.flush()
    void recordLatencyMetric({
      requestId,
      userId: user.id,
      storyId: parsed.data.storyId,
      operation: 'evaluate',
      totalMs: Date.now() - routeStartedAt,
      contextMs, modelMs: modelCalls ? modelMs : undefined, retried, reused, characters: rawText.length,
      resultCode,
      httpStatus: evalHttpStatus,
    })
    console.info('[eval.result]', { purpose: parsed.data.purpose || 'legacy', code: resultCode, phase, blockingRuleIds, modelCalls, elapsedMs: Date.now() - routeStartedAt })
  }
}
