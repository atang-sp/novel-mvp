'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { aiModel } from '@/lib/ai-config'
import { z } from 'zod'
import { instructionStateSchema, relocateInstructionState, sameInstructionState, type InstructionState } from '@/lib/chapter-instructions'
import { instructionStateForReview, resolveChapterInstructions } from '@/lib/resolve-chapter-instructions'
import { nextChapterHeadings, partitionChapter, splitContinuationState } from '@/lib/chapter-boundary'
import { issueChapterReceipt } from '@/lib/chapter-receipt'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { inspectChapter, SerialStateSchema } from '@/lib/serial-continuity'
import { defaultSerialState, isReviewedShareReady } from '@/lib/serial-continuity'
import { isAdvancedStory } from '@/lib/prompts/advanced'
import { getLocalizedMessage } from '@/lib/localized-message'
import { hasEarlierParagraph } from '@/lib/paragraph-summary'
import { savedSegmentErrorCodes, savedSegmentFailure, type SavedSegmentErrorCode } from '@/lib/saved-segment'
import { refineParagraphSpan } from '@/lib/refine-patch'
import { promptRequestIdsSchema } from '@/lib/generation-prompt'
import { samePromptRequests, type CloudDraftVersion, type DraftVersion } from '@/lib/draft-sync'
import { logAppError } from '@/lib/app-error-log'
import { readRefillContext, readRefillTarget, refillDraftQuery, refillLore } from '@/lib/refill-context'
import { refillParams, refillSchema, type RefillTarget } from '@/lib/refill-target'

const supportedLocales = new Set(['zh', 'zh-TW', 'en', 'ja'])
const localized = (locale: string) => supportedLocales.has(locale) ? locale : 'zh'

const uuidSchema = z.string().uuid()

async function wakeMemoryWorker() {
  try {
    const { error } = await getSupabaseAdmin().rpc('invoke_memory_worker').abortSignal(AbortSignal.timeout(3000))
    if (error) console.error('[chapter.memory.wake]', error.code, error.message)
  } catch (error) {
    console.error('[chapter.memory.wake]', error instanceof Error ? error.message : error)
  }
}

function scheduleMemoryWake() {
  try {
    after(wakeMemoryWorker)
  } catch {
    return wakeMemoryWorker()
  }
}

function refreshSavedStory(storyId: string) {
  try {
    revalidatePath(`/stories/${storyId}`)
    revalidatePath('/stories')
  } catch (error) {
    // The chapter is already committed; cache refresh must not turn it into a failed save.
    console.error('[chapter.save.revalidate]', error instanceof Error ? error.message : error)
  }
}

export async function queueLegacyContinuityRebuild(storyId: string, locale: string) {
  const t = (key: string) => getLocalizedMessage(localized(locale), 'StoryActions', key)
  if (!uuidSchema.safeParse(storyId).success) throw new Error(t('invalidStoryId'))
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error(t('loginRequired'))
  const { data: story } = await supabase.from('stories').select('id, premise, settings').eq('id', storyId).eq('user_id', user.id).single()
  if (!story) throw new Error(t('storyNotFound'))
  if (SerialStateSchema.safeParse((story.settings as Record<string, unknown>)?.serialState).success) return
  const { data: first } = await supabase.from('story_segments').select('content').eq('story_id', storyId).order('sequence').limit(1).maybeSingle()
  const settings = story.settings as Record<string, unknown>
  const seed = defaultSerialState(first?.content || String(settings?.opening || ''), story.premise || '')
  const { error } = await supabase.rpc('queue_legacy_serial_rebuild', { p_story_id: storyId, p_initial_state: seed })
  if (error) {
    await logAppError({ source: 'legacy_rebuild', route: 'actions/queueLegacyContinuityRebuild', errorCode: 'LEGACY_REBUILD_FAILED', userId: user.id, storyId, error })
    throw new Error(t('legacyRebuildFailed'))
  }
  await scheduleMemoryWake()
  revalidatePath(`/stories/${storyId}`)
  revalidatePath(`/share/${storyId}`)
}

type CommittedChapter = { id: string; sequence: number; content: string; title?: string; review_status?: 'passed' | 'skipped' | 'unverified' }
type CommitInstructions = { prompt: string; promptRequestIds: string[]; state: InstructionState; status?: 'passed' | 'skipped' }
type CommittedVersion = CommittedChapter & { prompt_used: string | null; prompt_request_ids: string[]; instruction_state: InstructionState }
const committedVersionColumns = 'id, sequence, content, title, review_status, prompt_used, prompt_request_ids, instruction_state'

function matchesCommit(row: CommittedVersion | null, content: string, sequence: number, instructions?: CommitInstructions) {
  return !!row && row.content === content && row.sequence === sequence && (!instructions ||
    (row.prompt_used === instructions.prompt && (instructions.status === undefined || row.review_status === instructions.status) &&
      samePromptRequests(row.prompt_request_ids, instructions.promptRequestIds) &&
      sameInstructionState(row.instruction_state, instructions.state)))
}

function committedChapter(row: CommittedChapter): CommittedChapter {
  return { id: row.id, sequence: row.sequence, content: row.content,
    ...(row.title && { title: row.title }), ...(row.review_status && { review_status: row.review_status }) }
}

const splitInputSchema = z.object({
  nextId: uuidSchema,
  content: z.string().max(50000),
  offset: z.number().int().positive(),
  deviceId: z.string().min(1).max(200),
  promptRequestIds: promptRequestIdsSchema,
  state: instructionStateSchema.nullish(),
})

export type ChapterSplitInput = z.infer<typeof splitInputSchema>

