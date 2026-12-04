import { createClient } from '@/utils/supabase/server'
import { legacyPromptInstruction, promptSnapshotMissing, promptSnapshotUnavailable, type ChapterPromptHistory, type PromptSummary } from '@/lib/generation-prompt'
import { generationWritingContextSchema } from './generation-writing-context'
import { logAppError } from './app-error-log'

type Client = Awaited<ReturnType<typeof createClient>>
const headers = { 'Cache-Control': 'private, no-store' }

const summaryColumns = 'request_id, created_at, mode, stage, variant, model, author_instruction, is_default, supplemental_instruction, chapter_instruction, scope_start, scope_end, stage_offset, history_incomplete, system_version, writing_context'

export const promptHistoryNotFound = () => Response.json({ error: 'NOT_FOUND' }, { status: 404, headers })

export function promptHistoryUnavailable(code?: string, requestId?: string | null) {
  void logAppError({
    requestId,
    source: 'generation_prompt_read',
    route: 'readGenerationPrompts',
    errorCode: code || promptSnapshotUnavailable,
    httpStatus: 503,
  })
  return Response.json({ error: promptSnapshotUnavailable, retryable: true }, { status: 503, headers })
}

export async function withOwnedPromptStory(storyId: string, read: (client: Client) => Promise<Response>) {
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401, headers })

  const { data: story, error } = await client.from('stories').select('id')
    .eq('id', storyId).eq('user_id', user.id).maybeSingle()
  if (error) return promptHistoryUnavailable(error.code)
  if (!story) return promptHistoryNotFound()
  return read(client)
}

export async function readGenerationPrompts(client: Client, source: {
  storyId: string; draftId: string; sequence: number; requestIds: string[]; legacyPrompt: string | null
}, requestId: string | null) {
  const { storyId, draftId, sequence, requestIds, legacyPrompt } = source
  const snapshots = (columns: string) => client.from('generation_prompt_snapshots').select(columns)
    .eq('story_id', storyId).eq('draft_id', draftId).eq('sequence', sequence)

  if (requestId) {
    if (!requestIds.includes(requestId)) return promptHistoryNotFound()
    const { data, error } = await snapshots('system_prompt, generation_prompt').eq('request_id', requestId).maybeSingle()
    if (error) return promptHistoryUnavailable(error.code, requestId)
    if (!data) return Response.json({ error: promptSnapshotMissing }, { status: 404, headers })
    return Response.json({ detail: data }, { headers })
  }

  const requests: PromptSummary[] = []
  const requestPositions: number[] = []
  // Bound each PostgREST URL for drafts with many continuations.
  for (let index = 0; index < requestIds.length; index += 50) {
    const batch = requestIds.slice(index, index + 50)
    const { data, error } = await snapshots(summaryColumns).in('request_id', batch)
    if (error || !data) return promptHistoryUnavailable(error?.code, batch[0])
    const byId = new Map((data as unknown as (PromptSummary & { writing_context?: unknown })[]).map(({ writing_context, ...record }) => {
      const references = generationWritingContextSchema.safeParse(writing_context).data?.references
      return [record.request_id, { ...record, ...(references?.length && { references }) }]
    }))
    for (const [offset, id] of batch.entries()) {
      const record = byId.get(id)
      if (!record) continue
      requests.push(record)
      requestPositions.push(index + offset + 1)
    }
  }
  const missingSnapshots = requests.length !== requestIds.length
  const first = requestPositions[0] === 1 ? requests[0] : undefined
  const history: ChapterPromptHistory = {
    requests,
    ...(missingSnapshots && { requestPositions }),
    incomplete: missingSnapshots || requests.some(record => record.history_incomplete),
    legacyInstruction: legacyPromptInstruction(!first ? legacyPrompt
      : first.history_incomplete && first.mode === 'continuation' ? first.author_instruction : null),
  }
  return Response.json({ history }, { headers })
}
