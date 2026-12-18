import { createHash } from 'node:crypto'
import type { getSupabaseAdmin } from '@/lib/supabase-admin'
import { promptSnapshotUnavailable, type PromptSnapshotMode, type PromptVariant } from '@/lib/generation-prompt'
import type { GenerationWritingContext } from '@/lib/generation-writing-context'
import { logAppError } from '@/lib/app-error-log'

export async function recordGenerationPrompt(admin: ReturnType<typeof getSupabaseAdmin>, snapshot: {
  recovery?: { revision: number; throughEnd?: boolean; next?: 2 | 3; baseState?: unknown }
  baseContent?: string
  basePrompt?: string
  instructionState?: unknown
  promptRequestIds?: string[]
  refill?: unknown
  requestId: string
  storyId: string
  draftId?: string
  previousRequestId?: string
  sequence: number
  mode: PromptSnapshotMode
  stage?: number
  variant?: PromptVariant
  model: string
  instruction: string
  isDefault: boolean
  chapterInstruction?: string
  scopeStart?: number
  stageOffset?: number
  supplementalInstruction?: string
  writingContext?: GenerationWritingContext
  historyIncomplete: boolean
  system: string
  prompt: string
}) {
  let code: string | undefined
  let failure: unknown
  try {
    const { error } = await admin.rpc('record_generation_prompt_snapshot', {
      p_snapshot: {
        recovery: snapshot.recovery && snapshot.draftId && !snapshot.variant ? {
          ...snapshot.recovery, hash: createHash('sha256').update(snapshot.baseContent ?? '').digest('hex'),
          ids: snapshot.promptRequestIds ?? [], state: snapshot.instructionState ?? {},
          prompt: snapshot.basePrompt ?? '', refill: snapshot.refill,
        } : null,
        request_id: snapshot.requestId,
        story_id: snapshot.storyId,
        draft_id: snapshot.draftId ?? snapshot.requestId,
        sequence: snapshot.sequence,
        mode: snapshot.mode,
        stage: snapshot.stage ?? null,
        variant: snapshot.variant ?? null,
        model: snapshot.model,
        author_instruction: snapshot.instruction,
        chapter_instruction: snapshot.chapterInstruction ?? null,
        scope_start: snapshot.scopeStart ?? null,
        stage_offset: snapshot.stageOffset ?? null,
        is_default: snapshot.isDefault,
        supplemental_instruction: snapshot.supplementalInstruction ?? '',
        history_incomplete: snapshot.historyIncomplete,
        system_prompt: snapshot.system,
        system_version: createHash('sha256').update(snapshot.system).digest('hex'),
        generation_prompt: snapshot.prompt,
        writing_context: snapshot.writingContext ?? null,
      },
      p_previous_request_id: snapshot.previousRequestId ?? null,
    })
    if (!error) return true
    code = error.code
    failure = error
  } catch (error) {
    /* Map transport failures to the same retryable result. */
    failure = error
  }
  await logAppError({
    requestId: snapshot.requestId,
    source: 'generation_prompt_write',
    route: 'recordGenerationPrompt',
    errorCode: code || promptSnapshotUnavailable,
    storyId: snapshot.storyId,
    error: failure,
    details: { mode: snapshot.mode, stage: snapshot.stage, sequence: snapshot.sequence },
  })
  return false
}

export async function finalizeGenerationPromptScope(admin: ReturnType<typeof getSupabaseAdmin>, requestId: string, end: number) {
  try {
    const { error } = await admin.rpc('finalize_generation_prompt_scope', { p_request_id: requestId, p_scope_end: Math.min(end, 50000) })
    if (error) {
      await logAppError({
        requestId,
        source: 'generation_prompt_scope',
        route: 'finalizeGenerationPromptScope',
        level: 'warn',
        errorCode: error.code || promptSnapshotUnavailable,
        error,
        details: { end },
      })
    }
  } catch (error) {
    await logAppError({
      requestId,
      source: 'generation_prompt_scope',
      route: 'finalizeGenerationPromptScope',
      level: 'warn',
      errorCode: promptSnapshotUnavailable,
      error,
      details: { end },
    })
  }
}
