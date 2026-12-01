import { chapterDirection, relocateInstructionState, storyInstructionSources, type InstructionRange, type InstructionSource, type InstructionState } from '@/lib/chapter-instructions'
import { legacyPromptInstruction, type PromptSnapshotMode } from '@/lib/generation-prompt'
import type { getSupabaseAdmin } from '@/lib/supabase-admin'

import { generationWritingContextSchema, type GenerationWritingContext } from './generation-writing-context'

export type ChapterInstructionInput = {
  prompt: string
  prompt_request_ids?: string[]
  instruction_state?: InstructionState | null
}

type Snapshot = {
  request_id: string
  mode: PromptSnapshotMode
  author_instruction: string
  chapter_instruction: string | null
  supplemental_instruction: string
  is_default: boolean
  history_incomplete: boolean
  scope_start: number | null
  writing_context?: unknown
}

const legacySupplement = /\n\n\[续写补充指令\] /

export async function resolveChapterInstructions(client: ReturnType<typeof getSupabaseAdmin>, input: ChapterInstructionInput & {
  storyId: string
  chapterId?: string
  sequence: number
  premise: string
  settings: Record<string, unknown>
  content: string
  preferences?: string
}) {
  const sources: InstructionSource[] = storyInstructionSources(input.premise, input.settings, input.sequence)
  const ids = input.prompt_request_ids ?? []
  const prompts: Snapshot[] = []
  if (ids.length) {
    if (!input.chapterId) throw new Error('INVALID_PROMPT_HISTORY')
    const byId = new Map<string, Snapshot>()
    for (let index = 0; index < ids.length; index += 50) {
      const { data, error } = await client.from('generation_prompt_snapshots')
        .select('request_id, mode, author_instruction, chapter_instruction, supplemental_instruction, is_default, history_incomplete, scope_start, writing_context')
        .eq('story_id', input.storyId).eq('draft_id', input.chapterId).eq('sequence', input.sequence).in('request_id', ids.slice(index, index + 50))
      if (error || !data) throw new Error('PROMPT_HISTORY_UNAVAILABLE')
      for (const snapshot of data as Snapshot[]) byId.set(snapshot.request_id, snapshot)
    }
    for (const id of ids) {
      const snapshot = byId.get(id)
      if (!snapshot) throw new Error('INVALID_PROMPT_HISTORY')
      prompts.push(snapshot)
    }
  }
  const add = (source?: InstructionSource) => { if (source) sources.push(source) }
  const [legacyBase, ...legacySupplements] = (legacyPromptInstruction(input.prompt) || '').split(legacySupplement)
  const first = prompts[0]
  const firstStage = first?.mode === 'stage' || first?.mode === 'stage_continuation'
  const firstAuthor = firstStage ? first.chapter_instruction
    : first?.is_default ? '' : first?.chapter_instruction ?? first?.author_instruction
  // A chapter instruction supplied for this version is authoritative. Legacy
  // default boilerplate and old stage markers are recovered through snapshots.
  const chapter = input.instruction_state?.chapterGoalCleared || first?.is_default && legacyBase === first.author_instruction ? ''
    : legacyBase || firstAuthor || (firstStage && !sources.some(source => source.kind === 'opening') && first.author_instruction !== input.premise ? first.author_instruction : '')
  add(chapterDirection('preferences', 'preferences', input.preferences))
  add(chapterDirection('chapter', 'chapter', chapter))

  const scoped = (range?: { start: number; end: number } | null) =>
    range && range.start < range.end && range.end <= input.content.length ? range : null
  const pushContinuation = (id: string, text?: string | null, customRange?: InstructionRange | null) => {
    const throughEnd = input.instruction_state?.continuationThroughEnd?.includes(id)
    const activeAtBreakpoint = throughEnd || input.instruction_state?.unfinishedContinuation === id
    const range = customRange ?? scoped(input.instruction_state?.ranges?.[id])
    const source = chapterDirection(id, 'continuation', text ?? undefined,
      throughEnd && range ? { ...range, end: input.content.length } : range)
    if (source) sources.push({ ...source, ...(activeAtBreakpoint && { activeAtBreakpoint }) })
  }
  const mirrored = new Set<string>()
  legacySupplements.forEach((text, index) => {
    const legacyKey = `legacy:${index}`
    const legacyRange = scoped(input.instruction_state?.ranges?.[legacyKey])
    // Older releases stored a direction both in the draft prompt and in a
    // snapshot without offsets. A modern scoped snapshot is a new occurrence.
    const old = prompts.find(snapshot => snapshot.scope_start == null && snapshot.supplemental_instruction === text &&
      !mirrored.has(snapshot.request_id))
    if (old) mirrored.add(old.request_id)
    const key = old && !legacyRange ? old.request_id : legacyKey
    pushContinuation(key, text, legacyRange)
  })
  for (const snapshot of prompts) {
    if (mirrored.has(snapshot.request_id)) continue
    pushContinuation(snapshot.request_id, snapshot.supplemental_instruction)
  }
  for (const revision of input.instruction_state?.revisions ?? []) {
    add(chapterDirection(revision.id, 'revision', revision.text, revision.range === 'chapter' ? 'chapter' : scoped(revision.range)))
  }
  const writingContexts = prompts.flatMap(snapshot => {
    const parsed = generationWritingContextSchema.safeParse(snapshot.writing_context)
    return parsed.success ? [{ requestId: snapshot.request_id, ...parsed.data }] : []
  })
  return { sources, writingContexts, historyIncomplete: !first || prompts.some(snapshot => snapshot.history_incomplete) || sources.some(source => source.range === null) }
}

export function instructionStateForReview(state: InstructionState | null | undefined, content: string) {
  return relocateInstructionState(state, content, content.trim()) ?? {}
}

export function continuationPlanFor(
  contexts: (GenerationWritingContext & { requestId: string })[],
  state: InstructionState | null | undefined,
  length: number,
  mode: 'write' | 'review',
) {
  return contexts.findLast(({ requestId, continuationPlan }) => {
    const range = state?.ranges?.[requestId]
    if (!continuationPlan || !range || range.start >= length || range.end > length) return false
    return state?.continuationThroughEnd?.includes(requestId) ||
      (mode === 'write' ? state?.unfinishedContinuation === requestId : range.end === length)
  })?.continuationPlan
}