export async function saveSegment(storyId: string, content: string, promptUsed: string, sequence: number, segmentId?: string, skipRevalidate?: boolean, confirmation?: 'confirmed-unreviewed', promptRequestIds: string[] = [], instructionState?: InstructionState, expectedCloudRevision?: number, splitInput?: ChapterSplitInput, refill?: RefillTarget): Promise<CommittedChapter & { nextDraft?: CloudDraft }> {
  const supabase = await createClient()
  const normalizedContent = content.trim()
  const stateInput = instructionStateSchema.optional().safeParse(instructionState)
  if (expectedCloudRevision !== undefined && (!Number.isSafeInteger(expectedCloudRevision) || expectedCloudRevision < 0)) throw new Error('Invalid segment')
  if (!stateInput.success || (confirmation !== undefined && confirmation !== 'confirmed-unreviewed')) throw new Error('Invalid segment')
  const reviewedState = instructionStateForReview(stateInput.data, content)
  const reviewStatus = confirmation ? 'skipped' : 'passed'
  if (!segmentId) throw new Error('Invalid segment ID')

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not logged in')
  if (!normalizedContent || normalizedContent.length > 50000 || !Number.isInteger(sequence) || sequence < 1) throw new Error('Invalid segment')
  if (promptUsed.length > 4000 || !uuidSchema.safeParse(storyId).success) throw new Error('Invalid segment')
  if (!uuidSchema.safeParse(segmentId).success) throw new Error('Invalid segment ID')
  if (!promptRequestIdsSchema.safeParse(promptRequestIds).success) throw new Error('Invalid segment')
  if (refill) {
    const target = refillSchema.safeParse(refill)
    if (!target.success || splitInput || !expectedCloudRevision) throw new Error('Invalid segment')
    return saveRefilledSegment(supabase, {
      storyId, userId: user.id, target: target.data, id: segmentId, revision: expectedCloudRevision,
      content: normalizedContent, prompt: promptUsed, requests: promptRequestIds, state: reviewedState,
      status: reviewStatus,
    })
  }
  if (nextChapterHeadings(normalizedContent, sequence).length) throw new Error('CHAPTER_BOUNDARY_REQUIRED')

  const split = splitInputSchema.optional().safeParse(splitInput)
  if (!split.success) throw new Error('Invalid segment')
  const source = split.data
  const partition = source && partitionChapter(source.content, sequence, source.offset, source.promptRequestIds, source.state)
  if (source && (!partition || sequence >= 1000000 || source.nextId === segmentId || expectedCloudRevision === undefined ||
    partition.first !== content || !samePromptRequests(partition.requestIds, promptRequestIds) ||
    !sameInstructionState(partition.state, stateInput.data))) throw new Error('Invalid segment')

  const expectedVersion = { prompt: promptUsed, promptRequestIds, state: reviewedState, status: reviewStatus } as const
  const recoverCommit = async () => {
    const { data: existing } = await supabase.from('story_segments').select(committedVersionColumns)
      .eq('id', segmentId).eq('story_id', storyId).maybeSingle()
    if (!existing) return null
    if (!matchesCommit(existing, normalizedContent, sequence, expectedVersion)) {
      throw new Error(`CHAPTER_SEQUENCE_CONFLICT:${existing.sequence}`)
    }
    if (!skipRevalidate) refreshSavedStory(storyId)
    await scheduleMemoryWake()
    const nextDraft = source ? await getCloudDraft(storyId).catch(() => null) as CloudDraft | null : null
    if (source && nextDraft?.id !== source.nextId) throw new Error('SPLIT_REFRESH_REQUIRED')
    return { ...committedChapter(existing), ...(nextDraft && { nextDraft }) }
  }
  const alreadyCommitted = await recoverCommit()
  if (alreadyCommitted) return alreadyCommitted
  const loadStory = () => supabase.from('stories').select('settings, last_memory_sequence, last_allocated_sequence, memory_rebuild_from, chapter_visibility_revision, review_context_version, premise')
    .eq('id', storyId).eq('user_id', user.id).single()
  const loaded = await loadStory()
  let story = loaded.data
  if (loaded.error) {
    await logAppError({ source: 'save_segment', route: 'actions/saveSegment', level: loaded.error.code === 'PGRST116' ? 'warn' : 'error', errorCode: loaded.error.code === 'PGRST116' ? 'STORY_NOT_FOUND' : 'SAVE_SERVICE_UNAVAILABLE', userId: user.id, storyId, error: loaded.error })
  }
  if (!story) throw new Error(loaded.error?.code === 'PGRST116' ? 'STORY_NOT_FOUND' : 'SAVE_SERVICE_UNAVAILABLE')
  if (confirmation && (reviewedState.splitFromChapterId || (story.chapter_visibility_revision > 0 &&
    !isAdvancedStory(story.settings) && !SerialStateSchema.safeParse(story.settings?.serialState).data?.chapterPlans.some(plan => plan.chapter === sequence)))) {
    const { prepareDraftChapterPlan } = await import('@/lib/draft-chapter-planning')
    const status = await prepareDraftChapterPlan(getSupabaseAdmin(), {
      storyId, userId: user.id, chapterId: segmentId, sequence, splitFromChapterId: reviewedState.splitFromChapterId,
      content: normalizedContent, prompt: promptUsed, prompt_request_ids: promptRequestIds, instruction_state: reviewedState,
    }).catch(async (planError) => {
      await logAppError({ source: 'save_segment_plan', route: 'actions/saveSegment', errorCode: 'DRAFT_CHAPTER_PLAN_FAILED', userId: user.id, storyId, error: planError, details: { sequence } })
      return 'unavailable' as const
    })
    if (status !== 'ready') throw new Error(status === 'pending' ? 'CONTINUITY_CONTEXT_PENDING' : 'SAVE_SERVICE_UNAVAILABLE')
    story = (await loadStory()).data
    if (!story) throw new Error('SAVE_SERVICE_UNAVAILABLE')
  }
  const state = SerialStateSchema.safeParse((story.settings as Record<string, unknown>)?.serialState)
  if (!state.success || story.memory_rebuild_from != null ||
    (story.last_allocated_sequence ?? story.last_memory_sequence) !== sequence - 1) throw new Error('CONTINUITY_CONTEXT_PENDING')
  const { data: earlier, error: earlierError } = await supabase.from('story_segments').select('sequence, content').eq('story_id', storyId).lt('sequence', sequence).order('sequence', { ascending: false }).limit(1)
  if (earlierError || (earlier?.[0]?.sequence ?? 0) !== story.last_memory_sequence) throw new Error('CONTINUITY_CONTEXT_PENDING')
  const issues = inspectChapter(normalizedContent, state.data, sequence, (earlier || []).map(item => item.content), isAdvancedStory(story.settings))
  if (issues.some(issue => issue.blocking)) throw new Error(`CONTINUITY_BLOCKED:${issues.map(issue => issue.code).join(',')}`)
  let admin: ReturnType<typeof getSupabaseAdmin>
  try { admin = getSupabaseAdmin() }
  catch (error) {
    await logAppError({ source: 'save_segment_config', route: 'actions/saveSegment', errorCode: 'SAVE_SERVICE_UNAVAILABLE', userId: user.id, storyId, error })
    throw new Error('SAVE_SERVICE_UNAVAILABLE')
  }
  try {
    if (await hasEarlierParagraph(admin, storyId, sequence, normalizedContent)) throw new Error('CONTINUITY_BLOCKED:REPEATED_PARAGRAPH')
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('CONTINUITY_BLOCKED:')) throw error
    await logAppError({ source: 'save_segment_dedup', route: 'actions/saveSegment', level: 'warn', errorCode: 'CONTINUITY_CONTEXT_PENDING', userId: user.id, storyId, error })
    throw new Error('CONTINUITY_CONTEXT_PENDING')
  }
  let nextDraft: CloudDraft | undefined
  if (source && partition) {
    const resolved = await resolveChapterInstructions(admin, {
      storyId, chapterId: segmentId, sequence, settings: story.settings, premise: story.premise || '',
      prompt: promptUsed, content: source.content, prompt_request_ids: source.promptRequestIds, instruction_state: source.state,
    }).catch(async (resolveError) => {
      await logAppError({ source: 'save_segment_split', route: 'actions/saveSegment', errorCode: 'SAVE_SERVICE_UNAVAILABLE', userId: user.id, storyId, error: resolveError })
      throw new Error('SAVE_SERVICE_UNAVAILABLE')
    })
    const nextState = { ...splitContinuationState(resolved.sources, partition.nextStart, source.content.length), splitFromChapterId: segmentId }
    if (!instructionStateSchema.safeParse(nextState).success) throw new Error('SPLIT_INSTRUCTION_LIMIT')
    nextDraft = {
      id: source.nextId, sequence: sequence + 1, content: partition.next, prompt: '', revision: 1,
      device_id: source.deviceId, prompt_request_ids: [], instruction_state: nextState,
    }
  }
  if (confirmation) {
    const { data: issued, error } = await issueChapterReceipt(admin, {
      storyId, userId: user.id, chapterId: segmentId, sequence, content: normalizedContent,
      memorySequence: story.last_memory_sequence, contextVersion: story.review_context_version,
      input: { prompt: promptUsed, prompt_request_ids: promptRequestIds, instruction_state: reviewedState },
      decision: 'skipped',
    })
    if (error) throw new Error('SAVE_SERVICE_UNAVAILABLE')
    if (issued !== true) throw new Error('CONTINUITY_CONTEXT_PENDING')
  }

  const commitParams = {
    p_story_id: storyId, p_id: segmentId, p_sequence: sequence, p_content: normalizedContent, p_prompt: promptUsed,
    p_request_ids: promptRequestIds, p_instruction_state: reviewedState, p_review_status: reviewStatus,
    p_model: aiModel, p_cloud_revision: expectedCloudRevision,
  }
  const { data, error } = nextDraft
    ? await supabase.rpc('commit_story_chapter_split', {
      ...commitParams, p_next_id: nextDraft.id, p_next_content: nextDraft.content,
      p_next_state: nextDraft.instruction_state, p_device_id: nextDraft.device_id,
    }).single()
    : expectedCloudRevision === undefined
    ? await supabase.from('story_segments').insert([{
      id: segmentId, story_id: storyId, sequence, prompt_used: promptUsed, prompt_request_ids: promptRequestIds,
      instruction_state: reviewedState, review_status: reviewStatus, content: normalizedContent, model: aiModel,
    }]).select('id, content, sequence, review_status').single()
    : await supabase.rpc('commit_reviewed_story_segment', commitParams).single()

  if (error || !data) {
    const confirmed = await recoverCommit()
    if (confirmed) return confirmed
    if (error?.code === '23505') {
      const { data: latest } = await supabase.from('story_segments').select('sequence').eq('story_id', storyId).order('sequence', { ascending: false }).limit(1).maybeSingle()
      throw new Error(`CHAPTER_SEQUENCE_CONFLICT:${latest?.sequence || 0}`)
    }
    await logAppError({ source: 'save_segment_insert', route: 'actions/saveSegment', errorCode: error?.code || 'SAVE_WRITE_FAILED', userId: user.id, storyId, error, details: { sequence, segmentId } })
    const reason = error?.message?.toLowerCase() || ''
    if (reason.includes('cloud draft changed')) throw new Error('SAVE_DRAFT_CONFLICT')
    if (reason.includes('review receipt')) throw new Error('REVIEW_REQUIRED')
    if (reason.includes('continuity context')) throw new Error('CONTINUITY_CONTEXT_PENDING')
    if (error?.code === '42501') throw new Error('SAVE_PERMISSION_DENIED')
    if (error?.code === '42P01' || error?.code === '42883') throw new Error('SAVE_SERVICE_UNAVAILABLE')
    if (!error?.code) throw new Error('SAVE_UNCONFIRMED')
    throw new Error('SAVE_WRITE_FAILED')
  }

  // Update story's updated_at timestamp
  const { error: updateError } = await supabase
    .from('stories')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', storyId)

  if (updateError) console.error('Failed to update story timestamp', updateError.message)

  if (!skipRevalidate) refreshSavedStory(storyId)
  await scheduleMemoryWake()
  return { ...committedChapter(data as CommittedChapter), ...(nextDraft && { nextDraft }) }
}

