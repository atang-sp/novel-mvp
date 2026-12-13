import { z } from 'zod'
import { getAiModel } from '@/lib/ai-provider'
import { checkAiAccess } from '@/lib/ai-access'
import { throttledGenerateText } from '@/lib/ai-throttle'
import { parseJsonObject } from '@/lib/serial-continuity'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { createClient } from '@/utils/supabase/server'
import { apiJsonError, resolveRequestId } from '@/lib/api-error'
import { classifyAiProviderError, logAppError } from '@/lib/app-error-log'

export const runtime = 'nodejs'
export const maxDuration = 120

const BATCH_CHAR_LIMIT = 40_000
const SCAN_ATTEMPT_MS = 50_000

const inputSchema = z.object({
  storyId: z.string().uuid(),
  directive: z.string().trim().min(1).max(4000),
  locale: z.enum(['zh', 'zh-TW', 'en', 'ja']),
})

const chapterFindingSchema = z.object({
  chapters: z.array(z.object({
    sequence: z.number().int().positive(),
    affected: z.boolean(),
    severity: z.enum(['minor', 'moderate', 'major']).optional(),
    detail: z.string().max(500).optional(),
    quotes: z.array(z.string().max(300)).max(5).optional(),
  })),
})

function batchChapters(chapters: { sequence: number; content: string }[]): { sequence: number; content: string }[][] {
  const batches: { sequence: number; content: string }[][] = []
  let current: { sequence: number; content: string }[] = []
  let currentSize = 0
  for (const chapter of chapters) {
    if (current.length > 0 && currentSize + chapter.content.length > BATCH_CHAR_LIMIT) {
      batches.push(current)
      current = []
      currentSize = 0
    }
    current.push(chapter)
    currentSize += chapter.content.length
  }
  if (current.length) batches.push(current)
  return batches
}

