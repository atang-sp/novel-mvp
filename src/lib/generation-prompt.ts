import { z } from 'zod'
import type { WritingReference } from './generation-writing-context'

export const promptSnapshotUnavailable = 'PROMPT_SNAPSHOT_UNAVAILABLE'
export const promptSnapshotMissing = 'PROMPT_SNAPSHOT_MISSING'

export const promptRequestIdsSchema = z.array(z.string().uuid()).refine(ids => new Set(ids).size === ids.length)
export const generationPromptReference = {
  draftId: z.string().uuid().optional(),
  previousRequestId: z.string().uuid().optional(),
}

export type PromptSnapshotMode = 'chapter' | 'continuation' | 'stage' | 'stage_continuation' | 'candidate'
export type PromptVariant = 'psychology' | 'action' | 'plot'

export type PromptSummary = {
  request_id: string
  created_at: string
  mode: PromptSnapshotMode
  stage: number | null
  variant: PromptVariant | null
  model: string
  author_instruction: string
  is_default: boolean
  supplemental_instruction: string
  chapter_instruction?: string | null
  scope_start?: number | null
  scope_end?: number | null
  stage_offset?: number | null
  history_incomplete: boolean
  system_version: string
  references?: WritingReference[]
}

export type ChapterPromptHistory = {
  requests: PromptSummary[]
  // One-based positions in the stored reference list, provided when a snapshot is missing.
  requestPositions?: number[]
  legacyInstruction: string | null
  incomplete: boolean
}

export type PromptDetail = { system_prompt: string; generation_prompt: string }

export function legacyPromptInstruction(prompt: string | null) {
  const trimmed = prompt?.trim()
  if (!trimmed || /^MULTI_STAGE:[123]:\d+$/.test(trimmed) ||
    trimmed === '[Multi-stage auto generation]' || trimmed === '手工编辑草稿' || trimmed === '[private reviewed trial import]') return null
  return prompt
}
