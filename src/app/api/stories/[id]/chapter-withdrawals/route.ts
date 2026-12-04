import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { createClient } from '@/utils/supabase/server'
import { MAX_CHAPTER_LENGTH } from '@/lib/chapter-limits'

type RouteContext = { params: Promise<{ id: string }> }
const noStore = { headers: { 'Cache-Control': 'private, no-store' } }
const errorResponse = (error: string, status: number) => Response.json({ error }, { status, ...noStore })
const mutationSchema = z.object({
  segmentId: z.uuid(),
  withdrawn: z.boolean(),
  expectedVersion: z.number().int().nonnegative(),
  expectedContent: z.string().min(1).max(MAX_CHAPTER_LENGTH),
})

export async function GET(request: Request, { params }: RouteContext) {
  const { id } = await params
  const search = new URL(request.url).searchParams
  const segmentId = search.get('segmentId')
  const after = Number(search.get('after') || 0)
  if (!z.uuid().safeParse(id).success || (segmentId && !z.uuid().safeParse(segmentId).success) ||
    !Number.isSafeInteger(after) || after < 0 || after > 2147483647) return errorResponse('INVALID_REQUEST', 400)
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return errorResponse('UNAUTHORIZED', 401)
  const { data: story, error: storyError } = await client.from('stories').select('legacy_outline_backup')
    .eq('id', id).eq('user_id', user.id).maybeSingle()
  if (storyError) return errorResponse('CHAPTERS_UNAVAILABLE', 503)
  if (!story) return errorResponse('NOT_FOUND', 404)
  const { data, error } = await client.rpc('list_withdrawn_chapters', {
    p_story_id: id, p_segment_id: segmentId ?? undefined, p_after: after,
  })
  if (error) return errorResponse('CHAPTERS_UNAVAILABLE', 503)
  if (segmentId && !data?.[0]) return errorResponse('NOT_FOUND', 404)
  return Response.json(segmentId ? { chapter: data[0] } : {
    chapters: data ?? [], legacyOutline: story.legacy_outline_backup,
  }, noStore)
}

export async function POST(request: Request, { params }: RouteContext) {
  const { id } = await params
  const input = mutationSchema.safeParse(await request.json().catch(() => null))
  if (!z.uuid().safeParse(id).success || !input.success) return errorResponse('INVALID_REQUEST', 400)
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return errorResponse('UNAUTHORIZED', 401)
  const { segmentId, withdrawn, expectedVersion, expectedContent } = input.data
  const { data, error } = await client.rpc('set_chapter_withdrawn', {
    p_story_id: id, p_segment_id: segmentId, p_withdrawn: withdrawn,
    p_expected_version: expectedVersion, p_expected_content: expectedContent,
  }).single<{ memory_revision: number; latest_sequence: number; rebuild_from: number | null }>()
  if (error?.code === '42501' || error?.code === 'P0002') return errorResponse('NOT_FOUND', 404)
  if (error?.code === 'P0001') return errorResponse(error.message.includes('generation already running') ? 'GENERATION_IN_PROGRESS' : 'SOURCE_CHANGED', 409)
  if (error || !data) return errorResponse('CHAPTER_UPDATE_UNAVAILABLE', 503)
  if (data.rebuild_from != null) {
    // The durable queue remains runnable via cron if an immediate wake fails.
    try {
      const wake = await getSupabaseAdmin().rpc('wake_memory_worker_if_runnable').abortSignal(AbortSignal.timeout(3000))
      if (wake.error) console.error('[chapter.withdrawal.wake]', wake.error.message)
    } catch (error) {
      console.error('[chapter.withdrawal.wake]', error instanceof Error ? error.message : 'unknown')
    }
  }
  revalidatePath('/[locale]/stories/[id]', 'page')
  revalidatePath('/[locale]/share/[id]', 'page')
  return Response.json(data, noStore)
}
