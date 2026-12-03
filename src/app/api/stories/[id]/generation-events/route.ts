import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { browserGenerationEvents } from '@/lib/generation-status'
import { recordGenerationDiagnostic } from '@/lib/generation-diagnostics'

const report = z.object({
  requestId: z.string().uuid(),
  event: z.enum(browserGenerationEvents),
  observedAt: z.iso.datetime(),
}).strict()

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const error = (code: string, status: number) => Response.json({ error: code }, { status })
  const origin = request.headers.get('Origin')
  const site = request.headers.get('Sec-Fetch-Site')
  const url = new URL(request.url)
  const host = request.headers.get('Host')
  // Next can construct request.url with an internal hostname behind a proxy.
  const protocol = request.headers.get('X-Forwarded-Proto') === 'https' ? 'https:' : url.protocol
  const publicOrigin = host ? `${protocol}//${host}` : url.origin
  if ((origin && origin !== url.origin && origin !== publicOrigin) || (site && site !== 'same-origin') ||
    !request.headers.get('Content-Type')?.startsWith('application/json')) return error('INVALID_ORIGIN', 403)

  const parsed = report.safeParse(await request.json().catch(() => null))
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return error('INVALID_REQUEST', 400)
  const { requestId, event, observedAt } = parsed.data
  const now = Date.now()
  const observed = Date.parse(observedAt)
  if (observed < now - 14 * 86400_000) return error('EVENT_EXPIRED', 410)

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return error('UNAUTHORIZED', 401)
  const { data: story, error: storyError } = await supabase.from('stories').select('id').eq('id', id).eq('user_id', user.id).maybeSingle()
  if (storyError) return error('GENERATION_STATUS_UNAVAILABLE', 503)
  if (!story) return error('STORY_NOT_FOUND', 404)

  const result = await recordGenerationDiagnostic({ requestId, storyId: id, userId: user.id }, event, new Date(Math.min(observed, now)).toISOString())
  if (result === 'unassociated') return error('REQUEST_NOT_ASSOCIATED', 409)
  if (result === 'unavailable') return error('DIAGNOSTICS_UNAVAILABLE', 503)
  return new Response(null, { status: 204 })
}