export async function POST(request: Request) {
  const requestId = resolveRequestId(request)
  const responseError = (error: string, status: number) =>
    apiJsonError(error, status, requestId, { includeRequestIdInBody: false })

  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return responseError('UNAUTHENTICATED', 401)
  const access = await checkAiAccess(user.id, 'story-revision-scan')
  if (!access.ok) return responseError(access.error, access.status)

  const parsed = inputSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return responseError('INVALID_REQUEST', 400)
  const { storyId, directive, locale } = parsed.data

  const { data: story, error: storyError } = await supabase.from('stories').select('id')
    .eq('id', storyId).eq('user_id', user.id).maybeSingle()
  if (storyError) {
    await logAppError({ requestId, source: 'story_revision_scan', route: '/api/story-revision/scan', errorCode: 'SCAN_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: storyError })
    return responseError('SCAN_UNAVAILABLE', 503)
  }
  if (!story) return responseError('STORY_NOT_FOUND', 404)

  const admin = getSupabaseAdmin()
  const [minute, day] = await Promise.all([
    admin.rpc('check_rate_limit', { p_scope: 'story-revision-scan:minute', p_subject_hash: user.id, p_window_seconds: 60, p_limit: 5 }),
    admin.rpc('check_rate_limit', { p_scope: 'story-revision-scan:day', p_subject_hash: user.id, p_window_seconds: 86400, p_limit: 30 }),
  ])
  if (minute.error || day.error) {
    await logAppError({ requestId, source: 'story_revision_scan', route: '/api/story-revision/scan', errorCode: 'SCAN_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: minute.error || day.error })
    return responseError('SCAN_UNAVAILABLE', 503)
  }
  if (!minute.data || !day.data) {
    await logAppError({ requestId, source: 'story_revision_scan', route: '/api/story-revision/scan', level: 'warn', errorCode: 'RATE_LIMITED', httpStatus: 429, userId: user.id, storyId })
    return responseError('RATE_LIMITED', 429)
  }

  const segments: { id: string; sequence: number; content: string; title: string | null }[] = []
  let lastSequence = -1
  for (;;) {
    const query = supabase.from('story_segments')
      .select('id, sequence, content, title')
      .eq('story_id', storyId)
      .is('withdrawn_at', null)
      .order('sequence')
    if (lastSequence >= 0) query.gt('sequence', lastSequence)
    const { data: page, error: segError } = await query
    if (segError) {
      await logAppError({ requestId, source: 'story_revision_scan', route: '/api/story-revision/scan', errorCode: 'SCAN_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: segError })
      return responseError('SCAN_UNAVAILABLE', 503)
    }
    if (!page?.length) break
    segments.push(...page)
    if (page.length < 1000) break
    lastSequence = page[page.length - 1].sequence
  }
  if (!segments.length) return responseError('NO_CHAPTERS', 400)

  let ai: Awaited<ReturnType<typeof getAiModel>>
  try { ai = await getAiModel({ purpose: 'judge' }) }
  catch (configError) {
    await logAppError({ requestId, source: 'story_revision_scan', route: '/api/story-revision/scan', errorCode: 'AI_UNAVAILABLE', httpStatus: 503, userId: user.id, storyId, error: configError })
    return responseError('AI_UNAVAILABLE', 503)
  }

  const batches = batchChapters(segments.map(s => ({ sequence: s.sequence, content: s.content })))
  const total = segments.length
  const encoder = new TextEncoder()

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (data: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(JSON.stringify(data) + '\n'))
      }
      let scanned = 0
      let affectedCount = 0

      try {
        for (const batch of batches) {
          if (request.signal.aborted) break

          const chaptersPayload = batch.map(ch => ({
            sequence: ch.sequence,
            text: ch.content.length > 15000 ? ch.content.slice(0, 15000) + '\n[...truncated...]' : ch.content,
          }))

          let output: z.infer<typeof chapterFindingSchema> | null = null
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const result = await throttledGenerateText({
                model: ai.model,
                system: `You are an editorial scanner. The author has identified a style/craft issue across their novel and wants to know which chapters are affected.

Directive from the author:
${directive}

You will receive one or more chapters. For each chapter, determine:
1. Whether it exhibits the described issue (affected: true/false)
2. If affected, the severity: "minor" (a few instances), "moderate" (several paragraphs), "major" (pervasive)
3. If affected, a brief explanation in the author's language (${locale === 'ja' ? '日本語' : locale === 'en' ? 'English' : locale === 'zh-TW' ? '繁體中文' : '简体中文'}) of where and how the issue manifests, with 1-3 short verbatim quotes (6-200 chars each) from the chapter text
4. If not affected, omit severity/detail/quotes

Be precise. Only mark a chapter as affected if it genuinely exhibits the described issue. Do not speculate or flag chapters for unrelated problems.

Return JSON: {"chapters":[{"sequence":N,"affected":bool,"severity":"minor"|"moderate"|"major","detail":"...","quotes":["..."]}]}`,
                prompt: JSON.stringify(chaptersPayload),
                temperature: 0,
                maxOutputTokens: 2000,
                maxRetries: 0,
                abortSignal: AbortSignal.any([request.signal, AbortSignal.timeout(SCAN_ATTEMPT_MS)]),
              }, 5_000)

              try {
                output = chapterFindingSchema.parse(parseJsonObject(result.text))
                break
              } catch {
                if (attempt === 0) continue
              }
            } catch (error) {
              if (attempt === 0 && !request.signal.aborted) continue
              const classified = classifyAiProviderError(error, { fallbackCode: 'SCAN_BATCH_FAILED' })
              await logAppError({
                requestId, source: 'story_revision_scan', route: '/api/story-revision/scan',
                errorCode: 'SCAN_BATCH_FAILED', httpStatus: 502, userId: user.id, storyId,
                provider: ai.provider, upstreamStatus: classified.upstreamStatus, error,
                details: { batchSequences: batch.map(c => c.sequence) },
              })
            }
          }

          const segmentMap = new Map(segments.map(s => [s.sequence, s]))
          for (const ch of batch) {
            const finding = output?.chapters.find(f => f.sequence === ch.sequence)
            const seg = segmentMap.get(ch.sequence)!
            if (finding?.affected) {
              affectedCount++
              send({
                type: 'finding', sequence: ch.sequence, segmentId: seg.id,
                title: seg.title || null,
                affected: true, severity: finding.severity || 'moderate',
                detail: finding.detail || '', quotes: finding.quotes || [],
              })
            } else {
              send({
                type: 'finding', sequence: ch.sequence, segmentId: seg.id,
                title: seg.title || null, affected: false,
              })
            }
            scanned++
          }
          send({ type: 'progress', scanned, total })
        }
        send({ type: 'complete', total, affected: affectedCount })
      } catch (error) {
        if (!request.signal.aborted) {
          send({ type: 'error', error: 'SCAN_FAILED' })
          await logAppError({
            requestId, source: 'story_revision_scan', route: '/api/story-revision/scan',
            errorCode: 'SCAN_FAILED', httpStatus: 500, userId: user.id, storyId,
            provider: ai.provider, error,
          })
        }
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson',
      'X-Request-Id': requestId,
      'Cache-Control': 'no-cache',
    },
  })
}
