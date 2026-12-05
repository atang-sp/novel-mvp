import { checkChapterPlanLimit, ensureChapterPlan } from '@/lib/chapter-planning'
import { formatWritingDirections } from '@/lib/chapter-instructions'
import { resolveChapterInstructions, type ChapterInstructionInput } from '@/lib/resolve-chapter-instructions'
import type { getSupabaseAdmin } from '@/lib/supabase-admin'
import { refillHandoffPrompt, storeRefillPlan, type readRefillContext } from './refill-context'
import type { RefillTarget } from './refill-target'

export async function prepareRefillPlan(admin: ReturnType<typeof getSupabaseAdmin>, target: RefillTarget,
  context: Extract<Awaited<ReturnType<typeof readRefillContext>>, { ok: true }>, input: ChapterInstructionInput & {
    storyId: string; userId: string; draftId: string; premise: string; content: string
    reviewPreferences: string; memoryRevision: number; contextVersion: number; signal?: AbortSignal
    loreCards: NonNullable<Parameters<typeof ensureChapterPlan>[0]['loreCards']>
  }) {
  const limit = await checkChapterPlanLimit(admin, input.userId)
  if (!limit.ok) return { ok: false as const, error: 'CHAPTER_PLAN_UNAVAILABLE' as const }
  const { settings, sequence, priorEnding } = context
  const { sources } = await resolveChapterInstructions(admin, {
    ...input, chapterId: input.draftId, sequence, settings, preferences: input.reviewPreferences,
  })
  return ensureChapterPlan({
    ...input, admin, settings, sequence, priorEnding, existingProse: input.content,
    directions: formatWritingDirections(sources, { excludeKinds: ['preferences'] }),
    refillGuidance: refillHandoffPrompt(sequence, context.handoff, String(settings.language || 'zh')),
    saveRefillPlan: plan => storeRefillPlan(admin, input.storyId, target, input.draftId,
      context.draft?.plan_version ?? null, input.contextVersion, plan),
  })
}
