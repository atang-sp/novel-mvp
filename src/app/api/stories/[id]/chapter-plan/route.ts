import { createClient } from '@/utils/supabase/server'
import { SerialStateSchema } from '@/lib/serial-continuity'
import { z } from 'zod'

const privateResponse = { headers: { 'Cache-Control': 'private, no-store' } }
type RouteContext = { params: Promise<{ id: string }> }

function parseRequestedSequence(request: Request): { ok: true; sequence?: number } | { ok: false } {
  const raw = new URL(request.url).searchParams.get('sequence')
  if (raw === null || raw === '') return { ok: true }
  const sequence = Number(raw)
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 1000000) return { ok: false }
  return { ok: true, sequence }
}

export async function GET(request: Request, { params }: RouteContext) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })

  const { id } = await params
  const parsedSeq = parseRequestedSequence(request)
  if (!z.string().uuid().safeParse(id).success || !parsedSeq.ok) {
    return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  }

  const { data: story, error } = await supabase.from('stories')
    .select('id, settings, last_memory_sequence, last_allocated_sequence, memory_rebuild_from, chapter_visibility_revision')
    .eq('id', id).eq('user_id', user.id).single()
  if (error || !story) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })

  const nextSequence = (story.last_allocated_sequence ?? story.last_memory_sequence) + 1
  const targetSequence = parsedSeq.sequence ?? nextSequence
  const state = SerialStateSchema.safeParse((story.settings as Record<string, unknown> | null)?.serialState)
  const plan = state.success
    ? state.data.chapterPlans.find(item => item.chapter === targetSequence) ?? null
    : null

  return Response.json({
    sequence: targetSequence,
    editable: targetSequence === nextSequence && story.memory_rebuild_from == null &&
      (story.chapter_visibility_revision > 0 || story.last_memory_sequence === nextSequence - 1),
    chapterPlan: plan,
  }, privateResponse)
}

export async function DELETE(request: Request, { params }: RouteContext) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 })

  const { id } = await params
  const parsedSeq = parseRequestedSequence(request)
  if (!z.string().uuid().safeParse(id).success || !parsedSeq.ok) {
    return Response.json({ error: 'INVALID_REQUEST' }, { status: 400 })
  }

  const { data: story, error: storyError } = await supabase.from('stories')
    .select('id, last_memory_sequence, last_allocated_sequence, memory_rebuild_from, chapter_visibility_revision')
    .eq('id', id).eq('user_id', user.id).single()
  if (storyError || !story) return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })

  const nextSequence = (story.last_allocated_sequence ?? story.last_memory_sequence) + 1
  const sequence = parsedSeq.sequence ?? nextSequence
  if (sequence !== nextSequence || story.memory_rebuild_from != null) {
    return Response.json({ error: 'CHAPTER_PLAN_LOCKED' }, { status: 409 })
  }

  const { data, error } = await supabase.rpc('clear_story_chapter_plan', {
    p_story_id: id,
    p_chapter: sequence,
  })
  if (error) {
    const message = error.message?.toLowerCase() || ''
    if (error.code === '42501' || message.includes('not found')) {
      return Response.json({ error: 'STORY_NOT_FOUND' }, { status: 404 })
    }
    if (error.code === 'P0001' || error.code === '22023' || message.includes('locked') || message.includes('memory') || message.includes('conflict')) {
      return Response.json({ error: 'CHAPTER_PLAN_LOCKED' }, { status: 409 })
    }
    return Response.json({ error: 'CHAPTER_PLAN_UNAVAILABLE' }, { status: 503 })
  }
  if (data === false || (data && typeof data === 'object' && 'cleared' in data && data.cleared === false)) {
    return Response.json({ error: 'CHAPTER_PLAN_LOCKED' }, { status: 409 })
  }

  return Response.json({ cleared: true, sequence }, privateResponse)
}
