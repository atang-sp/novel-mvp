import { cookies } from 'next/headers'
import { z } from 'zod'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { keyedHash, requestIp } from '@/lib/request-security'
import { trialStory } from '@/lib/trial-story'
import { trialEvents } from '@/lib/trial-events'

const coordinate = z.number().int().min(0).max(2147483647)
const schema = z.object({
  session_id: z.string().uuid(),
  story_id: z.string().uuid(),
  event_type: z.enum(trialEvents),
  chapter: coordinate,
  segment: coordinate,
}).strict()

export async function POST(request: Request) {
  const input = schema.safeParse(await request.json().catch(() => null))
  if (!input.success) return new Response(null, { status: 400 })
  const { story_id, event_type, chapter, segment } = input.data
  const beforeReading = event_type === 'trial_open' || event_type === 'age_confirmed'
  if ((beforeReading ? chapter !== 0 || segment !== 0 : !chapter || !segment)
    || (['read_start', 'first_segment_complete'].includes(event_type) && segment !== 1)
    || (event_type === 'third_segment_reached' && segment !== 3)) return new Response(null, { status: 400 })
  if (event_type !== 'trial_open' && (await cookies()).get('age_confirmed')?.value !== '1') {
    return new Response(null, { status: 403 })
  }
  const hash = keyedHash(requestIp(request))
  if (!hash) return new Response(null, { status: 503 })
  const admin = getSupabaseAdmin()
  const rate = await admin.rpc('check_rate_limit', {
    p_scope: 'trial:minute', p_subject_hash: hash, p_window_seconds: 60, p_limit: 120,
  })
  if (rate.error || !rate.data) return new Response(null, { status: rate.error ? 503 : 429 })
  if (!await trialStory(story_id)) return new Response(null, { status: 404 })
  if (chapter) {
    const visible = await admin.from('shared_story_segments').select('id')
      .eq('story_id', story_id).eq('sequence', chapter).maybeSingle()
    if (!visible.data) return new Response(null, { status: visible.error ? 503 : 404 })
  }
  const { error } = await admin.from('trial_read_events').upsert(input.data, { ignoreDuplicates: true })
  return new Response(null, { status: error ? 503 : 204 })
}
