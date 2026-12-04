import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { retryMemoryUpdate } from '@/app/[locale]/stories/[id]/actions'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = resolveRequestId(request)
  const { id } = await params
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId)
  const parsed = z.object({ sequence: z.number().int().positive() }).safeParse(await request.json().catch(() => null))
  if (!z.string().uuid().safeParse(id).success || !parsed.success) return apiJsonError('INVALID_REQUEST', 400, requestId)
  try {
    return withRequestId(Response.json(await retryMemoryUpdate(id, parsed.data.sequence)), requestId)
  } catch (error) {
    await logAppError({
      requestId,
      source: 'memory_retry',
      route: '/api/stories/[id]/memory-retry',
      errorCode: 'MEMORY_RETRY_UNAVAILABLE',
      httpStatus: 409,
      userId: user.id,
      storyId: id,
      error,
      details: { sequence: parsed.data.sequence },
    })
    return apiJsonError('MEMORY_RETRY_UNAVAILABLE', 409, requestId)
  }
}
