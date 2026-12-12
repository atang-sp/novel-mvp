import { cloudAsDraft, reconcileStoredDraft, samePromptRequests } from '@/lib/draft-sync'
import { instructionStateSchema, relocateInstructionState, sameInstructionState } from '@/lib/chapter-instructions'
import { promptRequestIdsSchema } from '@/lib/generation-prompt'
import { deleteCloudDraft, getCloudDraft, getCommittedChapter, type CloudDraft } from './actions'
import { conflictLocalInfo } from './reader-utils'
import type { Draft, PendingConflict, Segment } from './reader-types'
import type { RefillTarget } from '@/lib/refill-target'

type Restored = {
  draft: Draft | null
  notice?: 'cloudDraftChangedAfterSave' | 'cloudDraftChanged' | 'cloudDraftMissing'
  conflict?: PendingConflict
}

export async function restoreReaderDraft({ readCheckpoint, deviceId, refill, initialCloudDraft, latestSequence, storyId, initialSegments }: {
  readCheckpoint: () => string | null
  deviceId: string
  refill?: RefillTarget & { sequence: number }
  initialCloudDraft?: CloudDraft | null
  latestSequence: number
  storyId: string
  initialSegments: Segment[]
}): Promise<Restored> {
  const readLocal = () => {
    try {
      const raw = readCheckpoint()
      const stored = raw ? JSON.parse(raw) as Partial<Draft> | null : null
      if (!stored || typeof stored.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(stored.id) ||
        typeof stored.content !== 'string' || typeof stored.prompt !== 'string' ||
        typeof stored.sequence !== 'number' || !Number.isInteger(stored.sequence) || stored.sequence < 1 ||
        (refill && stored.sequence !== refill.sequence)) return null
      return { ...stored, id: stored.id, content: stored.content, prompt: stored.prompt, sequence: stored.sequence }
    } catch { return null }
  }
  const local = readLocal()
  let cloud = initialCloudDraft || null
  let savedLocal = !refill && local && !local.cleanupPending && local.sequence <= latestSequence
    ? await getCommittedChapter(storyId, local.id, local.content, local.sequence).catch(() => null) : null
  if (!refill && local?.cleanupPending && local.localDirty === false && !cloud && local.sequence <= latestSequence) {
    const requests = promptRequestIdsSchema.safeParse(local.prompt_request_ids ?? [])
    const state = instructionStateSchema.safeParse(local.instruction_state ?? {})
    try {
      cloud = await getCloudDraft(storyId)
      if (!cloud && requests.success && state.success) {
        savedLocal = await getCommittedChapter(storyId, local.id, local.content, local.sequence, {
          prompt: local.prompt,
          promptRequestIds: requests.data,
          state: relocateInstructionState(state.data, local.content, local.content.trim()) ?? {},
        })
      }
    } catch { /* Keep the local draft when cloud status is unavailable. */ }
  }
  if (savedLocal && local) {
    if (cloud && cloud.id === local.id && cloud.sequence === local.sequence && cloud.content === local.content && cloud.prompt === local.prompt &&
      samePromptRequests(local.prompt_request_ids, cloud.prompt_request_ids) && sameInstructionState(local.instruction_state, cloud.instruction_state)) {
      const cleared = await deleteCloudDraft(storyId, cloud.id, cloud.revision).catch(() => false)
      if (cleared) return { draft: null }
      return {
        draft: { ...cloudAsDraft(cloud), cleanupPending: true, syncChoiceRequired: true, localDirty: false },
        notice: 'cloudDraftChangedAfterSave',
      }
    }
    return { draft: cloud ? cloudAsDraft(cloud) : null }
  }
  if (local && (!initialSegments.some(segment => segment.id === local.id) || local.cleanupPending)) {
    const storedRequests = promptRequestIdsSchema.safeParse(local.prompt_request_ids)
    const normalizedLocal: Draft = {
      id: local.id, content: local.content, prompt: local.prompt, sequence: local.sequence,
      prompt_request_ids: storedRequests.data ?? [],
      instruction_state: instructionStateSchema.safeParse(local.instruction_state).data,
      cloudRevision: Number(local.cloudRevision || 0), deviceId: String(local.deviceId || deviceId),
      localDirty: local.localDirty !== false, cleanupPending: !!local.cleanupPending,
      syncChoiceRequired: !!local.syncChoiceRequired || (!cloud && Number(local.cloudRevision || 0) > 0),
    }
    if (normalizedLocal.syncChoiceRequired) return {
      draft: normalizedLocal,
      notice: !cloud ? 'cloudDraftMissing' : normalizedLocal.cleanupPending ? 'cloudDraftChangedAfterSave' : 'cloudDraftChanged',
    }
    const result = reconcileStoredDraft(normalizedLocal, cloud)
    return {
      draft: result.draft,
      conflict: cloud && result.conflict ? { local: conflictLocalInfo(normalizedLocal), server: cloud, pendingLocal: normalizedLocal } : undefined,
    }
  }
  return { draft: cloud && !initialSegments.some(segment => segment.id === cloud.id) ? cloudAsDraft(cloud) : null }
}
