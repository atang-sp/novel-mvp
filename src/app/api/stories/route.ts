import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { createStoryForGeneration } from '@/app/[locale]/stories/new/actions'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'

const noStore = { 'Cache-Control': 'private, no-store' }
const schema = z.object({
  storyId: z.string().uuid(),
  language: z.enum(['zh', 'zh-TW', 'en', 'ja']),
  creationMode: z.enum(['quick', 'advanced', 'tag']),
  adult_terms: z.literal('2026-09-21'),
  title: z.string().max(200).default(''),
  premise: z.string().max(40000).default(''),
  characterCards: z.string().max(10000).default(''),
  opening: z.string().max(10000).default(''),
  pairingId: z.string().max(100).default(''),
  styleId: z.string().max(100).default(''),
  elementIds: z.array(z.string().max(100)).max(30).default([]),
  tagIds: z.array(z.string().max(100)).max(50).default([]),
  notes: z.string().max(4000).default(''),
  storyLength: z.enum(['long', 'short']).default('long'),
})

export async function GET(request: Request) {
  const requestId = resolveRequestId(request)
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId, { includeRequestIdInBody: false })
  const offset = Number(new URL(request.url).searchParams.get('offset') || 0)
  if (!Number.isSafeInteger(offset) || offset < 0) return apiJsonError('INVALID_REQUEST', 400, requestId, { includeRequestIdInBody: false })
  const [{ data: stories, error }, { data: balance, error: balanceError }] = await Promise.all([
    client.from('stories').select('id, title, updated_at, settings, last_memory_sequence')
      .eq('user_id', user.id).order('updated_at', { ascending: false }).order('id').range(offset, offset + 19),
    client.from('user_balances').select('credits').eq('user_id', user.id).maybeSingle(),
  ])
  if (error || balanceError) {
    await logAppError({ requestId, source: 'stories_list', route: '/api/stories', errorCode: 'LIBRARY_UNAVAILABLE', httpStatus: 503, userId: user.id, error: error || balanceError })
    return apiJsonError('LIBRARY_UNAVAILABLE', 503, requestId, { includeRequestIdInBody: false })
  }
  return withRequestId(Response.json({ stories, credits: balance?.credits ?? null, nextOffset: stories?.length === 20 ? offset + 20 : null }, { headers: noStore }), requestId)
}

export async function POST(request: Request) {
  const requestId = resolveRequestId(request)
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId, { includeRequestIdInBody: false })
  const { data: wallet } = await client.from('user_balances').select('user_id').eq('user_id', user.id).maybeSingle()
  if (!wallet) return apiJsonError('INVITE_REQUIRED', 403, requestId, { includeRequestIdInBody: false })
  const { data: ratePassed } = await client.rpc('check_rate_limit', { p_scope: 'story-create:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 10 })
  if (ratePassed === false) return apiJsonError('RATE_LIMITED', 429, requestId, { includeRequestIdInBody: false })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return apiJsonError('INVALID_REQUEST', 400, requestId, { includeRequestIdInBody: false })
  const form = new FormData()
  for (const [key, value] of Object.entries(parsed.data)) {
    if (Array.isArray(value)) value.forEach(item => form.append(key, item))
    else form.set(key, value)
  }
  const result = await createStoryForGeneration(form)
  if ('error' in result) {
    await logAppError({ requestId, source: 'stories_create', route: '/api/stories', level: 'warn', errorCode: 'CREATE_STORY_FAILED', httpStatus: 409, userId: user.id, storyId: parsed.data.storyId, message: result.error })
  }
  return withRequestId(Response.json(result, { status: 'error' in result ? 409 : 200, headers: noStore }), requestId)
}