async function saveRefilledSegment(supabase: Awaited<ReturnType<typeof createClient>>, input: {
  storyId: string; userId: string; target: RefillTarget; id: string; revision: number;
  content: string; prompt: string; requests: string[]; state: InstructionState; status: 'passed' | 'skipped';
}): Promise<CommittedChapter> {
  const { storyId, userId, target, id, revision, content, prompt, requests, state, status } = input
  const params = refillParams(storyId, target)
  const chapter = await readRefillTarget(supabase, storyId, target)
  if (chapter.error) throw new Error('SAVE_SERVICE_UNAVAILABLE')
  if (!chapter.data) throw new Error('REFILL_TARGET_CHANGED')
  if (nextChapterHeadings(content, chapter.data.sequence).length) throw new Error('CHAPTER_BOUNDARY_REQUIRED')

  // An already-committed retry goes straight to the transaction's confirmation record.
  if (status === 'skipped' && chapter.data.active) {
    try {
      const { data: story, error } = await supabase.from('stories')
        .select('premise, settings, last_memory_sequence, memory_rebuild_from, review_context_version, chapter_visibility_revision, review_preferences')
        .eq('id', storyId).eq('user_id', userId).maybeSingle()
      if (error || !story) throw new Error('SAVE_SERVICE_UNAVAILABLE')
      const admin = getSupabaseAdmin()
      const context = await readRefillContext(supabase, admin, storyId, target, story, id)
      if (!context.ok) throw new Error(context.code === 'CONTINUITY_CONTEXT_UNAVAILABLE' ? 'SAVE_SERVICE_UNAVAILABLE' : context.code)
      if (context.draft?.revision !== revision) throw new Error('SAVE_DRAFT_CONFLICT')
      const advanced = isAdvancedStory(context.settings)
      const issues = inspectChapter(content, context.state, context.sequence, [context.previousContent], advanced)
      if (issues.some(issue => issue.blocking)) throw new Error(`CONTINUITY_BLOCKED:${issues.filter(issue => issue.blocking).map(issue => issue.code).join(',')}`)
      if (await hasEarlierParagraph(admin, storyId, context.sequence, content)) throw new Error('CONTINUITY_BLOCKED:REPEATED_PARAGRAPH')
      let planVersion = context.draft?.plan_version ?? null
      const instructions = { prompt, prompt_request_ids: requests, instruction_state: state }
      if (!advanced && !context.savedPlan) {
        const lore = await supabase.from('lore_cards').select('id, name, aliases, category, content, entity_state, pinned, archived').eq('story_id', storyId)
        if (lore.error) throw new Error('SAVE_SERVICE_UNAVAILABLE')
        const { prepareRefillPlan } = await import('@/lib/refill-planning')
        const plan = await prepareRefillPlan(admin, target, context, {
          ...instructions, storyId, userId, draftId: id, content, premise: story.premise || '',
          reviewPreferences: story.review_preferences || '', memoryRevision: story.chapter_visibility_revision,
          contextVersion: story.review_context_version, loreCards: refillLore(lore.data || []),
        })
        if (!plan.ok) throw new Error(plan.error === 'CONTINUITY_CONTEXT_PENDING' ? plan.error : 'SAVE_SERVICE_UNAVAILABLE')
        planVersion = plan.refillPlanVersion ?? null
      }
      const issued = await issueChapterReceipt(admin, {
        storyId, userId, chapterId: id, sequence: context.sequence, content, memorySequence: context.previousSequence,
        contextVersion: story.review_context_version, input: instructions, decision: 'skipped', refill: { ...target, planVersion },
      })
      if (issued.error) throw new Error('SAVE_SERVICE_UNAVAILABLE')
      if (!issued.data) throw new Error('CONTINUITY_CONTEXT_PENDING')
    } catch (error) {
      // A concurrent identical save may finish while the bypass is preparing.
      // Let the transaction distinguish confirmation from another change.
      const current = await readRefillTarget(supabase, storyId, target)
      if (!current.data || current.data.active) throw error
    }
  }

  const { data, error } = await supabase.rpc('commit_story_refill', {
    ...params, p_draft_id: id, p_draft_revision: revision, p_content: content, p_prompt: prompt, p_requests: requests,
    p_state: state, p_review_status: status, p_model: aiModel,
  })
  if (error || !data) {
    const codes: Record<string, string> = {
      'refill target changed': 'REFILL_TARGET_CHANGED', 'cloud draft changed': 'SAVE_DRAFT_CONFLICT',
      'continuity context pending': 'CONTINUITY_CONTEXT_PENDING', 'review receipt required': 'REVIEW_REQUIRED',
      'chapter generation already running': 'GENERATION_IN_PROGRESS',
    }
    const code = codes[error?.message || '']
    if (code) throw new Error(code)
    await logAppError({ source: 'save_refill', route: 'actions/saveSegment', errorCode: 'SAVE_UNCONFIRMED', userId, storyId, error })
    throw new Error(error?.code === '42501' ? 'SAVE_PERMISSION_DENIED' : 'SAVE_UNCONFIRMED')
  }
  refreshSavedStory(storyId)
  try { revalidatePath('/[locale]/share/[id]', 'page') }
  catch (error) { console.error('[chapter.refill.revalidate]', error instanceof Error ? error.message : error) }
  await scheduleMemoryWake()
  return committedChapter(data as CommittedChapter)
}

