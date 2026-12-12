import { sameInstructionState, type InstructionState } from './chapter-instructions'

export type DraftVersion = {
  id: string
  sequence: number
  instruction_state?: InstructionState | null
  prompt: string
  content: string
  prompt_request_ids: string[]
  cloudRevision: number
  deviceId: string
  localDirty: boolean
}

export type CloudDraftVersion = {
  id: string
  sequence: number
  instruction_state?: InstructionState | null
  prompt: string
  content: string
  prompt_request_ids?: string[]
  revision: number
  device_id: string
}

function startsWithRequests(ids: string[], prefix: string[] = []) {
  return prefix.every((id, index) => ids[index] === id)
}

export function samePromptRequests(local: string[] = [], cloud: string[] = []) {
  return local.length === cloud.length && startsWithRequests(local, cloud)
}

export function sameDraftContent(local: DraftVersion, cloud: CloudDraftVersion): boolean {
  return local.id === cloud.id && local.sequence === cloud.sequence &&
    local.prompt === cloud.prompt && local.content === cloud.content &&
    samePromptRequests(local.prompt_request_ids, cloud.prompt_request_ids) &&
    sameInstructionState(local.instruction_state, cloud.instruction_state)
}

export function canFastForwardDraft(local: DraftVersion, cloud: CloudDraftVersion): boolean {
  return local.id === cloud.id && local.deviceId === cloud.device_id &&
    local.sequence === cloud.sequence && local.prompt === cloud.prompt &&
    sameInstructionState(local.instruction_state, cloud.instruction_state) && local.content.startsWith(cloud.content) &&
    startsWithRequests(local.prompt_request_ids ?? [], cloud.prompt_request_ids)
}

export function cloudAsDraft(cloud: CloudDraftVersion): DraftVersion {
  return {
    id: cloud.id, sequence: cloud.sequence, prompt: cloud.prompt, content: cloud.content,
    prompt_request_ids: cloud.prompt_request_ids ?? [],
    ...(cloud.instruction_state && { instruction_state: cloud.instruction_state }),
    cloudRevision: cloud.revision, deviceId: cloud.device_id, localDirty: false,
  }
}

export function reconcileStoredDraft(local: DraftVersion | null, cloud: CloudDraftVersion | null):
  { draft: DraftVersion | null; conflict: boolean } {
  if (!local) return { draft: cloud ? cloudAsDraft(cloud) : null, conflict: false }
  if (!cloud) return { draft: { ...local, cloudRevision: 0, localDirty: true }, conflict: false }
  if (sameDraftContent(local, cloud) || !local.localDirty) return { draft: cloudAsDraft(cloud), conflict: false }
  if (local.id === cloud.id && local.cloudRevision === cloud.revision) return { draft: local, conflict: false }
  if (canFastForwardDraft(local, cloud)) {
    return { draft: { ...local, cloudRevision: cloud.revision, localDirty: true }, conflict: false }
  }
  return { draft: local, conflict: true }
}

export function applyCloudSave<T extends DraftVersion>(current: T | null, sent: DraftVersion, revision: number, latest = current): T | null {
  if (!current || current.id !== sent.id) return current
  const unchanged = latest?.id === sent.id && latest.sequence === sent.sequence &&
    latest.prompt === sent.prompt && latest.content === sent.content &&
    samePromptRequests(latest.prompt_request_ids, sent.prompt_request_ids) &&
    sameInstructionState(latest.instruction_state, sent.instruction_state)
  return { ...current, cloudRevision: revision, localDirty: !unchanged }
}

// Compare against the exact snapshot read before async recovery. A missing key
// can also mean another tab committed or discarded its draft.
export function createDraftCheckpoint(key: string) {
  const privateKey = key + ':tab'
  let baseline: string | null | undefined
  let isolated = false
  return {
    capture() {
      baseline = localStorage.getItem(key)
      const own = sessionStorage.getItem(privateKey)
      isolated = own !== null
      return own ?? baseline
    },
    write(draft: DraftVersion | null) {
      const next = draft && JSON.stringify(draft)
      const current = localStorage.getItem(key)
      if (isolated && current === next) {
        baseline = current
        sessionStorage.removeItem(privateKey)
        isolated = false
        return
      }
      if (isolated || current !== baseline) {
        if (next === null) sessionStorage.removeItem(privateKey)
        else if (isolated || draft?.localDirty) {
          sessionStorage.setItem(privateKey, next)
          isolated = true
        }
        return
      }
      if (next === null) localStorage.removeItem(key)
      else localStorage.setItem(key, next)
      baseline = next
    },
  }
}
