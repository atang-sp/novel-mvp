import type { CloudDraftVersion, DraftVersion } from './draft-sync'
import type { RefillTarget } from './refill-target'

type UploadResult =
  | { success: true; revision: number }
  | { success: false; conflict: true; serverDraft: CloudDraftVersion }
  | { success: false; conflict: false; missing?: boolean; targetChanged?: boolean }

// A writing tab can outlive its deployment. Keep autosaves independent of Server Action IDs.
export async function saveDraftToCloud(storyId: string, draft: DraftVersion, refill?: RefillTarget): Promise<UploadResult> {
  const { id, sequence, prompt, content, deviceId, cloudRevision, prompt_request_ids, instruction_state } = draft
  const response = await fetch(`/api/stories/${storyId}/draft`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id, sequence, prompt, content, deviceId, cloudRevision, prompt_request_ids,
      instruction_state: instruction_state ?? undefined, refill,
    }),
  })
  const result = await response.json()
  if (response.ok && result?.success === true && Number.isSafeInteger(result.revision) && result.revision > 0) {
    return { success: true, revision: result.revision }
  }
  if (response.status === 409) {
    if (result?.error === 'REFILL_TARGET_CHANGED') return { success: false, conflict: false, targetChanged: true }
    if (result?.conflict && result.serverDraft) return { success: false, conflict: true, serverDraft: result.serverDraft }
  }
  // Older deployments return 503 when the previously synced draft has been removed.
  if (result?.missing === true) return { success: false, conflict: false, missing: true }
  return { success: false, conflict: false }
}
