import { z } from 'zod'
import { promptRequestIdsSchema } from '@/lib/generation-prompt'
import { promptHistoryNotFound, readGenerationPrompts, withOwnedPromptStory } from '@/lib/read-generation-prompts'

const draft = z.object({
  draftId: z.string().uuid(), sequence: z.number().int().positive(), requestIds: promptRequestIdsSchema,
})
const requestIdSchema = z.string().uuid().nullable()

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const storyId = z.string().uuid().safeParse((await params).id)
  const requestId = requestIdSchema.safeParse(new URL(request.url).searchParams.get('requestId'))
  if (!storyId.success || !requestId.success) return promptHistoryNotFound()

  return withOwnedPromptStory(storyId.data, async client => {
    // A draft may have new requests on this device that have not synced yet.
    const parsed = draft.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return promptHistoryNotFound()
    return readGenerationPrompts(client, { ...parsed.data, storyId: storyId.data, legacyPrompt: null }, requestId.data)
  })
}
