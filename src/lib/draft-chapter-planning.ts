import { checkChapterPlanLimit, ensureChapterPlan } from '@/lib/chapter-planning'
import { formatWritingDirections, instructionStateSchema } from '@/lib/chapter-instructions'
import { isAdvancedStory } from '@/lib/prompts/advanced'
import { resolveChapterInstructions, type ChapterInstructionInput } from '@/lib/resolve-chapter-instructions'
import { SerialStateSchema } from '@/lib/serial-continuity'
import type { getSupabaseAdmin } from '@/lib/supabase-admin'

type PlanStatus = 'ready' | 'pending' | 'unavailable'

export async function prepareDraftChapterPlan(admin: ReturnType<typeof getSupabaseAdmin>, input: ChapterInstructionInput & {
  storyId: string; userId: string; chapterId: string; sequence: number; splitFromChapterId?: string; content: string; signal?: AbortSignal
}): Promise<PlanStatus> {
  const { storyId, userId, chapterId, sequence, splitFromChapterId, signal } = input
  const { data: story, error } = await admin.from('stories').select('premise, settings, last_memory_sequence, last_allocated_sequence, memory_rebuild_from, chapter_visibility_revision, long_term_outline, review_preferences')
    .eq('id', storyId).eq('user_id', userId).maybeSingle()
  if (error || !story) return 'unavailable'
  if (story.memory_rebuild_from != null || (story.last_allocated_sequence ?? story.last_memory_sequence) !== sequence - 1) return 'pending'
  if (story.last_memory_sequence !== sequence - 1) {
    const prior = await admin.from('story_segments').select('sequence').eq('story_id', storyId)
      .is('withdrawn_at', null).lt('sequence', sequence).order('sequence', { ascending: false }).limit(1)
    if (prior.error) return 'unavailable'
    if ((prior.data?.[0]?.sequence ?? 0) !== story.last_memory_sequence) return 'pending'
  }
  if (isAdvancedStory(story.settings)) return 'ready'
  const parsed = SerialStateSchema.safeParse(story.settings?.serialState)
  if (!parsed.success) return 'unavailable'
  if (parsed.data.chapterPlans.some(plan => plan.chapter === sequence)) return 'ready'

  if (splitFromChapterId) {
    const [draft, origin] = await Promise.all([
      admin.from('story_drafts').select('instruction_state')
        .eq('story_id', storyId).eq('id', chapterId).eq('sequence', sequence).maybeSingle(),
      admin.from('story_segments').select('id')
        .eq('story_id', storyId).eq('id', splitFromChapterId).eq('sequence', sequence - 1).maybeSingle(),
    ])
    const state = instructionStateSchema.safeParse(draft.data?.instruction_state)
    if (draft.error || origin.error || !origin.data || !state.success || state.data.splitFromChapterId !== splitFromChapterId) return 'unavailable'
  }
  const lore = await admin.from('lore_cards').select('name, aliases, category, content, entity_state, pinned, archived').eq('story_id', storyId)
  if (lore.error) return 'unavailable'
  const limit = await checkChapterPlanLimit(admin, userId)
  if (!limit.ok) return 'unavailable'
  const reviewPreferences = typeof story.review_preferences === 'string' ? story.review_preferences : ''
  const { sources } = await resolveChapterInstructions(admin, {
    ...input, settings: story.settings, premise: story.premise || '', preferences: reviewPreferences,
    memoryRevision: story.chapter_visibility_revision,
  })
  const plan = await ensureChapterPlan({
    admin, storyId, userId, sequence, settings: story.settings, premise: story.premise || '',
    outline: story.long_term_outline, reviewPreferences, loreCards: lore.data || [],
    existingProse: input.content, directions: formatWritingDirections(sources, { excludeKinds: ['preferences'] }), signal,
  })
  return plan.ok ? 'ready' : plan.error === 'CONTINUITY_CONTEXT_PENDING' ? 'pending' : 'unavailable'
}