export async function trySaveSegment(...args: Parameters<typeof saveSegment>): Promise<
  { ok: true; chapter: Awaited<ReturnType<typeof saveSegment>> } | { ok: false; error: string }
> {
  try { return { ok: true, chapter: await saveSegment(...args) } }
  catch (cause) {
    const reason = cause instanceof Error ? cause.message : ''
    const known = /^(?:REFILL_TARGET_CHANGED|GENERATION_IN_PROGRESS|REVIEW_REQUIRED|SAVE_DRAFT_CONFLICT|CONTINUITY_CONTEXT_PENDING|SAVE_SERVICE_UNAVAILABLE|SAVE_PERMISSION_DENIED|STORY_NOT_FOUND|Invalid segment|SAVE_WRITE_FAILED|SAVE_UNCONFIRMED|CHAPTER_BOUNDARY_REQUIRED|SPLIT_REFRESH_REQUIRED|SPLIT_INSTRUCTION_LIMIT|CONTINUITY_BLOCKED:[A-Z_,]+|CHAPTER_SEQUENCE_CONFLICT:[0-9]+)$/
    return { ok: false, error: known.test(reason) ? reason : 'SAVE_UNCONFIRMED' }
  }
}

export async function retryMemoryUpdate(storyId: string, sequence: number) {
  if (!uuidSchema.safeParse(storyId).success || !Number.isInteger(sequence) || sequence < 1) throw new Error('章节参数无效。')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('请先登录。')
  const { data: story } = await supabase.from('stories').select('last_memory_sequence').eq('id', storyId).eq('user_id', user.id).single()
  if (!story) throw new Error('小说不存在或无权访问。')
  if (story.last_memory_sequence >= sequence) return { status: 'complete' as const }
  const { data: segment } = await supabase.from('story_segments').select('id').eq('story_id', storyId).eq('sequence', sequence).maybeSingle()
  if (!segment) throw new Error('章节尚未正式保存。')
  const admin = getSupabaseAdmin()
  const { data: job, error } = await admin.from('memory_jobs').update({
    status: 'retry', attempts: 0, locked_at: null, last_error: null,
    next_attempt_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).eq('segment_id', segment.id).eq('status', 'failed').select('id').maybeSingle()
  if (error || !job) {
    await logAppError({ source: 'memory_retry', route: 'actions/retryMemoryUpdate', level: 'warn', errorCode: 'MEMORY_RETRY_UNAVAILABLE', userId: user.id, storyId, error, details: { sequence } })
    throw new Error('记忆任务暂时无法重试，请刷新后查看状态。')
  }
  await scheduleMemoryWake()
  return { status: 'pending' as const }
}

export async function wakeStuckMemoryJob(storyId: string, sequence: number) {
  if (!uuidSchema.safeParse(storyId).success || !Number.isInteger(sequence) || sequence < 1) throw new Error('参数无效。')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('请先登录。')
  const { data: story } = await supabase.from('stories').select('last_memory_sequence').eq('id', storyId).eq('user_id', user.id).single()
  if (!story) throw new Error('小说不存在或无权访问。')
  if (story.last_memory_sequence >= sequence) return { status: 'complete' as const }
  const { data: job, error: jobError } = await supabase.from('memory_jobs').select('sequence, status')
    .eq('story_id', storyId).gt('sequence', story.last_memory_sequence).order('sequence').limit(1).maybeSingle()
  if (jobError) throw new Error('暂时无法读取记忆任务。')
  if (job?.status === 'failed') return { status: 'failed' as const, failedSequence: job.sequence }

  // The worker reclaims expired leases atomically and preserves live backoffs.
  const { data: requestId, error } = await getSupabaseAdmin().rpc('invoke_memory_worker').abortSignal(AbortSignal.timeout(3000))
  if (error || requestId == null) throw new Error('暂时无法唤醒记忆任务。')
  return { status: 'pending' as const }
}

export async function forceSkipMemory(storyId: string, sequence: number) {
  if (!uuidSchema.safeParse(storyId).success || !Number.isInteger(sequence) || sequence < 1) throw new Error('章节参数无效。')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('请先登录。')
  const { data: story } = await supabase.from('stories').select('last_memory_sequence').eq('id', storyId).eq('user_id', user.id).single()
  if (!story) throw new Error('小说不存在或无权访问。')
  if (story.last_memory_sequence >= sequence) return { status: 'complete' as const }
  const { data: segment } = await supabase.from('story_segments').select('id').eq('story_id', storyId).eq('sequence', sequence).maybeSingle()
  if (!segment) throw new Error('章节尚未正式保存。')
  // force_skip_memory_job accepts queued/retry/failed jobs and cascades through
  // later chapters, so both the failed and abandoned-pending paths use it.
  const admin = getSupabaseAdmin()
  const { error } = await admin.rpc('force_skip_memory_job', { p_story_id: storyId, p_segment_id: segment.id })
  if (error) {
    await logAppError({ source: 'memory_skip', route: 'actions/forceSkipMemory', errorCode: 'MEMORY_SKIP_FAILED', userId: user.id, storyId, error, details: { sequence } })
    throw new Error('强制跳过失败，请稍后再试。')
  }
  await scheduleMemoryWake()
  revalidatePath(`/stories/${storyId}`)
  return { status: 'complete' as const }
}

export async function getCommittedChapter(storyId: string, segmentId: string, expectedContent: string, sequence: number, instructions?: CommitInstructions) {
  if (!uuidSchema.safeParse(storyId).success || !uuidSchema.safeParse(segmentId).success ||
      !Number.isInteger(sequence) || sequence < 1 || !expectedContent.trim() || expectedContent.trim().length > 50000) return null
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: story } = await supabase.from('stories').select('id').eq('id', storyId).eq('user_id', user.id).maybeSingle()
  if (!story) return null
  const { data } = await supabase.from('story_segments').select(committedVersionColumns)
    .eq('id', segmentId).eq('story_id', storyId).maybeSingle()
  return data && matchesCommit(data, expectedContent.trim(), sequence, instructions) ? committedChapter(data) : null
}

