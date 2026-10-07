import { z } from 'zod'
import { createClient } from '@/utils/supabase/server'
import { createStoryForGeneration } from '@/app/[locale]/stories/new/actions'

const noStore = { 'Cache-Control': 'private, no-store' }
const schema = z.object({
  storyId: z.string().uuid(),
  language: z.enum(['zh', 'zh-TW', 'en']),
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
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const offset = Number(new URL(request.url).searchParams.get('offset') || 0)
  if (!Number.isSafeInteger(offset) || offset < 0) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  const [{ data: stories, error }, { data: balance, error: balanceError }] = await Promise.all([
    client.from('stories').select('id, title, updated_at, settings, last_memory_sequence')
      .eq('user_id', user.id).order('updated_at', { ascending: false }).order('id').range(offset, offset + 19),
    client.from('user_balances').select('credits').eq('user_id', user.id).maybeSingle(),
  ])
  if (error || balanceError) return Response.json({ error: 'LIBRARY_UNAVAILABLE' }, { status: 503 })
  return Response.json({ stories, credits: balance?.credits ?? null, nextOffset: stories?.length === 20 ? offset + 20 : null }, { headers: noStore })
}

export async function POST(request: Request) {
  const client = await createClient()
  const { data: { user } } = await client.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })
  const parsed = schema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  const form = new FormData()
  for (const [key, value] of Object.entries(parsed.data)) {
    if (Array.isArray(value)) value.forEach(item => form.append(key, item))
    else form.set(key, value)
  }
  const result = await createStoryForGeneration(form)
  return Response.json(result, { status: 'error' in result ? 409 : 200, headers: noStore })
}
