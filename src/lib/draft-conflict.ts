import { instructionStateSchema, stageProgress, type InstructionState } from './chapter-instructions'
import { chapterRevisionChanges } from './chapter-revision-diff'
import { samePromptRequests } from './draft-sync'
import { legacyPromptInstruction } from './generation-prompt'

export interface ConflictDraftInfo {
  id?: string
  sequence: number
  prompt: string
  content: string
  prompt_request_ids?: string[]
  instruction_state?: InstructionState | null
  deviceId: string
  updatedAt?: string
}

export type ConflictDifference =
  | { kind: 'sequence'; local: number; server: number }
  | { kind: 'goal'; local: string; server: string }
  | { kind: 'goalCleared'; local: boolean; server: boolean }
  | { kind: 'stage'; local: number | null; server: number | null }
  | { kind: 'continuations'; localCount: number; serverCount: number; localThroughEnd: number; serverThroughEnd: number }
  | { kind: 'revisions'; local: string[]; server: string[] }
  | { kind: 'ranges'; localCount: number; serverCount: number }
  | { kind: 'planRefresh'; local: boolean; server: boolean }
  | { kind: 'splitOrigin'; local: boolean; server: boolean }
  | { kind: 'draftIdentity' }

function canonicalStrings(values: readonly string[] = []) {
  return JSON.stringify([...values])
}

function canonicalRanges(ranges?: InstructionState['ranges']) {
  return JSON.stringify(
    Object.entries(ranges ?? {}).sort(([a], [b]) => a.localeCompare(b)),
  )
}

function canonicalRevisions(revisions?: InstructionState['revisions']) {
  return JSON.stringify(
    (revisions ?? []).map(item => ({ id: item.id, text: item.text, range: item.range })),
  )
}

export function differingExcerpt(text: string, otherText: string, maxLength = 240): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  if (text.length <= maxLength * 1.6 && text !== otherText) return text
  if (text === otherText) {
    return trimmed.length <= maxLength ? trimmed : `${trimmed.slice(0, maxLength).trimEnd()}…`
  }
  const limit = Math.min(text.length, otherText.length)
  let firstDiff = 0
  while (firstDiff < limit && text[firstDiff] === otherText[firstDiff]) firstDiff++
  if (firstDiff < 40) {
    return text.length <= maxLength ? text : `${text.slice(0, maxLength).trimEnd()}…`
  }
  const start = Math.max(0, firstDiff - 48)
  const end = Math.min(text.length, start + maxLength)
  const slice = text.slice(start, end)
  return `${start > 0 ? '…' : ''}${slice}${end < text.length ? '…' : ''}`
}

export function describeDraftConflict(local: ConflictDraftInfo, server: ConflictDraftInfo) {
  const localState = instructionStateSchema.safeParse(local.instruction_state ?? {}).data ?? {}
  const serverState = instructionStateSchema.safeParse(server.instruction_state ?? {}).data ?? {}
  const localRequests = local.prompt_request_ids ?? []
  const serverRequests = server.prompt_request_ids ?? []
  const sequenceChanged = local.sequence !== server.sequence
  const proseChanged = local.content !== server.content
  const proseBlocks = proseChanged ? chapterRevisionChanges(server.content, local.content) : []
  const proseFormattingChanged = proseChanged && proseBlocks.length === 0

  const differences: ConflictDifference[] = []
  if (sequenceChanged) {
    differences.push({ kind: 'sequence', local: local.sequence, server: server.sequence })
  }

  const localGoal = (legacyPromptInstruction(local.prompt) ?? '').trim()
  const serverGoal = (legacyPromptInstruction(server.prompt) ?? '').trim()
  if (localGoal !== serverGoal) {
    differences.push({ kind: 'goal', local: localGoal, server: serverGoal })
  }

  const localCleared = Boolean(localState.chapterGoalCleared)
  const serverCleared = Boolean(serverState.chapterGoalCleared)
  if (localCleared !== serverCleared) {
    differences.push({ kind: 'goalCleared', local: localCleared, server: serverCleared })
  }

  const localStage = stageProgress(local.prompt, localState)
  const serverStage = stageProgress(server.prompt, serverState)
  if ((localStage?.number ?? null) !== (serverStage?.number ?? null) || (localStage?.offset ?? null) !== (serverStage?.offset ?? null)) {
    differences.push({ kind: 'stage', local: localStage?.number ?? null, server: serverStage?.number ?? null })
  }

  const localThroughEnd = localState.continuationThroughEnd ?? []
  const serverThroughEnd = serverState.continuationThroughEnd ?? []
  if (!samePromptRequests(localRequests, serverRequests) ||
    canonicalStrings(localThroughEnd) !== canonicalStrings(serverThroughEnd) ||
    (localState.unfinishedContinuation ?? null) !== (serverState.unfinishedContinuation ?? null)) {
    differences.push({
      kind: 'continuations',
      localCount: localRequests.length,
      serverCount: serverRequests.length,
      localThroughEnd: localThroughEnd.length,
      serverThroughEnd: serverThroughEnd.length,
    })
  }

  if (canonicalRevisions(localState.revisions) !== canonicalRevisions(serverState.revisions)) {
    differences.push({
      kind: 'revisions',
      local: (localState.revisions ?? []).map(item => item.text),
      server: (serverState.revisions ?? []).map(item => item.text),
    })
  }

  if (canonicalRanges(localState.ranges) !== canonicalRanges(serverState.ranges)) {
    differences.push({
      kind: 'ranges',
      localCount: Object.keys(localState.ranges ?? {}).length,
      serverCount: Object.keys(serverState.ranges ?? {}).length,
    })
  }

  if (Boolean(localState.planRefreshPending) !== Boolean(serverState.planRefreshPending)) {
    differences.push({
      kind: 'planRefresh',
      local: Boolean(localState.planRefreshPending),
      server: Boolean(serverState.planRefreshPending),
    })
  }

  if (Boolean(localState.splitFromChapterId) !== Boolean(serverState.splitFromChapterId) ||
    localState.splitFromChapterId !== serverState.splitFromChapterId) {
    differences.push({
      kind: 'splitOrigin',
      local: Boolean(localState.splitFromChapterId),
      server: Boolean(serverState.splitFromChapterId),
    })
  }

  if (!sequenceChanged && !proseChanged && differences.length === 0 && local.id && server.id && local.id !== server.id) {
    differences.push({ kind: 'draftIdentity' })
  }

  return {
    sequenceChanged,
    proseChanged,
    proseFormattingChanged,
    proseBlocks,
    differences,
    localGoal,
    serverGoal,
    localExcerpt: differingExcerpt(local.content, server.content),
    serverExcerpt: differingExcerpt(server.content, local.content),
  }
}
