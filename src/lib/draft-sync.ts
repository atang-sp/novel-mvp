export type DraftVersion = {
  id: string
  sequence: number
  prompt: string
  content: string
  cloudRevision: number
  deviceId: string
  localDirty: boolean
}

export type CloudDraftVersion = {
  id: string
  sequence: number
  prompt: string
  content: string
  revision: number
  device_id: string
}

export function sameDraftContent(local: DraftVersion, cloud: CloudDraftVersion): boolean {
  return local.id === cloud.id && local.sequence === cloud.sequence &&
    local.prompt === cloud.prompt && local.content === cloud.content
}

export function canFastForwardDraft(local: DraftVersion, cloud: CloudDraftVersion): boolean {
  return local.id === cloud.id && local.deviceId === cloud.device_id &&
    local.sequence === cloud.sequence && local.content.startsWith(cloud.content)
}

export function cloudAsDraft(cloud: CloudDraftVersion): DraftVersion {
  return {
    id: cloud.id, sequence: cloud.sequence, prompt: cloud.prompt, content: cloud.content,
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

export function applyCloudSave(current: DraftVersion | null, sent: DraftVersion, revision: number, latest = current): DraftVersion | null {
  if (!current || current.id !== sent.id) return current
  const unchanged = latest?.id === sent.id && latest.sequence === sent.sequence &&
    latest.prompt === sent.prompt && latest.content === sent.content
  return { ...current, cloudRevision: revision, localDirty: !unchanged }
}
