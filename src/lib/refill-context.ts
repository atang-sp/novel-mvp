import { chapterEnding } from '@/lib/chapter-handoff'
import { continuationPlanSchema } from '@/lib/generation-writing-context'
import { isAdvancedStory } from '@/lib/prompts/advanced'
import { defaultSerialState, SerialStateSchema } from '@/lib/serial-continuity'
import type { getSupabaseAdmin } from '@/lib/supabase-admin'
import type { createClient } from '@/utils/supabase/server'
import { refillParams, type RefillTarget } from './refill-target'

type OwnerClient = Awaited<ReturnType<typeof createClient>>
type Admin = ReturnType<typeof getSupabaseAdmin>
type Story = {
  settings: Record<string, unknown> | null
  premise: string | null
  last_memory_sequence: number
  memory_rebuild_from: number | null
  review_context_version: number
}

export async function readRefillTarget(client: OwnerClient, storyId: string, target: RefillTarget) {
  return client.rpc('get_story_refill_target', refillParams(storyId, target)).maybeSingle<{ sequence: number; active: boolean }>()
}

export function refillDraftQuery(client: OwnerClient, storyId: string, target: RefillTarget) {
  return client.from('story_refill_drafts').select('id, sequence, prompt, content, revision, device_id, updated_at, prompt_request_ids, instruction_state, plan, plan_version, plan_context_version')
    .eq('story_id', storyId).eq('segment_id', target.segmentId).eq('visibility_version', target.visibilityVersion)
}

export function refillLore<T extends { entity_state: unknown }>(cards: T[]): T[] {
  return cards.filter(card => {
    const state = card.entity_state as { source?: string } | null
    return state?.source !== 'memory-worker' && !('name' in card && card.name === '全书连续性档案')
  })
}

export async function readRefillContext(client: OwnerClient, admin: Admin, storyId: string, target: RefillTarget, story: Story, draftId?: string) {
  const { data: chapter, error } = await readRefillTarget(client, storyId, target)
  if (error) return { ok: false as const, code: 'CONTINUITY_CONTEXT_UNAVAILABLE', status: 503 }
  if (!chapter?.active) return { ok: false as const, code: 'REFILL_TARGET_CHANGED', status: 409 }
  if (story.memory_rebuild_from != null) return { ok: false as const, code: 'CONTINUITY_CONTEXT_PENDING', status: 409 }
  const { sequence } = chapter
  const [prior, following, pending, draft] = await Promise.all([
    client.from('story_segments').select('sequence, content').eq('story_id', storyId).lt('sequence', sequence).order('sequence', { ascending: false }).limit(1).maybeSingle(),
    client.from('story_segments').select('sequence, content').eq('story_id', storyId).gt('sequence', sequence).order('sequence').limit(1).maybeSingle(),
    client.from('story_segments').select('sequence').eq('story_id', storyId).gt('sequence', story.last_memory_sequence).limit(1).maybeSingle(),
    refillDraftQuery(client, storyId, target).maybeSingle(),
  ])
  if (prior.error || following.error || pending.error || draft.error) return { ok: false as const, code: 'CONTINUITY_CONTEXT_UNAVAILABLE', status: 503 }
  if (pending.data) return { ok: false as const, code: 'CONTINUITY_CONTEXT_PENDING', status: 409 }
  if (draftId && draft.data?.id !== draftId) return { ok: false as const, code: 'SAVE_DRAFT_CONFLICT', status: 409 }

  const settings = story.settings || {}
  const previousSequence = prior.data?.sequence ?? 0
  let state = defaultSerialState(typeof settings.opening === 'string' ? settings.opening : '', story.premise || '', isAdvancedStory(settings))
  if (previousSequence > 0) {
    const snapshot = await admin.from('serial_state_snapshots').select('state').eq('story_id', storyId).eq('chapter', previousSequence).maybeSingle()
    const parsed = SerialStateSchema.safeParse(snapshot.data?.state)
    if (snapshot.error) return { ok: false as const, code: 'CONTINUITY_CONTEXT_UNAVAILABLE', status: 503 }
    if (!parsed.success || parsed.data.lastReviewedChapter !== previousSequence) {
      return { ok: false as const, code: 'CONTINUITY_CONTEXT_PENDING', status: 409 }
    }
    state = parsed.data
  }
  const savedPlan = draft.data?.plan_context_version === story.review_context_version
    ? continuationPlanSchema.safeParse(draft.data?.plan).data
    : undefined
  state = { ...state, chapterPlans: [...state.chapterPlans.filter(plan => plan.chapter < sequence), ...(savedPlan ? [savedPlan] : [])] }
  const handoff = following.data && { sequence: following.data.sequence, excerpt: Array.from(following.data.content).slice(0, 1500).join('') }
  return {
    ok: true as const, sequence, previousSequence, previousContent: prior.data?.content || '',
    priorEnding: chapterEnding(prior.data?.content), handoff, draft: draft.data, state, savedPlan,
    settings: { ...settings, serialState: state } as Record<string, unknown>,
  }
}

export type RefillHandoff = { sequence: number; excerpt: string }

export function refillHandoffPrompt(sequence: number, handoff: RefillHandoff | null, locale = 'zh') {
  const target = handoff && {
    en: `[Transition target — opening of retained Chapter ${handoff.sequence}]\n${handoff.excerpt}`,
    zh: `[衔接目标：保留的第 ${handoff.sequence} 章开头]\n${handoff.excerpt}`,
    'zh-TW': `[銜接目標：保留的第 ${handoff.sequence} 章開頭]\n${handoff.excerpt}`,
    ja: `[接続先：残っている第 ${handoff.sequence} 章の冒頭]\n${handoff.excerpt}`,
  }
  const instruction = {
    en: `[Refill Chapter ${sequence}] Work within this chapter. The following opening, when present, is a transition target. Keep its text and events in that chapter.`,
    zh: `[补写第 ${sequence} 章] 只处理本章。如果提供后章开头，把它作为衔接目标，后章原文及其中发生的事件留在后章。`,
    'zh-TW': `[補寫第 ${sequence} 章] 只處理本章。如果提供後章開頭，把它作為銜接目標，後章原文及其中發生的事件留在後章。`,
    ja: `[第 ${sequence} 章の補筆] この章の範囲で作業してください。後続章の冒頭がある場合は接続先として使い、本文や出来事は後続章に残してください。`,
  }
  const language = locale === 'en' || locale === 'zh-TW' || locale === 'ja' ? locale : 'zh'
  return [instruction[language], target?.[language]].filter(Boolean).join('\n\n')
}

export async function storeRefillPlan(admin: Admin, storyId: string, target: RefillTarget, draftId: string,
  expectedPlan: string | null, contextVersion: number, plan: unknown) {
  const { data, error } = await admin.rpc('set_story_refill_plan', {
    ...refillParams(storyId, target), p_draft_id: draftId, p_expected_plan: expectedPlan,
    p_context_version: contextVersion, p_plan: plan,
  })
  if (error) throw error
  return typeof data === 'string' ? data : null
}
