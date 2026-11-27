import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { legacyPromptInstruction, promptSnapshotUnavailable, type ChapterPromptHistory, type PromptSummary } from '@/lib/generation-prompt'

const ids = z.object({ id: z.string().uuid(), segmentId: z.string().uuid(), requestId: z.string().uuid().nullable() })
const headers = { 'Cache-Control': 'private, no-store' }
const summaryColumns = 'request_id, created_at, mode, stage, variant, model, author_instruction, is_default, supplemental_instruction, chapter_instruction, scope_start, scope_end, stage_offset, history_incomplete, system_version'
const notFound = () => Response.json({ error: 'NOT_FOUND' }, { status: 404, headers })

export async function GET(request: Request, { params }: { params: Promise<{ id: string; segmentId: string }> }) {
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401, headers })

  const parsed = ids.safeParse({ ...await params, requestId: new URL(request.url).searchParams.get('requestId') })
  if (!parsed.success) return notFound()
  const { id, segmentId, requestId } = parsed.data
  const unavailable = (code?: string, failedRequestId = requestId) => {
    console.error('[generation.prompt.read]', { requestId: failedRequestId, code: code || promptSnapshotUnavailable })
    return Response.json({ error: promptSnapshotUnavailable, retryable: true }, { status: 503, headers })
  }

  const { data: story, error: storyError } = await client.from('stories').select('id')
    .eq('id', id).eq('user_id', user.id).maybeSingle()
  if (storyError) return unavailable(storyError.code)
  if (!story) return notFound()
  const { data: chapter, error: chapterError } = await client.from('story_segments')
    .select('sequence, prompt_used, prompt_request_ids').eq('story_id', id).eq('id', segmentId).maybeSingle()
  if (chapterError) return unavailable(chapterError.code)
  if (!chapter) return notFound()

  const requestIds: string[] = chapter.prompt_request_ids
  if (requestId) {
    if (!requestIds.includes(requestId)) return notFound()
    const { data, error } = await client.from('generation_prompt_snapshots').select('system_prompt, generation_prompt')
      .eq('story_id', id).eq('draft_id', segmentId).eq('sequence', chapter.sequence).eq('request_id', requestId).maybeSingle()
    if (error || !data) return unavailable(error?.code)
    return Response.json({ detail: data }, { headers })
  }

  const byId = new Map<string, PromptSummary>()
  // Bound each PostgREST URL for drafts with many continuations.
  for (let index = 0; index < requestIds.length; index += 50) {
    const batch = requestIds.slice(index, index + 50)
    const { data, error } = await client.from('generation_prompt_snapshots').select(summaryColumns)
      .eq('story_id', id).eq('draft_id', segmentId).eq('sequence', chapter.sequence).in('request_id', batch)
    if (error) return unavailable(error.code, batch[0])
    for (const record of (data || []) as PromptSummary[]) byId.set(record.request_id, record)
  }
  const requests: PromptSummary[] = []
  for (const requestId of requestIds) {
    const record = byId.get(requestId)
    if (!record) return unavailable(undefined, requestId)
    requests.push(record)
  }
  const first = requests[0]
  const history: ChapterPromptHistory = {
    requests,
    incomplete: requests.some(record => record.history_incomplete),
    legacyInstruction: legacyPromptInstruction(!first ? chapter.prompt_used
      : first.history_incomplete && first.mode === 'continuation' ? first.author_instruction : null),
  }
  return Response.json({ history }, { headers })
}