const adoptionSchema = z.object({ paragraph: z.number().int().positive(), quote: z.string().trim().min(1).max(3000), reviewed: z.boolean().optional() })

const revisionSchema = z.object({ id: uuidSchema, text: z.string().trim().min(1).max(4000) })
const selectionPatchSchema = z.object({ prefix: z.string().max(50000), suffix: z.string().max(50000) })

export async function replaceSavedSegment(storyId: string, segmentId: string, expectedContent: string, newContent: string, adoption?: z.infer<typeof adoptionSchema>, selectionPatch?: z.infer<typeof selectionPatchSchema>, revision?: z.infer<typeof revisionSchema>, restoreVersionId?: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('SAVE_PERMISSION_DENIED')
  if (!uuidSchema.safeParse(storyId).success || !uuidSchema.safeParse(segmentId).success
    || !expectedContent || expectedContent.length > 50000 || !newContent.trim() || newContent.length > 50000) {
    throw new Error('INVALID_SEGMENT')
  }
  const patch = selectionPatchSchema.optional().safeParse(selectionPatch)
  const revisionInput = revisionSchema.optional().safeParse(revision)
  if (!patch.success || !revisionInput.success || (patch.data && adoption !== undefined) ||
    (restoreVersionId !== undefined && (!uuidSchema.safeParse(restoreVersionId).success || patch.data || adoption || revisionInput.data))) throw new Error('INVALID_SEGMENT')
  // The archive trigger is installed with this table. Refuse application writes
  // when the migration is unavailable instead of saving without a recoverable copy.
  const { error: archiveError } = await supabase.from('story_segment_versions').select('id').limit(0)
  if (archiveError) throw new Error('VERSION_ARCHIVE_UNAVAILABLE')
  const segment = await supabase.from('story_segments').select('content, sequence, prompt_used, prompt_request_ids, instruction_state')
    .eq('id', segmentId).eq('story_id', storyId).maybeSingle()
  if (segment.error) throw new Error('SAVE_WRITE_FAILED')
  if (segment.data?.content !== expectedContent) throw new Error('SOURCE_CHANGED')
  const expectedState = instructionStateSchema.parse(segment.data.instruction_state ?? {})
  let edit: { start: number; end: number; replacementLength: number } | undefined = patch.data ? {
    start: patch.data.prefix.length, end: expectedContent.length - patch.data.suffix.length,
    replacementLength: newContent.length - patch.data.prefix.length - patch.data.suffix.length,
  } : undefined
  if (!patch.data) newContent = newContent.trim()
  if (adoption !== undefined) {
    const anchor = adoptionSchema.safeParse(adoption)
    if (!anchor.success) throw new Error('INVALID_SUGGESTION_PATCH')
    const original = expectedContent.trim()
    const span = refineParagraphSpan(original, anchor.data.paragraph)
    if (!span || !original.slice(span.start, span.end).replace(/\r\n?/g, '\n').includes(anchor.data.quote.replace(/\r\n?/g, '\n'))) {
      throw new Error('SOURCE_CHANGED')
    }
    const prefix = original.slice(0, span.start)
    const suffix = original.slice(span.end)
    if (newContent === original || !newContent.startsWith(prefix) || !newContent.endsWith(suffix) ||
      !newContent.slice(prefix.length, newContent.length - suffix.length).trim()) throw new Error('INVALID_SUGGESTION_PATCH')
    edit = { ...span, replacementLength: newContent.length - prefix.length - suffix.length }
  }
  let nextState = relocateInstructionState(expectedState, expectedContent, newContent, edit) ?? {}
  if (restoreVersionId) {
    const { data: archived, error } = await supabase.from('story_segment_versions').select('content, instruction_state')
      .eq('story_id', storyId).eq('segment_id', segmentId).eq('id', restoreVersionId).maybeSingle()
    if (error || archived?.content?.trim() !== newContent) throw new Error('SOURCE_CHANGED')
    nextState = instructionStateForReview(instructionStateSchema.parse(archived.instruction_state ?? {}), archived.content)
  }
  if (revisionInput.data) {
    const range = edit ? { start: edit.start, end: edit.start + edit.replacementLength } : 'chapter' as const
    nextState.revisions = [...(nextState.revisions ?? []), { ...revisionInput.data, range }]
  }
  if (!instructionStateSchema.safeParse(nextState).success) throw new Error('INVALID_SEGMENT')
  if (adoption !== undefined && adoption.reviewed !== true) {
    const story = await supabase.from('stories').select('review_context_version').eq('id', storyId).eq('user_id', user.id).maybeSingle()
    if (story.error) throw new Error('SAVE_WRITE_FAILED')
    if (!story.data) throw new Error('SAVE_PERMISSION_DENIED')
    const sequence = segment.data.sequence
    const { data: issued, error: receiptError } = await issueChapterReceipt(getSupabaseAdmin(), {
      storyId, userId: user.id, chapterId: segmentId, sequence, content: newContent,
      memorySequence: sequence - 1, contextVersion: story.data.review_context_version, decision: 'adopted',
      input: { prompt: segment.data.prompt_used || '', prompt_request_ids: segment.data.prompt_request_ids, instruction_state: nextState },
    })
    if (receiptError) throw new Error('SAVE_WRITE_FAILED')
    if (issued !== true) throw new Error('CONTINUITY_CONTEXT_PENDING')
  }
  const { data, error } = await supabase.rpc('replace_story_segment', {
    p_story_id: storyId, p_segment_id: segmentId,
    p_expected_content: expectedContent, p_new_content: newContent,
    p_selection_prefix: patch.data?.prefix ?? null, p_selection_suffix: patch.data?.suffix ?? null,
    p_expected_instruction_state: expectedState, p_instruction_state: nextState,
  }).single()
  if (error || !data) {
    await logAppError({ source: 'replace_saved_segment', route: 'actions/replaceSavedSegment', errorCode: error?.code || 'SAVE_WRITE_FAILED', userId: user.id, storyId, error, details: { segmentId } })
    const code = savedSegmentFailure(error)
    throw new Error(adoption && !adoption.reviewed && code === 'REVIEW_REQUIRED' ? 'CONTINUITY_CONTEXT_PENDING' : code)
  }
  refreshSavedStory(storyId)
  try { revalidatePath(`/share/${storyId}`) }
  catch (error) { console.error('[chapter.selection-rewrite.revalidate]', error instanceof Error ? error.message : 'cache refresh failed') }
  await scheduleMemoryWake()
  const saved = data as { segment_id: string; updated_content: string; segment_sequence: number; review_status?: 'passed' | 'unverified' }
  return { id: saved.segment_id, content: saved.updated_content, sequence: saved.segment_sequence, ...(saved.review_status && { review_status: saved.review_status }) }
}

