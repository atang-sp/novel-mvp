import { instructionStateSchema } from '@/lib/chapter-instructions'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { saveSegment } from '@/app/[locale]/stories/[id]/actions'
import { promptRequestIdsSchema } from '@/lib/generation-prompt'

const schema = z.object({ segmentId: z.string().uuid(), sequence: z.number().int().positive(), content: z.string().trim().min(1).max(50000), prompt: z.string().max(4000), prompt_request_ids: promptRequestIdsSchema.optional(), instruction_state: instructionStateSchema.optional(), cloudRevision: z.number().int().nonnegative().optional() })

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  try {
    const { content, prompt, sequence, segmentId, prompt_request_ids, instruction_state, cloudRevision } = parsed.data
    const chapter = await saveSegment(id, content, prompt, sequence, segmentId, true, undefined, prompt_request_ids, instruction_state, cloudRevision)
    return Response.json({ chapter }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    const reason = error instanceof Error ? error.message : ''
    const code = reason.split(':')[0]
    const known = ['SAVE_DRAFT_CONFLICT', 'REVIEW_REQUIRED', 'CONTINUITY_CONTEXT_PENDING', 'CONTINUITY_BLOCKED', 'CHAPTER_SEQUENCE_CONFLICT', 'SAVE_UNCONFIRMED', 'SAVE_SERVICE_UNAVAILABLE', 'SAVE_PERMISSION_DENIED', 'STORY_NOT_FOUND']
    return Response.json({ error: known.includes(code) ? code : 'SAVE_WRITE_FAILED' }, { status: code === 'STORY_NOT_FOUND' ? 404 : 409 })
  }
}
