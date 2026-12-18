import { createHash } from 'node:crypto'
import { matchesGenerationDraft, recoverGenerationDraft, type GenerationOutput } from './generation-draft-recovery'
import { sameInstructionState, type InstructionState } from './chapter-instructions'
import { samePromptRequests, cloudAsDraft, type CloudDraftVersion } from './draft-sync'
import type { RefillTarget } from './refill-target'

export type RecoveryBase = {
  id: string
  sequence: number
  revision: number
  offset: number
  hash: string
  prompt: string
  ids: string[]
  state: InstructionState
  baseState?: InstructionState
  throughEnd?: boolean
  stage?: number
  stageOffset?: number
  next?: 2 | 3
  refill?: RefillTarget
  mode: string
}

export function historyCandidate(
  b: RecoveryBase,
  cloud: CloudDraftVersion | null,
  requestId: string,
  output: GenerationOutput,
) {
  if (
    !Number.isInteger(b.offset) ||
    b.ids.includes(requestId) ||
    (cloud?.revision ?? 0) < b.revision ||
    (cloud && (cloud.id !== b.id || cloud.sequence !== b.sequence || cloud.prompt !== b.prompt)) ||
    (!cloud &&
      (b.offset || b.ids.length || b.refill || !(b.mode === 'chapter' || (b.mode === 'stage' && b.stage === 1))))
  )
    return null
  if (
    b.stage &&
    (b.state.stage?.number !== b.stage || b.state.stage.offset !== b.stageOffset || (b.next && b.next !== b.stage + 1))
  )
    return null
  const current = cloud ? cloudAsDraft(cloud) : null
  const content = current?.content ?? ''
  const prefix = content.slice(0, b.offset)
  const verified = prefix.length === b.offset && createHash('sha256').update(prefix).digest('hex') === b.hash
  const attached = current?.prompt_request_ids.includes(requestId)
  if (!samePromptRequests(current?.prompt_request_ids, attached ? [...b.ids, requestId] : b.ids)) return null

  // Only an unattached, ordinary same-draft edit can be explicitly kept and extended.
  const conflict = !verified || (!attached && content !== prefix)
  if (conflict) {
    if (attached || b.stage || b.refill || !current || content.includes(output.content)) return null
    const outTrim = output.content.trimStart()
    if (content.startsWith(prefix)) {
      const extra = content.slice(b.offset).trimStart()
      if (extra.length > 0 && outTrim.startsWith(extra)) return null
    }
    const endTrim = content.trimEnd()
    for (let k = Math.min(endTrim.length, outTrim.length); k >= 6; k--) {
      if (endTrim.endsWith(outTrim.slice(0, k))) return null
    }
  }
  const base = {
    id: b.id,
    sequence: b.sequence,
    prompt: b.prompt,
    prompt_request_ids: b.ids,
    content: conflict ? content : prefix,
    instruction_state: b.baseState,
  }
  const recovery = {
    base,
    expected: current ?? base,
    startedAt: 0,
    instructionState: b.state,
    throughEnd: b.throughEnd,
    stage: b.stage ? { next: b.next } : undefined,
  }
  if (attached && current) {
    if (!verified || !content.startsWith(prefix)) return null
    const partial = [0, 2].some((separator) => {
      const size = content.length - b.offset - separator
      if (size <= 0) return false
      const prior = recoverGenerationDraft(
        recovery,
        requestId,
        { content: output.content.slice(0, size), complete: false },
        false,
      )
      return prior && matchesGenerationDraft(prior, current)
    })
    if (!partial) return null
  } else if (current && !sameInstructionState(current.instruction_state, b.baseState)) return null
  const next = recoverGenerationDraft(recovery, requestId, output, true)
  if (!next || !next.content.startsWith(content) || (current && matchesGenerationDraft(current, next))) return null
  const token = createHash('sha256')
    .update(JSON.stringify([requestId, cloud, next]))
    .digest('hex')
  return { next, token, conflict }
}
