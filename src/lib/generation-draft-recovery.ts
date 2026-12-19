import { appendChapterProse } from './chapter-boundary'
import { finishContinuation, recordContinuationOutput, sameInstructionState, type InstructionState } from './chapter-instructions'
import { MAX_CHAPTER_LENGTH } from './chapter-limits'
import { samePromptRequests, type DraftVersion } from './draft-sync'

type DraftSnapshot = Pick<DraftVersion, 'id' | 'sequence' | 'prompt' | 'content' | 'prompt_request_ids' | 'instruction_state'>

export type DraftRecovery = {
  base: DraftSnapshot
  expected: DraftSnapshot
  startedAt: number
  instructionState?: InstructionState | null
  throughEnd?: boolean
  stage?: { next?: 2 | 3 }
}

export type GenerationOutput = { content: string; complete: boolean }

export function snapshotGenerationDraft(draft: DraftSnapshot): DraftSnapshot {
  const { id, sequence, prompt, content, prompt_request_ids, instruction_state } = draft
  return { id, sequence, prompt, content, prompt_request_ids, instruction_state }
}

export function matchesGenerationDraft(draft: DraftSnapshot, expected: DraftSnapshot) {
  return draft.id === expected.id && draft.sequence === expected.sequence && draft.prompt === expected.prompt &&
    draft.content === expected.content && samePromptRequests(draft.prompt_request_ids, expected.prompt_request_ids) &&
    sameInstructionState(draft.instruction_state, expected.instruction_state)
}

export function recoverGenerationDraft(recovery: DraftRecovery, requestId: string, output: GenerationOutput, settled: boolean): DraftSnapshot | null {
  const { base, expected, throughEnd, stage } = recovery
  const content = appendChapterProse(base.content, output.content, base.sequence)
  if (!output.content.trim() || content.length > MAX_CHAPTER_LENGTH) return null

  let instruction_state = recordContinuationOutput(recovery.instructionState,
    { start: content.length - output.content.length, end: content.length },
    throughEnd === undefined ? undefined : { id: requestId, throughEnd })
  const prompt_request_ids = [...base.prompt_request_ids, requestId]
  let nextContent = content
  if (settled && output.complete) {
    instruction_state = finishContinuation(instruction_state)
    if (stage && !stage.next) instruction_state = { ...instruction_state, stage: undefined }
    if (stage?.next && content.length + 2 < MAX_CHAPTER_LENGTH) {
      nextContent += '\n\n'
      instruction_state = { ...instruction_state, stage: { number: stage.next, offset: nextContent.length } }
    }
  }
  const next = { ...base, content: nextContent, instruction_state, prompt_request_ids }
  if (matchesGenerationDraft(next, expected)) return next

  // The database checkpoint can trail the live stream. Never replace a longer or divergent draft.
  const expectedProseLength = expected.content.length - base.content.length
  const includesExpected = [expectedProseLength, expectedProseLength - 2].some(length => length >= 0 &&
    appendChapterProse(base.content, output.content.slice(0, length), base.sequence) === expected.content)
  return includesExpected ? next : null
}

export type RecoveredMergeResult =
  | { status: 'merged'; draft: DraftSnapshot }
  | { status: 'unchanged' }
  | { status: 'review' }

export function applyRecoveredGenerationOutput(params: {
  currentDraft: DraftSnapshot | null
  storedDraft: DraftSnapshot | null
  recovery: DraftRecovery
  requestId: string
  output: GenerationOutput
  settled: boolean
}): RecoveredMergeResult {
  const { currentDraft, storedDraft, recovery, requestId, output, settled } = params
  if (!currentDraft || !matchesGenerationDraft(currentDraft, recovery.expected)) {
    return { status: 'review' }
  }
  const next = recoverGenerationDraft(recovery, requestId, output, settled)
  if (!next) return { status: 'review' }
  if (matchesGenerationDraft(currentDraft, next)) return { status: 'unchanged' }
  if (!storedDraft || !matchesGenerationDraft(storedDraft, recovery.expected)) {
    return { status: 'review' }
  }
  return { status: 'merged', draft: next }
}
