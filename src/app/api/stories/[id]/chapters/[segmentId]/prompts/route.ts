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
    if (!chapter) return promptHistoryNotFound()

    return readGenerationPrompts(client, {
      storyId: id, draftId: segmentId, sequence: chapter.sequence,
      requestIds: chapter.prompt_request_ids, legacyPrompt: chapter.prompt_used,
    }, requestId)
  })
}
