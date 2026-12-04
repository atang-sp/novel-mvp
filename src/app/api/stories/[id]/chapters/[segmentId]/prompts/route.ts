import { z } from 'zod'
import { promptHistoryNotFound, promptHistoryUnavailable, readGenerationPrompts, withOwnedPromptStory } from '@/lib/read-generation-prompts'

const ids = z.object({ id: z.string().uuid(), segmentId: z.string().uuid(), requestId: z.string().uuid().nullable() })

export async function GET(request: Request, { params }: { params: Promise<{ id: string; segmentId: string }> }) {
  const parsed = ids.safeParse({ ...await params, requestId: new URL(request.url).searchParams.get('requestId') })
  if (!parsed.success) return promptHistoryNotFound()
  const { id, segmentId, requestId } = parsed.data

  return withOwnedPromptStory(id, async client => {
    const { data: chapter, error } = await client.from('story_segments')
      .select('sequence, prompt_used, prompt_request_ids').eq('story_id', id).eq('id', segmentId).maybeSingle()
    if (error) return promptHistoryUnavailable(error.code, requestId)
    let source = chapter
    if (!source) {
      const { data: archived, error: archivedError } = await client.rpc('list_withdrawn_chapters', { p_story_id: id, p_segment_id: segmentId })
      if (archivedError) return promptHistoryUnavailable(archivedError.code, requestId)
      source = archived?.[0]
    }
    if (!source) return promptHistoryNotFound()

    return readGenerationPrompts(client, {
      storyId: id, draftId: segmentId, sequence: source.sequence,
      requestIds: source.prompt_request_ids, legacyPrompt: source.prompt_used,
    }, requestId)
  })
}
