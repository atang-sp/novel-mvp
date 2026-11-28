import { createClient } from '@/utils/supabase/server'
import { legacyPromptInstruction, promptSnapshotUnavailable, type ChapterPromptHistory, type PromptSummary } from '@/lib/generation-prompt'

type Client = Awaited<ReturnType<typeof createClient>>
const headers = { 'Cache-Control': 'private, no-store' }
const summaryColumns = 'request_id, created_at, mode, stage, variant, model, author_instruction, is_default, supplemental_instruction, chapter_instruction, scope_start, scope_end, stage_offset, history_incomplete, system_version'

export const promptHistoryNotFound = () => Response.json({ error: 'NOT_FOUND' }, { status: 404, headers })

export function promptHistoryUnavailable(code?: string, requestId?: string | null) {
  console.error('[generation.prompt.read]', { requestId, code: code || promptSnapshotUnavailable })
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
    if (error || !data) return promptHistoryUnavailable(error?.code, requestId)
    return Response.json({ detail: data }, { headers })
  }

  const requests: PromptSummary[] = []
  // Bound each PostgREST URL for drafts with many continuations.
  for (let index = 0; index < requestIds.length; index += 50) {
    const batch = requestIds.slice(index, index + 50)
    const { data, error } = await snapshots(summaryColumns).in('request_id', batch)
    if (error) return promptHistoryUnavailable(error.code, batch[0])
    const byId = new Map(((data || []) as unknown as PromptSummary[]).map(record => [record.request_id, record]))
    for (const id of batch) {
      const record = byId.get(id)
      if (!record) return promptHistoryUnavailable(undefined, id)
      requests.push(record)
    }
  }
  const first = requests[0]
  const history: ChapterPromptHistory = {
    requests,
    incomplete: requests.some(record => record.history_incomplete),
    legacyInstruction: legacyPromptInstruction(!first ? legacyPrompt
      : first.history_incomplete && first.mode === 'continuation' ? first.author_instruction : null),
  }
  return Response.json({ history }, { headers })
}
