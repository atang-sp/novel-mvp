import { generateObject } from 'ai'
import { z } from 'zod'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { getPromptProvider } from '@/lib/prompts'

export const runtime = 'nodejs'
export const maxDuration = 60

const resultSchema = z.object({
  chapterTitle: z.string().max(100).optional(),
  updatedOutline: z.string().max(4000),
  loreCards: z.array(z.object({
    name: z.string().min(1).max(100), aliases: z.array(z.string().max(100)).max(20),
    category: z.enum(['character', 'item', 'location', 'rule']), content: z.string().min(1).max(10000),
    entity_state: z.record(z.string(), z.unknown()).optional(),
  })).max(30),
})

export async function POST(request: Request) {
  const expected = process.env.CRON_SECRET
  const authorization = request.headers.get('authorization')
  if (!expected || authorization !== `Bearer ${expected}`) return new Response('Unauthorized', { status: 401 })
  const admin = getSupabaseAdmin()
  const [{ data: pendingRefunds }, { data: staleReservations }, { data: staleRunning }] = await Promise.all([
    admin.from('generation_requests').select('id').eq('status', 'refund_pending').limit(20),
    admin.from('generation_requests').select('id').eq('status', 'reserved').lt('reserved_at', new Date(Date.now() - 10 * 60 * 1000).toISOString()).limit(20),
    admin.from('generation_requests').select('id, output_started').eq('status', 'running').lt('started_at', new Date(Date.now() - 10 * 60 * 1000).toISOString()).limit(20),
  ])
  const refunds = [...(pendingRefunds || []), ...(staleReservations || [])]
  for (const refund of refunds) {
    const { data, error } = await admin.rpc('settle_generation', { p_request_id: refund.id, p_had_output: false, p_error_code: 'compensation_retry' })
    if (error || data === 'refund_pending') console.error('[credits.compensation.failed]', { requestId: refund.id, error: error?.message || 'refund_pending' })
  }
  for (const request of staleRunning || []) {
    const { data, error } = await admin.rpc('settle_generation', { p_request_id: request.id, p_had_output: request.output_started, p_error_code: 'stale_stream_reconciled' })
    if (error || data === 'refund_pending') console.error('[credits.stream-reconciliation.failed]', { requestId: request.id, error: error?.message || 'refund_pending' })
  }
  const { data: jobs, error: claimError } = await admin.rpc('claim_memory_job')
  if (claimError) return Response.json({ error: 'CLAIM_FAILED' }, { status: 500 })
  const job = jobs?.[0]
  if (!job) return Response.json({ processed: 0, compensationAttempts: refunds.length + (staleRunning?.length || 0) })

  try {
    const [{ data: story, error: storyError }, { data: segment, error: segmentError }, { data: lore, error: loreError }] = await Promise.all([
      admin.from('stories').select('long_term_outline, last_memory_sequence, settings').eq('id', job.story_id).single(),
      admin.from('story_segments').select('id, content, sequence').eq('id', job.segment_id).eq('story_id', job.story_id).single(),
      admin.from('lore_cards').select('name, aliases, category, content, entity_state').eq('story_id', job.story_id),
    ])
    if (storyError || segmentError || loreError || !story || !segment) throw new Error('Memory source data is missing')
    if (segment.sequence !== story.last_memory_sequence + 1) throw new Error('Out-of-order memory job')
    
    const locale = (story.settings as Record<string, unknown>)?.language as string || 'zh'
    const prompts = getPromptProvider(locale)
    
    const provider = await getAiModel()
    const { object } = await generateObject({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: provider.model as any, schema: resultSchema,
      system: prompts.getMemoryJobSystemPrompt(),
      prompt: prompts.buildMemoryJobPrompt({
        outline: story.long_term_outline || '',
        lore: JSON.stringify(lore || []),
        sequence: segment.sequence,
        content: segment.content
      }),
    })

    // Single atomic commit: lore cards + chapter title + outline + job status
    const { error: commitError } = await admin.rpc('commit_memory_job', {
      p_job_id: job.id,
      p_story_id: job.story_id,
      p_segment_id: job.segment_id,
      p_lore_cards: JSON.stringify(object.loreCards),
      p_chapter_title: object.chapterTitle || '',
      p_updated_outline: object.updatedOutline,
      p_expected_sequence: segment.sequence,
    })
    if (commitError) throw new Error(`Atomic commit failed: ${commitError.message}`)
    return Response.json({ processed: 1, jobId: job.id })
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : 'unknown error'
    const terminal = Number(job.attempts) >= 5
    const delaySeconds = Math.min(3600, 30 * (2 ** Math.max(0, Number(job.attempts) - 1)))
    const { error: retryError } = await admin.from('memory_jobs').update({
      status: terminal ? 'failed' : 'retry', locked_at: null, last_error: message,
      next_attempt_at: new Date(Date.now() + delaySeconds * 1000).toISOString(), updated_at: new Date().toISOString(),
    }).eq('id', job.id).eq('status', 'running')
    if (retryError) console.error('[memory.retry.failed]', { jobId: job.id, error: retryError.message })
    console.error('[memory.job.failed]', { jobId: job.id, attempt: job.attempts, error: message })
    return Response.json({ processed: 1, failed: true }, { status: 500 })
  }
}

export const GET = POST