// Expected write failures must cross the Server Action boundary as data.
// Next.js intentionally redacts thrown error messages in production.
export async function tryReplaceSavedSegment(storyId: string, segmentId: string, expectedContent: string, newContent: string, adoption?: z.infer<typeof adoptionSchema>, selectionPatch?: z.infer<typeof selectionPatchSchema>, revision?: z.infer<typeof revisionSchema>, restoreVersionId?: string): Promise<
  { ok: true; segment: Awaited<ReturnType<typeof replaceSavedSegment>> } |
  { ok: false; error: SavedSegmentErrorCode }
> {
  try {
    return { ok: true, segment: await replaceSavedSegment(storyId, segmentId, expectedContent, newContent, adoption, selectionPatch, revision, restoreVersionId) }
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    return { ok: false, error: savedSegmentErrorCodes.includes(code as SavedSegmentErrorCode) ? code as SavedSegmentErrorCode : 'SAVE_WRITE_FAILED' }
  }
}

export async function toggleStoryPublic(storyId: string, input: boolean | { isPublic: boolean; publicSummary?: string; adultsConfirmed?: boolean; consentConfirmed?: boolean }, locale = 'zh') {
  const t = (key: string, values?: Record<string, string | number>) => getLocalizedMessage(localized(locale), 'StoryActions', key, values)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error(t('loginRequired'))

  const values = typeof input === 'boolean' ? { isPublic: input } : input
  const summary = values.publicSummary?.trim()
  if (values.isPublic && (!summary || summary.length > 1000 || !values.adultsConfirmed || !values.consentConfirmed)) {
    throw new Error(t('summaryAndTermsRequired'))
  }
  if (values.isPublic) {
    const [{ data: story }, { data: latest }] = await Promise.all([
      supabase.from('stories').select('settings, last_memory_sequence').eq('id', storyId).eq('user_id', user.id).single(),
      supabase.from('story_segments').select('sequence').eq('story_id', storyId).order('sequence', { ascending: false }).limit(1).maybeSingle(),
    ])
    const settings = story?.settings as Record<string, unknown> | undefined
    const lastChapter = latest?.sequence || 0
    if (!story || !settings?.serialState || !isReviewedShareReady(settings.serialState, story.last_memory_sequence, lastChapter, isAdvancedStory(settings))) {
      throw new Error(t('reviewPending'))
    }
  }

  const { error } = await supabase
    .from('stories')
    .update({
      is_public: values.isPublic,
      ...(values.isPublic ? {
        public_summary: summary,
        adults_confirmed: true,
        consent_confirmed: true,
        published_at: new Date().toISOString(),
      } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq('id', storyId)
    .eq('user_id', user.id)

  if (error) {
    await logAppError({ source: 'toggle_story_public', route: 'actions/toggleStoryPublic', errorCode: error.code || 'SHARE_TOGGLE_FAILED', userId: user.id, storyId, error })
    const detail = error.message.toLowerCase()
    if (detail.includes('local arc')) throw new Error(t('localArcPending'))
    if (detail.includes('memory') || detail.includes('continuity') || detail.includes('serial')) throw new Error(t('reviewPending'))
    throw new Error(t('updateFailed'))
  }

  revalidatePath(`/stories/${storyId}`)
  revalidatePath('/stories')
  revalidatePath(`/share/${storyId}`)
  return { success: true, isPublic: values.isPublic }
}

export async function getStoryShareStatus(storyId: string, locale = 'zh') {
  const t = (key: string, values?: Record<string, string | number>) => getLocalizedMessage(localized(locale), 'StoryActions', key, values)
  if (!uuidSchema.safeParse(storyId).success) throw new Error(t('invalidStoryId'))
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error(t('loginRequired'))
  const [{ data: story, error }, { data: latest }] = await Promise.all([
    supabase.from('stories').select('is_public, settings, last_memory_sequence').eq('id', storyId).eq('user_id', user.id).single(),
    supabase.from('story_segments').select('sequence').eq('story_id', storyId).order('sequence', { ascending: false }).limit(1).maybeSingle(),
  ])
  if (error || !story) throw new Error(t('readStatusFailed'))
  const sequence = latest?.sequence || 0
  const settings = story.settings as Record<string, unknown> | null
  let reason = ''
  if (!sequence) reason = t('saveFirstChapter')
  else if (story.last_memory_sequence !== sequence) {
    const { data: failed } = await supabase.from('memory_jobs').select('sequence').eq('story_id', storyId)
      .lte('sequence', sequence).eq('status', 'failed').order('sequence').limit(1).maybeSingle()
    reason = failed ? t('memoryChapterFailed', { sequence: failed.sequence }) : t('memoryPending')
  }
  else if (!settings?.serialState || !isReviewedShareReady(settings.serialState, story.last_memory_sequence, sequence, isAdvancedStory(settings))) reason = t('continuityPending')
  return { isPublic: !!story.is_public, reason }
}

export async function submitFeedback(storyId: string, type: 'thumbs_up' | 'thumbs_down' | 'text', content: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Not logged in')

  const parsed = z.object({
    storyId: z.string().uuid(),
    type: z.enum(['thumbs_up', 'thumbs_down', 'text']),
    content: z.string().max(1000),
  }).safeParse({ storyId, type, content })
  if (!parsed.success || (type === 'text' && !content.trim())) throw new Error('反馈内容无效')

  const { error } = await supabase
    .from('user_feedbacks')
    .insert([
      {
        user_id: user.id,
        story_id: storyId,
        feedback_type: type,
        content: content
      }
    ])

  if (error) {
    await logAppError({ source: 'submit_feedback', route: 'actions/submitFeedback', errorCode: error.code || 'FEEDBACK_FAILED', userId: user.id, storyId, error })
    throw new Error('反馈提交失败')
  }

  return { success: true }
}

export type CloudDraft = CloudDraftVersion & { updated_at?: string }

type CloudDraftInput = Omit<DraftVersion, 'localDirty' | 'prompt_request_ids'> & { prompt_request_ids?: string[] }
const cloudDraftSchema = z.object({
  id: uuidSchema, sequence: z.number().int().positive(), prompt: z.string().max(4000),
  content: z.string().max(50000), deviceId: z.string().min(1).max(200), instruction_state: instructionStateSchema.nullish(), prompt_request_ids: promptRequestIdsSchema.optional(),
})

function refillDraftPayload(draft: Omit<CloudDraftInput, 'cloudRevision'> & { cloudRevision?: number }) {
  return {
    id: draft.id, prompt: draft.prompt, content: draft.content, device_id: draft.deviceId, revision: draft.cloudRevision ?? 0,
    prompt_request_ids: draft.prompt_request_ids ?? [], instruction_state: draft.instruction_state ?? {},
  }
}

export async function saveDraftToCloud(storyId: string, draft: CloudDraftInput, refill?: RefillTarget) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false as const, conflict: false as const }

  const parsed = cloudDraftSchema.extend({ storyId: uuidSchema, cloudRevision: z.number().int().nonnegative() }).safeParse({ storyId, ...draft })
  if (!parsed.success) return { success: false as const, conflict: false as const }
  if (refill) {
    if (!refillSchema.safeParse(refill).success) return { success: false as const, conflict: false as const }
    const { data, error } = await supabase.rpc('mutate_story_refill_draft', {
      ...refillParams(storyId, refill), p_action: 'save', p_expected_id: draft.id, p_expected_revision: draft.cloudRevision,
      p_local: refillDraftPayload(draft),
    })
    return refillDraftSaveResult(data, error?.message)
  }
  const { data, error } = await supabase.rpc('save_story_draft', {
    p_story_id: storyId, p_id: draft.id, p_sequence: draft.sequence, p_prompt: draft.prompt,
    p_content: draft.content, p_device_id: draft.deviceId, p_expected_revision: draft.cloudRevision,
    p_prompt_request_ids: draft.prompt_request_ids ?? null,
    p_instruction_state: draft.instruction_state ?? null,
  }).single()

  if (error) {
    await logAppError({ source: 'save_cloud_draft', route: 'actions/saveDraftToCloud', level: 'warn', errorCode: error.code || 'DRAFT_SAVE_FAILED', userId: user.id, storyId, error })
    return { success: false as const, conflict: false as const }
  }
  const result = data as unknown as (CloudDraft & { conflict: boolean }) | null
  if (result?.conflict) return result.id ? { success: false as const, conflict: true as const, serverDraft: result } : { success: false as const, conflict: false as const, missing: true as const }
  return { success: true as const, conflict: false as const, revision: Number(result?.revision || draft.cloudRevision + 1) }
}

function refillDraftSaveResult(data: { success: boolean; draft: CloudDraft | null } | null, error?: string) {
  if (data?.success && data.draft) return { success: true as const, conflict: false as const, revision: data.draft.revision }
  if (data?.draft) return { success: false as const, conflict: true as const, serverDraft: data.draft }
  return { success: false as const, conflict: false as const, missing: Boolean(data), targetChanged: error === 'refill target changed' }
}

export async function replaceConflictedDraft(storyId: string, expectedCloudId: string, expectedRevision: number, draft: Omit<CloudDraftInput, 'cloudRevision'>, refill?: RefillTarget) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false as const, conflict: false as const }
  const parsed = cloudDraftSchema.extend({ storyId: uuidSchema, expectedCloudId: uuidSchema, expectedRevision: z.number().int().positive() })
    .safeParse({ storyId, expectedCloudId, expectedRevision, ...draft })
  if (!parsed.success) return { success: false as const, conflict: false as const }
  if (refill) {
    if (!refillSchema.safeParse(refill).success) return { success: false as const, conflict: false as const }
    const { data, error } = await supabase.rpc('mutate_story_refill_draft', {
      ...refillParams(storyId, refill), p_action: 'replace', p_expected_id: expectedCloudId, p_expected_revision: expectedRevision,
      p_local: refillDraftPayload(draft),
    })
    return refillDraftSaveResult(data, error?.message)
  }
  const { data, error } = await supabase.rpc('replace_conflicted_story_draft', {
    p_story_id: storyId, p_expected_cloud_id: expectedCloudId, p_expected_revision: expectedRevision,
    p_id: draft.id, p_sequence: draft.sequence, p_prompt: draft.prompt, p_content: draft.content, p_device_id: draft.deviceId,
    p_prompt_request_ids: draft.prompt_request_ids ?? null,
    p_instruction_state: draft.instruction_state ?? null,
  }).single()
  if (error) {
    await logAppError({ source: 'replace_cloud_draft', route: 'actions/replaceConflictedDraft', level: 'warn', errorCode: error.code || 'DRAFT_REPLACE_FAILED', userId: user.id, storyId, error })
    return { success: false as const, conflict: false as const }
  }
  const result = data as unknown as (CloudDraft & { conflict: boolean }) | null
  if (result?.conflict) return result.id ? { success: false as const, conflict: true as const, serverDraft: result } : { success: false as const, conflict: false as const, missing: true as const }
  return { success: true as const, conflict: false as const, revision: Number(result?.revision || expectedRevision + 1) }
}

