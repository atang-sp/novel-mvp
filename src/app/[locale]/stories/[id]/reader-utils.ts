import type { Draft, RevisionCandidate, ChapterReviewResponse } from './reader-types'
import type { ConflictDraftInfo } from '@/lib/draft-conflict'
import type { EvalResult } from '@/lib/eval-judge'
import { relocateInstructionState } from '@/lib/chapter-instructions'

export function revisionCandidate({ replacement, instruction, revisionId, restoreVersionId, historicalScore, reviewRepair }: RevisionCandidate): RevisionCandidate {
  return { replacement, instruction, revisionId, restoreVersionId, historicalScore, reviewRepair }
}

export function draftInstructionContext(draft?: Draft | null, content = draft?.content) {
  if (!draft) return {}
  return {
    draftId: draft.id,
    chapterInstruction: draft.prompt,
    promptRequestIds: draft.prompt_request_ids,
    instructionState: relocateInstructionState(draft.instruction_state, draft.content, content ?? draft.content),
  }
}

export const incompleteReview = (message: string): EvalResult => ({ base_score: 100, evaluations: [], final_score: 0, feedback: message, needsRevision: true, reviewStatus: 'incomplete' })

export async function requestChapterReview(body: string, signal?: AbortSignal): Promise<ChapterReviewResponse | null> {
  const timeout = AbortSignal.timeout(250000)
  try {
    const response = await fetch('/api/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      body,
    })
    if (!response.ok) {
      const data = await response.json().catch(() => null) as { error?: string; reviewPreferencesVersion?: number } | null
      return { error: data?.error || String(response.status), reviewPreferencesVersion: data?.reviewPreferencesVersion }
    }
    return { result: await response.json() as EvalResult }
  } catch {
    if (signal?.aborted) return null
    return { error: timeout.aborted ? 'REVIEW_TIMEOUT' : 'REVIEW_CONNECTION_FAILED' }
  }
}

export const conflictLocalInfo = (item: Draft): ConflictDraftInfo => ({
  id: item.id,
  sequence: item.sequence,
  prompt: item.prompt,
  content: item.content,
  prompt_request_ids: item.prompt_request_ids,
  instruction_state: item.instruction_state,
  deviceId: item.deviceId,
})
