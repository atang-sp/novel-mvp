import { isSameOriginJsonRequest } from '@/lib/api-error'
import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { getCloudDraft } from '@/app/[locale]/stories/[id]/actions'
import { historyCandidate } from '@/lib/history-recovery'
import { refillSchema } from '@/lib/refill-target'
import { sameDraftContent } from '@/lib/draft-sync'

type Context = { params: Promise<{ id: string }> }
const uuid = z.string().uuid()
const reply = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
const fail = (status = 503) => reply({ error: 'HISTORY_UNAVAILABLE' }, status)
const page = z
  .object({
    time: z.string().datetime({ offset: true }).optional(),
    id: uuid.optional(),
    limit: z.coerce.number().int().min(1).max(30).default(15),
  })
  .refine((v) => !!v.time === !!v.id)

export async function GET(request: Request, { params }: Context) {
  const { id } = await params
  const query = page.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!query.success || !uuid.safeParse(id).success) return fail(400)
  const client = await createClient()
  if (!(await client.auth.getUser()).data.user) return fail(401)
  const { limit, time, id: cursor } = query.data
  const { data, error } = await client.rpc('story_generation_history', {
    p_story_id: id,
    p_time: time ?? null,
    p_id: cursor ?? null,
    p_limit: limit + 1,
  })
  if (error) return fail()
  if (!data) return fail(404)
  return reply({ items: data.slice(0, limit), more: data.length > limit })
}

const recovery = z.object({
  requestId: uuid,
  refill: refillSchema.optional(),
  token: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  deviceId: z.string().min(1).max(200),
  acceptConflict: z.boolean().optional(),
})

export async function POST(request: Request, { params }: Context) {
  const { id } = await params
  if (!isSameOriginJsonRequest(request)) return fail(403)
  const parsed = recovery.safeParse(await request.json().catch(() => null))
  if (!parsed.success || !uuid.safeParse(id).success) return fail(400)
  const { requestId, refill, token, deviceId, acceptConflict } = parsed.data
  const client = await createClient()
  if (!(await client.auth.getUser()).data.user) return fail(401)
  const args = { p_story_id: id, p_request_id: requestId }
  try {
    const [base, output] = await Promise.all([
      client.rpc('generation_recovery_base', args),
      client.rpc('read_story_generation_output', args),
    ])
    if (base.error || output.error) return fail()
    const b = base.data
    if (
      !b ||
      !output.data ||
      b.refill?.segmentId !== refill?.segmentId ||
      b.refill?.visibilityVersion !== refill?.visibilityVersion
    )
      return fail(409)
    const cloud = await getCloudDraft(id, refill)
    const candidate = historyCandidate(b, cloud, requestId, output.data)
    if (!candidate) return fail(409)
    if (!token) return reply({ ...candidate, cloud })
    if (token !== candidate.token || (candidate.conflict && !acceptConflict)) return fail(409)
    const { next } = candidate
    const saved = await client.rpc('restore_generation_draft', {
      ...args,
      p_revision: cloud?.revision ?? 0,
      p_local: { ...next, instruction_state: next.instruction_state ?? {}, device_id: deviceId },
    })
    if (saved.error || !saved.data) return fail(409)
    const draft = await getCloudDraft(id, refill)
    if (
      !draft ||
      saved.data.revision !== draft.revision ||
      !sameDraftContent({ ...next, deviceId, cloudRevision: draft.revision, localDirty: false }, draft)
    )
      return fail(409)
    return reply({ draft })
  } catch {
    return fail()
  }
}
