import { z } from 'zod'
import { promptRequestIdsSchema } from '@/lib/generation-prompt'
import { promptHistoryNotFound, promptHistoryUnavailable, readGenerationPrompts, withOwnedPromptStory } from '@/lib/read-generation-prompts'

import { SerialStateSchema } from '@/lib/serial-continuity'
import { writingReferenceCatalog } from '@/lib/writing-references'

const referenceSearch = z.object({ referenceQuery: z.string().trim().max(200), sequence: z.number().int().positive() })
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
    const input: unknown = await request.json().catch(() => null)
    const search = referenceSearch.safeParse(input)
    if (search.success && !requestId.data) {
      const { sequence, referenceQuery } = search.data
      const [{ data: story, error: storyError }, { data: cards, error: cardError }] = await Promise.all([
        client.from('stories').select('settings').eq('id', storyId.data).maybeSingle(),
        client.from('lore_cards').select('id, name, aliases, content, entity_state, pinned, archived').eq('story_id', storyId.data),
      ])
      if (storyError || cardError) return promptHistoryUnavailable(storyError?.code ?? cardError?.code)
      const state = SerialStateSchema.safeParse(story?.settings?.serialState)
      const query = referenceQuery.normalize('NFKC').toLowerCase()
      const references = state.success ? writingReferenceCatalog(state.data, sequence, cards ?? [])
        .filter(item => item.kind !== 'promise' && [item.label, item.value, ...item.names]
          .some(text => text.normalize('NFKC').toLowerCase().includes(query)))
        .sort((a, b) => (b.chapter ?? 0) - (a.chapter ?? 0))
        .slice(0, 60).map(({ id, label, value, chapter, kind }) => ({ id, label, value, chapter, kind })) : []
      return Response.json({ references }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    const parsed = draft.safeParse(input)
    if (!parsed.success) return promptHistoryNotFound()
    return readGenerationPrompts(client, { ...parsed.data, storyId: storyId.data, legacyPrompt: null }, requestId.data)
  })
}
