import { instructionStateSchema } from '@/lib/chapter-instructions'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { saveSegment } from '@/app/[locale]/stories/[id]/actions'
import { promptRequestIdsSchema } from '@/lib/generation-prompt'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'

const schema = z.object({ segmentId: z.string().uuid(), sequence: z.number().int().positive(), content: z.string().trim().min(1).max(50000), prompt: z.string().max(4000), prompt_request_ids: promptRequestIdsSchema.optional(), instruction_state: instructionStateSchema.optional(), cloudRevision: z.number().int().nonnegative().optional() })

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = resolveRequestId(request)
  const { id } = await params
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId, { includeRequestIdInBody: false })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!z.string().uuid().safeParse(id).success || !parsed.success) {
    return apiJsonError('INVALID_REQUEST', 400, requestId, { includeRequestIdInBody: false })
  }
  try {
    const { content, prompt, sequence, segmentId, prompt_request_ids, instruction_state, cloudRevision } = parsed.data
    const chapter = await saveSegment(id, content, prompt, sequence, segmentId, true, undefined, prompt_request_ids, instruction_state, cloudRevision)
    return withRequestId(Response.json({ chapter }, { headers: { 'Cache-Control': 'private, no-store' } }), requestId)
  } catch (error) {
    const reason = error instanceof Error ? error.message : ''
    const code = reason.split(':')[0]
    const known = ['SAVE_DRAFT_CONFLICT', 'REVIEW_REQUIRED', 'CONTINUITY_CONTEXT_PENDING', 'CONTINUITY_BLOCKED', 'CHAPTER_SEQUENCE_CONFLICT', 'SAVE_UNCONFIRMED', 'SAVE_SERVICE_UNAVAILABLE', 'SAVE_PERMISSION_DENIED', 'STORY_NOT_FOUND']
    const errorCode = known.includes(code) ? code : 'SAVE_WRITE_FAILED'
    const status = code === 'STORY_NOT_FOUND' ? 404 : 409
    await logAppError({
      requestId,
      source: 'story_commit',
      route: '/api/stories/[id]/commit',
      level: errorCode === 'SAVE_SERVICE_UNAVAILABLE' || errorCode === 'SAVE_WRITE_FAILED' || errorCode === 'SAVE_UNCONFIRMED' ? 'error' : 'warn',
      errorCode,
      httpStatus: status,
      userId: user.id,
      storyId: id,
      error,
      details: { sequence: parsed.data.sequence, segmentId: parsed.data.segmentId },
    })
    return apiJsonError(errorCode, status, requestId, { includeRequestIdInBody: false })
  }
}
