import { checkChapterPlanLimit, ensureChapterPlan } from '@/lib/chapter-planning'
import { formatWritingDirections, instructionStateSchema } from '@/lib/chapter-instructions'
import { isAdvancedStory } from '@/lib/prompts/advanced'
import { resolveChapterInstructions, type ChapterInstructionInput } from '@/lib/resolve-chapter-instructions'
import { SerialStateSchema } from '@/lib/serial-continuity'
import type { getSupabaseAdmin } from '@/lib/supabase-admin'

type PlanStatus = 'ready' | 'pending' | 'unavailable'

export async function prepareSplitChapterPlan(admin: ReturnType<typeof getSupabaseAdmin>, input: ChapterInstructionInput & {
  storyId: string; userId: string; chapterId: string; sequence: number; splitFromChapterId: string; content: string; signal?: AbortSignal
}): Promise<PlanStatus> {
  const { storyId, userId, chapterId, sequence, splitFromChapterId, signal } = input
  const { data: story, error } = await admin.from('stories').select('premise, settings, last_memory_sequence, long_term_outline, review_preferences')
    .eq('id', storyId).eq('user_id', userId).maybeSingle()
  if (error || !story) return 'unavailable'
  if (story.last_memory_sequence !== sequence - 1) return 'pending'
  if (isAdvancedStory(story.settings)) return 'ready'
  const parsed = SerialStateSchema.safeParse(story.settings?.serialState)
  if (!parsed.success) return 'unavailable'
  if (parsed.data.chapterPlans.some(plan => plan.chapter === sequence)) return 'ready'

  const [draft, chapters, lore] = await Promise.all([
    admin.from('story_drafts').select('instruction_state')
      .eq('story_id', storyId).eq('id', chapterId).eq('sequence', sequence).maybeSingle(),
    admin.from('story_segments').select('id, sequence')
      .eq('story_id', storyId).lt('sequence', sequence).order('sequence', { ascending: false }).limit(1),
    admin.from('lore_cards').select('name, aliases, category, content, entity_state, pinned, archived').eq('story_id', storyId),
  ])
  const state = instructionStateSchema.safeParse(draft.data?.instruction_state)
  if (draft.error || chapters.error || lore.error || !draft.data || !state.success || state.data.splitFromChapterId !== splitFromChapterId ||
    chapters.data?.[0]?.id !== splitFromChapterId || chapters.data[0].sequence !== sequence - 1) return 'unavailable'
  const limit = await checkChapterPlanLimit(admin, userId)
  if (!limit.ok) return 'unavailable'
  const reviewPreferences = typeof story.review_preferences === 'string' ? story.review_preferences : ''
  const { sources } = await resolveChapterInstructions(admin, {
    ...input, settings: story.settings, premise: story.premise || '', preferences: reviewPreferences,
  })
  const plan = await ensureChapterPlan({
    admin, storyId, userId, sequence, settings: story.settings, premise: story.premise || '',
    outline: story.long_term_outline, reviewPreferences, loreCards: lore.data || [],
    existingProse: input.content, directions: formatWritingDirections(sources, { excludeKinds: ['preferences'] }), signal,
  })
  return plan.ok ? 'ready' : plan.error === 'CONTINUITY_CONTEXT_PENDING' ? 'pending' : 'unavailable'
}
