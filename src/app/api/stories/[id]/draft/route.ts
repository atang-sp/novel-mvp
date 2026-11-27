import { instructionStateSchema } from '@/lib/chapter-instructions'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getCloudDraft, saveDraftToCloud, replaceConflictedDraft, deleteCloudDraft } from '@/app/[locale]/stories/[id]/actions'
import { promptRequestIdsSchema } from '@/lib/generation-prompt'

const draftSchema = z.object({ id: z.string().uuid(), sequence: z.number().int().positive(), prompt: z.string().max(4000), content: z.string().max(50000), cloudRevision: z.number().int().nonnegative(), deviceId: z.string().min(1).max(200), prompt_request_ids: promptRequestIdsSchema.optional(), instruction_state: instructionStateSchema.optional() })
const noStore = { 'Cache-Control': 'private, no-store' }

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  if (!z.string().uuid().safeParse(id).success) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  try { return Response.json({ draft: await getCloudDraft(id) }, { headers: noStore }) }
  catch { return Response.json({ error: 'DRAFT_UNAVAILABLE' }, { status: 503 }) }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const parsed = draftSchema.extend({ expectedCloudId: z.string().uuid().optional(), expectedRevision: z.number().int().positive().optional() })
    .safeParse(await request.json().catch(() => null))
  if (!z.string().uuid().safeParse(id).success || !parsed.success || !!parsed.data.expectedCloudId !== !!parsed.data.expectedRevision) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  const draft = parsed.data
  const result = draft.expectedCloudId && draft.expectedRevision
    ? await replaceConflictedDraft(id, draft.expectedCloudId, draft.expectedRevision, draft)
    : await saveDraftToCloud(id, draft)
  return Response.json(result, { status: result.success ? 200 : result.conflict ? 409 : 503, headers: noStore })
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const parsed = z.object({ id: z.string().uuid(), revision: z.number().int().positive() }).safeParse(await request.json().catch(() => null))
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  try { return Response.json({ deleted: await deleteCloudDraft(id, parsed.data.id, parsed.data.revision) }, { headers: noStore }) }
  catch { return Response.json({ error: 'DRAFT_UNAVAILABLE' }, { status: 503 }) }
}
