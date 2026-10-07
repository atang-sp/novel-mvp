import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { retryMemoryUpdate } from '@/app/[locale]/stories/[id]/actions'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const parsed = z.object({ sequence: z.number().int().positive() }).safeParse(await request.json().catch(() => null))
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  try { return Response.json(await retryMemoryUpdate(id, parsed.data.sequence)) }
  catch { return Response.json({ error: 'MEMORY_RETRY_UNAVAILABLE' }, { status: 409 }) }
}
