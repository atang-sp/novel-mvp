import { z } from 'zod'
import { promptHistoryNotFound, promptHistoryUnavailable, readGenerationPrompts, withOwnedPromptStory } from '@/lib/read-generation-prompts'

const ids = z.object({ id: z.string().uuid(), segmentId: z.string().uuid(), requestId: z.string().uuid().nullable(), versionId: z.string().uuid().nullable() })

export async function GET(request: Request, { params }: { params: Promise<{ id: string; segmentId: string }> }) {
  const query = new URL(request.url).searchParams
  const parsed = ids.safeParse({ ...await params, requestId: query.get('requestId'), versionId: query.get('versionId') })
  if (!parsed.success) return promptHistoryNotFound()
  const { id, segmentId, requestId, versionId } = parsed.data

  return withOwnedPromptStory(id, async client => {
    const columns = 'sequence, prompt_used, prompt_request_ids, prompt_draft_id'
    const query = versionId
      ? client.from('story_segment_versions').select(columns).eq('segment_id', segmentId).eq('id', versionId)
      : client.from('story_segments').select(columns).eq('id', segmentId)
    const { data: chapter, error } = await query.eq('story_id', id).maybeSingle()
    if (error) return promptHistoryUnavailable(error.code, requestId)
    let source = chapter
    if (!source && !versionId) {
      const { data: archived, error: archivedError } = await client.rpc('list_withdrawn_chapters', { p_story_id: id, p_segment_id: segmentId })
      if (archivedError) return promptHistoryUnavailable(archivedError.code, requestId)
      source = archived?.[0]
    }
    if (!source) return promptHistoryNotFound()

    return readGenerationPrompts(client, {
      storyId: id, draftId: source.prompt_draft_id ?? segmentId, sequence: source.sequence,
      requestIds: source.prompt_request_ids, legacyPrompt: source.prompt_used,
    }, requestId)
  })
}
