import { parseRefillQuery, refillSchema } from '@/lib/refill-target'
import { readRefillTarget } from '@/lib/refill-context'
import { instructionStateSchema } from '@/lib/chapter-instructions'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getCloudDraft, saveDraftToCloud, replaceConflictedDraft, deleteCloudDraft } from '@/app/[locale]/stories/[id]/actions'
import { promptRequestIdsSchema } from '@/lib/generation-prompt'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'

const draftSchema = z.object({ refill: refillSchema.optional(), id: z.string().uuid(), sequence: z.number().int().positive(), prompt: z.string().max(4000), content: z.string().max(50000), cloudRevision: z.number().int().nonnegative(), deviceId: z.string().min(1).max(200), prompt_request_ids: promptRequestIdsSchema.optional(), instruction_state: instructionStateSchema.optional() })
const noStore = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = resolveRequestId(request)
  const { id } = await params
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId, { includeRequestIdInBody: false })
  if (!z.string().uuid().safeParse(id).success) return apiJsonError('INVALID_REQUEST', 400, requestId, { includeRequestIdInBody: false })
  const refill = parseRefillQuery(new URL(request.url).searchParams)
  if (!refill.success) return apiJsonError('INVALID_REQUEST', 400, requestId, { includeRequestIdInBody: false })
  try {
    if (refill.data) {
      const target = await readRefillTarget(client, id, refill.data)
      if (target.error) throw target.error
      if (!target.data) return apiJsonError('NOT_FOUND', 404, requestId)
    }
    return withRequestId(Response.json({ draft: await getCloudDraft(id, refill.data) }, { headers: noStore }), requestId)
  } catch (error) {
    await logAppError({ requestId, source: 'draft_read', route: '/api/stories/[id]/draft', errorCode: 'DRAFT_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId: id, error })
    return apiJsonError('DRAFT_UNAVAILABLE', 503, requestId, { includeRequestIdInBody: false })
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = resolveRequestId(request)
  const { id } = await params
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId, { includeRequestIdInBody: false })
  const parsed = draftSchema.extend({ expectedCloudId: z.string().uuid().optional(), expectedRevision: z.number().int().positive().optional() })
    .safeParse(await request.json().catch(() => null))
  if (!z.string().uuid().safeParse(id).success || !parsed.success || !!parsed.data.expectedCloudId !== !!parsed.data.expectedRevision) {
    return apiJsonError('INVALID_REQUEST', 400, requestId, { includeRequestIdInBody: false })
  }
  const draft = parsed.data
  const result = draft.expectedCloudId && draft.expectedRevision
    ? await replaceConflictedDraft(id, draft.expectedCloudId, draft.expectedRevision, draft, draft.refill)
    : await saveDraftToCloud(id, draft, draft.refill)
  if ('targetChanged' in result && result.targetChanged) return apiJsonError('REFILL_TARGET_CHANGED', 409, requestId)
  if (!result.success && !result.conflict) {
    await logAppError({ requestId, source: 'draft_write', route: '/api/stories/[id]/draft', errorCode: 'DRAFT_SAVE_FAILED', httpStatus: 503, userId: user.id, storyId: id, details: { draftId: draft.id, sequence: draft.sequence } })
  }
  return withRequestId(Response.json(result, { status: result.success ? 200 : result.conflict ? 409 : 503, headers: noStore }), requestId)
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = resolveRequestId(request)
  const { id } = await params
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId, { includeRequestIdInBody: false })
  const parsed = z.object({ refill: refillSchema.optional(), id: z.string().uuid(), revision: z.number().int().positive() }).safeParse(await request.json().catch(() => null))
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return apiJsonError('INVALID_REQUEST', 400, requestId, { includeRequestIdInBody: false })
  try {
    return withRequestId(Response.json({ deleted: await deleteCloudDraft(id, parsed.data.id, parsed.data.revision, parsed.data.refill) }, { headers: noStore }), requestId)
  } catch (error) {
    await logAppError({ requestId, source: 'draft_delete', route: '/api/stories/[id]/draft', errorCode: 'DRAFT_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId: id, error })
    return apiJsonError('DRAFT_UNAVAILABLE', 503, requestId, { includeRequestIdInBody: false })
  }
}