export type DraftConflictArchive = { id: string; created_at: string; local_draft: CloudDraft; cloud_draft: CloudDraft }
export type DraftConflictResolution = 'local' | 'cloud' | 'clear'

export async function resolveDraftConflict(storyId: string, expectedId: string, expectedRevision: number,
  operationId: string, draft: CloudDraftInput, resolution: DraftConflictResolution, refill?: RefillTarget) {
  const parsed = cloudDraftSchema.extend({
    storyId: uuidSchema, expectedId: uuidSchema, expectedRevision: z.number().int().positive(),
    operationId: uuidSchema, cloudRevision: z.number().int().nonnegative(), resolution: z.enum(['local', 'cloud', 'clear']),
  }).safeParse({ ...draft, storyId, expectedId, expectedRevision, operationId, resolution })
  if (!parsed.success) throw new Error('DRAFT_CONFLICT_INVALID')
  const value = parsed.data
  const supabase = await createClient()
  if (refill) {
    if (!refillSchema.safeParse(refill).success) throw new Error('INVALID_DRAFT_CONFLICT')
    const { data, error } = await supabase.rpc('mutate_story_refill_draft', {
      ...refillParams(storyId, refill), p_action: resolution, p_expected_id: expectedId, p_expected_revision: expectedRevision,
      p_local: refillDraftPayload(value), p_operation_id: operationId,
    })
    if (error || !data) throw new Error('DRAFT_CONFLICT_ARCHIVE_FAILED')
    return data as { success: boolean; draft: CloudDraft | null }
  }
  const { data, error } = await supabase.rpc('resolve_story_draft_conflict', {
    p_story_id: storyId, p_expected_id: expectedId, p_expected_revision: expectedRevision, p_operation_id: operationId,
    p_resolution: resolution,
    p_local: {
      id: value.id, sequence: value.sequence, prompt: value.prompt, content: value.content, revision: value.cloudRevision,
      device_id: value.deviceId, prompt_request_ids: value.prompt_request_ids ?? [], instruction_state: value.instruction_state ?? {},
    },
  })
  if (error || !data) throw new Error('DRAFT_CONFLICT_ARCHIVE_FAILED')
  return data as { success: boolean; draft: CloudDraft | null }
}

