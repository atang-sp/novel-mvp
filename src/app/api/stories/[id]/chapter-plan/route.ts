import { readRefillContext, readRefillTarget, refillDraftQuery, storeRefillPlan } from '@/lib/refill-context'
import { parseRefillQuery } from '@/lib/refill-target'
import { createClient } from '@/utils/supabase/server'
import { SerialStateSchema } from '@/lib/serial-continuity'
import { z } from 'zod'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'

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
  const requestId = resolveRequestId(request)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId, { includeRequestIdInBody: false })

  const { id } = await params
  const refill = parseRefillQuery(new URL(request.url).searchParams)
  const parsedSeq = parseRequestedSequence(request)
  if (!z.string().uuid().safeParse(id).success || !parsedSeq.ok || !refill.success) {
    return apiJsonError('INVALID_REQUEST', 400, requestId, { includeRequestIdInBody: false })
  }

  const { data: story, error } = await supabase.from('stories')
    .select('id, premise, settings, last_memory_sequence, last_allocated_sequence, memory_rebuild_from, chapter_visibility_revision, review_context_version')
    .eq('id', id).eq('user_id', user.id).single()
  if (error && error.code !== 'PGRST116') {
    await logAppError({ requestId, source: 'chapter_plan_route', route: '/api/stories/[id]/chapter-plan', errorCode: 'CHAPTER_PLAN_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId: id, error })
  }
  if (error || !story) return apiJsonError('STORY_NOT_FOUND', 404, requestId, { includeRequestIdInBody: false })

  if (refill.data) {
    const [target, draft] = await Promise.all([
      readRefillTarget(supabase, id, refill.data), refillDraftQuery(supabase, id, refill.data).maybeSingle(),
    ])
    if (target.error || draft.error) return apiJsonError('CHAPTER_PLAN_UNAVAILABLE', 503, requestId)
    if (!target.data) return apiJsonError('NOT_FOUND', 404, requestId)
    const editable = target.data.active && story.memory_rebuild_from == null
    return withRequestId(Response.json({ sequence: target.data.sequence, editable,
      chapterPlan: draft.data?.plan_context_version === story.review_context_version ? draft.data?.plan ?? null : null,
    }, privateResponse), requestId)
  }

  const nextSequence = (story.last_allocated_sequence ?? story.last_memory_sequence) + 1
  const targetSequence = parsedSeq.sequence ?? nextSequence
  const state = SerialStateSchema.safeParse((story.settings as Record<string, unknown> | null)?.serialState)
  const plan = state.success
    ? state.data.chapterPlans.find(item => item.chapter === targetSequence) ?? null
    : null

  return withRequestId(Response.json({
    sequence: targetSequence,
    editable: targetSequence === nextSequence && story.memory_rebuild_from == null &&
      (story.chapter_visibility_revision > 0 || story.last_memory_sequence === nextSequence - 1),
    chapterPlan: plan,
  }, privateResponse), requestId)
}

export async function DELETE(request: Request, { params }: RouteContext) {
  const requestId = resolveRequestId(request)
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return apiJsonError('UNAUTHORIZED', 401, requestId, { includeRequestIdInBody: false })

  const { id } = await params
  const refill = parseRefillQuery(new URL(request.url).searchParams)
  const parsedSeq = parseRequestedSequence(request)
  if (!z.string().uuid().safeParse(id).success || !parsedSeq.ok || !refill.success) {
    return apiJsonError('INVALID_REQUEST', 400, requestId, { includeRequestIdInBody: false })
  }

  const { data: story, error: storyError } = await supabase.from('stories')
    .select('id, premise, settings, last_memory_sequence, last_allocated_sequence, memory_rebuild_from, chapter_visibility_revision, review_context_version')
    .eq('id', id).eq('user_id', user.id).single()
  if (storyError && storyError.code !== 'PGRST116') {
    await logAppError({ requestId, source: 'chapter_plan_route', route: '/api/stories/[id]/chapter-plan', errorCode: 'CHAPTER_PLAN_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId: id, error: storyError })
  }
  if (storyError || !story) return apiJsonError('STORY_NOT_FOUND', 404, requestId, { includeRequestIdInBody: false })

  if (refill.data) {
    const { getSupabaseAdmin } = await import('@/lib/supabase-admin')
    const admin = getSupabaseAdmin()
    try {
      const context = await readRefillContext(supabase, admin, id, refill.data, story)
      if (!context.ok) return apiJsonError(context.code, context.status, requestId)
      if (context.draft && !await storeRefillPlan(admin, id, refill.data, context.draft.id,
        context.draft.plan_version ?? null, story.review_context_version, null)) {
        return apiJsonError('CHAPTER_PLAN_LOCKED', 409, requestId)
      }
      return withRequestId(Response.json({ cleared: true, sequence: context.sequence }, privateResponse), requestId)
    } catch (error) {
      await logAppError({ requestId, source: 'chapter_plan_route', route: '/api/stories/[id]/chapter-plan', errorCode: 'CHAPTER_PLAN_UNAVAILABLE', userId: user.id, storyId: id, error })
      return apiJsonError('CHAPTER_PLAN_UNAVAILABLE', 503, requestId)
    }
  }

  const nextSequence = (story.last_allocated_sequence ?? story.last_memory_sequence) + 1
  const sequence = parsedSeq.sequence ?? nextSequence
  if (sequence !== nextSequence || story.memory_rebuild_from != null) {
    return apiJsonError('CHAPTER_PLAN_LOCKED', 409, requestId, { includeRequestIdInBody: false })
  }

  const { data, error } = await supabase.rpc('clear_story_chapter_plan', {
    p_story_id: id,
    p_chapter: sequence,
  })
  if (error) {
    const message = error.message?.toLowerCase() || ''
    if (error.code === '42501' || message.includes('not found')) {
      return apiJsonError('STORY_NOT_FOUND', 404, requestId, { includeRequestIdInBody: false })
    }
    if (error.code === 'P0001' || error.code === '22023' || message.includes('locked') || message.includes('memory') || message.includes('conflict')) {
      return apiJsonError('CHAPTER_PLAN_LOCKED', 409, requestId, { includeRequestIdInBody: false })
    }
    await logAppError({ requestId, source: 'chapter_plan_route', route: '/api/stories/[id]/chapter-plan', errorCode: 'CHAPTER_PLAN_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId: id, error, details: { sequence } })
    return apiJsonError('CHAPTER_PLAN_UNAVAILABLE', 503, requestId, { includeRequestIdInBody: false })
  }
  if (data === false || (data && typeof data === 'object' && 'cleared' in data && data.cleared === false)) {
    return apiJsonError('CHAPTER_PLAN_LOCKED', 409, requestId, { includeRequestIdInBody: false })
  }

  return withRequestId(Response.json({ cleared: true, sequence }, privateResponse), requestId)
}