export async function listDraftConflicts(storyId: string, offset = 0, refill?: RefillTarget) {
  if (!uuidSchema.safeParse(storyId).success || !Number.isSafeInteger(offset) || offset < 0) throw new Error('INVALID_DRAFT_CONFLICT')
  const supabase = await createClient()
  const query = supabase.from('story_draft_conflicts').select('id, created_at').eq('story_id', storyId)
  const scoped = refill ? query.eq('refill_segment_id', refill.segmentId).eq('refill_visibility_version', refill.visibilityVersion)
    : query.is('refill_segment_id', null)
  const { data, error } = await scoped.order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + 19)
  if (error) throw new Error('DRAFT_CONFLICT_ARCHIVE_FAILED')
  return data as Pick<DraftConflictArchive, 'id' | 'created_at'>[]
}

export async function readDraftConflict(storyId: string, id: string) {
  if (!uuidSchema.safeParse(storyId).success || !uuidSchema.safeParse(id).success) throw new Error('INVALID_DRAFT_CONFLICT')
  const supabase = await createClient()
  const { data, error } = await supabase.from('story_draft_conflicts').select('id, created_at, local_draft, cloud_draft')
    .eq('story_id', storyId).eq('id', id).single()
  if (error || !data) throw new Error('DRAFT_CONFLICT_ARCHIVE_FAILED')
  return data as DraftConflictArchive
}

export async function getCloudDraft(storyId: string, refill?: RefillTarget) {
  const supabase = await createClient()
  if (refill) {
    if (!uuidSchema.safeParse(storyId).success || !refillSchema.safeParse(refill).success) throw new Error('INVALID_REQUEST')
    const { data, error } = await refillDraftQuery(supabase, storyId, refill).maybeSingle()
    if (error) throw new Error('DRAFT_UNAVAILABLE')
    if (!data) return null
    const { id, sequence, prompt, content, revision, device_id, updated_at, prompt_request_ids, instruction_state } = data
    return { id, sequence, prompt, content, revision, device_id, updated_at, prompt_request_ids, instruction_state }
  }
  const { data, error } = await supabase
    .from('story_drafts')
    .select('id, sequence, prompt, content, revision, device_id, updated_at, prompt_request_ids, instruction_state')
    .eq('story_id', storyId)
    .maybeSingle()

  if (error) throw new Error('读取云草稿失败')
  if (!data) return null
  return data
}

export async function deleteCloudDraft(storyId: string, draftId: string, revision: number, refill?: RefillTarget) {
  if (!uuidSchema.safeParse(storyId).success || !uuidSchema.safeParse(draftId).success || !Number.isSafeInteger(revision) || revision < 1) throw new Error('删除云草稿失败')
  const supabase = await createClient()
  if (refill) {
    if (!refillSchema.safeParse(refill).success) throw new Error('INVALID_REQUEST')
    const { data, error } = await supabase.rpc('mutate_story_refill_draft', {
      ...refillParams(storyId, refill), p_action: 'delete', p_expected_id: draftId, p_expected_revision: revision,
    })
    if (error) throw new Error('DRAFT_UNAVAILABLE')
    return data?.success === true
  }
  const { data, error } = await supabase.rpc('delete_story_draft', { p_story_id: storyId, p_id: draftId, p_revision: revision })
  if (error) throw new Error('删除云草稿失败')
  return data === true
}

export async function getChapterVersions(storyId: string, segmentId: string) {
  if (!uuidSchema.safeParse(storyId).success || !uuidSchema.safeParse(segmentId).success) throw new Error('INVALID_SEGMENT')
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('SAVE_PERMISSION_DENIED')
  const { data, error } = await supabase.from('story_segment_versions').select('id, content, created_at')
    .eq('story_id', storyId).eq('segment_id', segmentId).order('created_at', { ascending: false }).limit(50)
  if (error) throw new Error('VERSION_LOAD_FAILED')
  return data as { id: string; content: string; created_at: string }[]
}
