import { isAdvancedStory } from '@/lib/prompts/advanced'
import { createHash } from 'node:crypto'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { getAiModel } from '@/lib/ai-provider'
import { throttledGenerateText } from '@/lib/ai-throttle'
import { applySerialDelta, auditSerialChapter, canonicalizeSerialDelta, defaultSerialState, detectNarrativePov, discardUnsupportedDelta, extractThemeDirectives, inspectChapter, mergeSerialState, normalizeSerialDeltaShape, parseJsonObject, serialExtractionPrompt, SerialDeltaSchema, SerialStateSchema } from '@/lib/serial-continuity'
import { hasEarlierParagraph } from '@/lib/paragraph-summary'
import { appendChapterOutline, memoryLoreContext, recentOutline, serialMemoryCards } from '@/lib/memory-context'
import { ZodError } from 'zod'

export const runtime = 'nodejs'
export const maxDuration = 120

// Leave time below the 120-second function limit to persist a retry and wake
// the next invocation, even when a later job exhausts the extraction budget.
const EXTRACTION_DEADLINE_MS = 105_000
const MIN_NEXT_JOB_MS = 75_000
const MIN_REPAIR_MS = 25_000
const WORKER_RPC_TIMEOUT_MS = 3000

async function wakeWorkerForNextJob(admin: ReturnType<typeof getSupabaseAdmin>) {
  try {
    const { error } = await admin.rpc('wake_memory_worker_if_runnable').abortSignal(AbortSignal.timeout(WORKER_RPC_TIMEOUT_MS))
    if (error) console.error('[memory.worker.wake]', error.message)
  } catch (error) {
    console.error('[memory.worker.wake]', error instanceof Error ? error.message : 'unknown')
  }
}

async function reconcileCredits(admin: ReturnType<typeof getSupabaseAdmin>) {
  try {
    const [{ data: pendingRefunds }, { data: staleReservations }, { data: staleRunning }, cancellations] = await Promise.all([
      admin.from('generation_requests').select('id').eq('status', 'refund_pending').is('cancel_requested_at', null).limit(20),
      admin.from('generation_requests').select('id, user_id, batch_id').eq('status', 'reserved').is('cancel_requested_at', null).lt('reserved_at', new Date(Date.now() - 10 * 60 * 1000).toISOString()).limit(20),
      admin.from('generation_requests').select('id, output_started').eq('status', 'running').is('cancel_requested_at', null).lt('started_at', new Date(Date.now() - 10 * 60 * 1000).toISOString()).limit(20),
      admin.rpc('due_generation_cancellations').abortSignal(AbortSignal.timeout(WORKER_RPC_TIMEOUT_MS)),
    ])
    if (cancellations.error) console.error('[credits.cancellation-list.failed]', cancellations.error.code)
    for (const request of cancellations.data || []) {
      const { data, error } = await admin.rpc('settle_generation', {
        p_request_id: request.id, p_had_output: false, p_error_code: 'cancellation_compensation',
      }).abortSignal(AbortSignal.timeout(WORKER_RPC_TIMEOUT_MS))
      if (error || data === 'refund_pending' || data === 'running') {
        console.error('[credits.cancellation-reconciliation.failed]', { requestId: request.id, code: error?.code ?? data })
      }
    }
    for (const refund of staleReservations || []) {
      const { data, error } = await admin.rpc('refund_reserved_generation', { p_request_id: refund.id, p_user_id: refund.user_id, p_batch_id: refund.batch_id, p_error_code: 'stale_reservation_reconciled' })
      if (error || data === 'refund_pending') console.error('[credits.reservation-reconciliation.failed]', { requestId: refund.id, error: error?.message || 'refund_pending' })
    }
    for (const refund of pendingRefunds || []) {
      const { data, error } = await admin.rpc('settle_generation', { p_request_id: refund.id, p_had_output: false, p_error_code: 'compensation_retry' })
      if (error || data === 'refund_pending') console.error('[credits.compensation.failed]', { requestId: refund.id, error: error?.message || 'refund_pending' })
    }
    for (const request of staleRunning || []) {
      const { data, error } = await admin.rpc('settle_generation', { p_request_id: request.id, p_had_output: request.output_started, p_error_code: 'stale_stream_reconciled' })
      if (error || data === 'refund_pending') console.error('[credits.stream-reconciliation.failed]', { requestId: request.id, error: error?.message || 'refund_pending' })
    }
  } catch (error) {
    console.error('[credits.reconcile.failed]', error instanceof Error ? error.message : 'unknown')
  }
}

/**
 * Try to fix common JSON issues programmatically before falling back to
 * a full AI re-extraction. Handles trailing commas, unclosed brackets,
 * and markdown fences.
 */
function tryRepairJson(raw: string): unknown | null {
  let text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const match = text.match(/\{[\s\S]*\}/)
  if (match) text = match[0]
  else return null

  // Remove trailing commas before closing brackets/braces
  text = text.replace(/,(\s*[}\]])/g, '$1')

  // Try to fix unclosed strings (remove the last incomplete key-value)
  try { return JSON.parse(text) } catch { /* continue */ }

  // Try trimming from the end to find a valid JSON prefix
  for (let i = text.length - 1; i > text.length - 200 && i > 0; i--) {
    const candidate = text.slice(0, i)
    const open = (candidate.match(/\{/g) || []).length
    const close = (candidate.match(/\}/g) || []).length
    if (open > close) {
      const patched = candidate + '}'.repeat(open - close)
      try { return JSON.parse(patched) } catch { /* continue */ }
    }
  }

  return null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function processOneJob(admin: ReturnType<typeof getSupabaseAdmin>, job: any, invocationStart: number) {
  const jobStart = Date.now()
  const extractionDeadline = invocationStart + EXTRACTION_DEADLINE_MS
  let phase = 'source'
  console.info('[memory.job.started]', { jobId: job.id, sequence: job.sequence, attempt: job.attempts, offsetMs: jobStart - invocationStart })

  try {
    // Capture the version before reading dependent rows, just like chapter review.
    const { data: story, error: storyError } = await admin.from('stories').select('premise, long_term_outline, last_memory_sequence, settings, review_context_version').eq('id', job.story_id).single()
    if (storyError || !story) throw new Error('Memory source data is missing')
    const [{ data: segment, error: segmentError }, { data: lore, error: loreError }, { data: earlier, error: earlierError }] = await Promise.all([
      admin.from('story_segments').select('id, content, sequence').eq('id', job.segment_id).eq('story_id', job.story_id).single(),
      // Generated cards duplicate serialState; exclude them before transferring rows.
      admin.from('lore_cards').select('name, aliases, category, content, pinned, archived').eq('story_id', job.story_id).eq('archived', false)
        .neq('name', '全书连续性档案').or('entity_state->>source.is.null,entity_state->>source.neq.memory-worker')
        .order('pinned', { ascending: false, nullsFirst: false }).order('id').limit(64),
      admin.from('story_segments').select('content').eq('story_id', job.story_id).lt('sequence', job.sequence).order('sequence', { ascending: false }).limit(1),
    ])
    if (segmentError || loreError || earlierError || !segment) throw new Error('Memory source data is missing')
    if (segment.sequence !== story.last_memory_sequence + 1) throw new Error('Out-of-order memory job')

    const settings = story.settings as Record<string, unknown>
    const advanced = isAdvancedStory(settings)
    const parsedState = SerialStateSchema.safeParse(settings?.serialState)
    const priorState = parsedState.success ? parsedState.data : defaultSerialState(String(settings?.opening || ''), story.premise || '', advanced)
    if (!advanced && priorState.themeDirectives.length === 0 && story.premise) {
      priorState.themeDirectives = extractThemeDirectives(story.premise)
    }
    const priorContent = earlier?.[0]?.content || ''
    phase = 'preflight'
    const preflight = inspectChapter(segment.content, priorState, segment.sequence, priorContent ? [priorContent] : [], advanced)
    if (preflight.some(item => item.blocking)) throw new Error(`Continuity blocked: ${JSON.stringify(preflight)}`)
    if (await hasEarlierParagraph(admin, job.story_id, segment.sequence, segment.content)) throw new Error('Continuity blocked: REPEATED_PARAGRAPH')

    const provider = await getAiModel()
    phase = 'extraction'
    const extractionStartedAt = Date.now()
    const prompt = `[近期大纲]\n${recentOutline(story.long_term_outline) || '无'}\n[用户设定卡]\n${memoryLoreContext(lore || [])}\n${serialExtractionPrompt(priorState, segment.sequence, segment.content, advanced)}${job.last_error ? `\n[上次提取失败，必须修正]\n${String(job.last_error).slice(0, 500)}` : ''}`
    let lastRawText = ''
    const extractDelta = async (repairError?: Error) => {
      const callStartedAt = Date.now()
      const remainingMs = extractionDeadline - callStartedAt
      if (remainingMs <= 0) throw new Error('Memory extraction ran out of time')
      const callPrompt = repairError ? `${prompt}\n[JSON 格式校验失败，请重新提取一次]\n${repairError.message.slice(0, 2000)}\n每个新增或更新条目必须包含规定的 evidence 对象，quote 必须来自本章正文；未变化的旧条目不要重复输出。` : prompt
      const extraction = await throttledGenerateText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: provider.model as any,
        system: '你是小说事实编辑。仅输出本章变化的精简 JSON，不要解释或 Markdown。旧事实由程序保留，不得重复输出全书记忆；只提取有正文证据的新增事实和状态变化。',
        prompt: callPrompt,
        abortSignal: AbortSignal.timeout(remainingMs),
        // If the first response was truncated, the queued retry has room to finish.
        maxOutputTokens: job.attempts > 1 ? 5000 : 3000,
        maxRetries: 1,
      }, remainingMs)
      lastRawText = extraction.text
      console.info('[ai.memory.finish]', { jobId: job.id, provider: provider.provider, model: provider.modelName, repair: !!repairError, elapsedMs: Date.now() - extractionStartedAt, durationMs: Date.now() - callStartedAt, promptChars: callPrompt.length, outputChars: extraction.text.length, finishReason: extraction.finishReason, usage: extraction.usage })
      if (extraction.finishReason === 'length') throw new Error('Memory extraction output truncated; return only concise chapter changes')
      return SerialDeltaSchema.parse(normalizeSerialDeltaShape(parseJsonObject(extraction.text), segment.sequence))
    }
    let parsedDelta
    try {
      parsedDelta = await extractDelta()
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof ZodError) {
        // Try programmatic JSON repair on the raw AI output first
        if (error instanceof SyntaxError && lastRawText) {
          const repaired = tryRepairJson(lastRawText)
          if (repaired) {
            try {
              parsedDelta = SerialDeltaSchema.parse(normalizeSerialDeltaShape(repaired, segment.sequence))
              console.info('[memory.extraction.json-repaired]', { jobId: job.id })
            } catch { /* programmatic repair didn't produce valid schema, fall through */ }
          }
        }
        // Fall back to AI re-extraction if still no valid delta and we have budget
        if (!parsedDelta) {
          if (extractionDeadline - Date.now() < MIN_REPAIR_MS) throw error
          console.warn('[memory.extraction.repair]', { jobId: job.id, elapsedMs: Date.now() - invocationStart })
          parsedDelta = await extractDelta(error instanceof Error ? error : new Error(String(error)))
        }
      } else {
        throw error
      }
    }
    const extractionMs = Date.now() - extractionStartedAt
    phase = 'validation'
    const validationStartedAt = Date.now()
    const delta = discardUnsupportedDelta(
      canonicalizeSerialDelta(parsedDelta, segment.sequence, segment.content),
      priorState, segment.sequence, segment.content)
    if (advanced) {
      delta.futurePlans = []
      delta.localArcResolvedBy = null
    }
    let workingPriorState = priorState
    if (advanced && !workingPriorState.povConfirmed) {
      const detectedPov = detectNarrativePov(segment.content)
      if (detectedPov) {
        workingPriorState = { ...workingPriorState, pov: detectedPov, povConfirmed: true }
      }
    }
    const merged = mergeSerialState(workingPriorState, applySerialDelta(workingPriorState, delta), segment.sequence, segment.content)
    if (merged.issues.some(item => item.blocking)) throw new Error(`Memory conflict: ${JSON.stringify(merged.issues.filter(item => item.blocking))}`)
    const chapterIssues = auditSerialChapter(merged.state, segment.sequence, segment.content, priorContent, advanced)
    if (chapterIssues.some(item => item.blocking)) throw new Error(`Book audit blocked: ${JSON.stringify(chapterIssues.filter(item => item.blocking))}`)
    const loreCards = [
      ...serialMemoryCards(merged.state, priorState),
      { name: '全书连续性档案', aliases: [], category: 'rule',
        content: advanced ? '全书已确立的角色、事实、时间线与未解决线索。' : '全书叙述人称、角色身份、时间线、承诺与逐章计划。',
        entity_state: merged.state },
    ]
    const updatedOutline = appendChapterOutline(story.long_term_outline, segment.sequence, delta.facts.map(item => item.value))
    const chapterTitle = advanced ? '' : priorState.chapterPlans.find(item => item.chapter === segment.sequence)?.objective || ''

    phase = 'commit'
    const commitStartedAt = Date.now()
    const { error: commitError } = await admin.rpc('commit_claimed_memory_job', {
      p_job_id: job.id,
      p_story_id: job.story_id,
      p_segment_id: job.segment_id,
      p_lore_cards: loreCards,
      p_chapter_title: chapterTitle,
      p_updated_outline: updatedOutline,
      p_expected_sequence: segment.sequence,
      p_claimed_at: job.locked_at,
      p_content_hash: createHash('sha256').update(segment.content).digest('hex'),
      p_context_version: story.review_context_version,
    }).abortSignal(AbortSignal.timeout(5000))
    if (commitError) throw new Error(`Atomic commit failed: ${commitError.message}`)
    console.info('[memory.job.completed]', { jobId: job.id, sourceMs: extractionStartedAt - jobStart, extractionMs, mergeMs: commitStartedAt - validationStartedAt, commitMs: Date.now() - commitStartedAt, totalMs: Date.now() - jobStart, cardWrites: loreCards.length })
    return true
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : 'unknown error'
    // Deterministic continuity conflicts (POV switch, repeated prose, fact
    // conflicts) will fail identically on every retry: the chapter text is
    // already committed and the extraction prompt cannot change it. Retrying
    // five times only delays the author's "force skip" escape hatch, so mark
    // these failed immediately while keeping transient AI/provider failures on
    // the durable backoff queue.
    const irrecoverable = (phase === 'preflight' && message.startsWith('Continuity blocked:')) ||
      (phase === 'validation' && /^(Memory conflict:|Book audit blocked:)/.test(message))
    const terminal = Number(job.attempts) >= 5 || irrecoverable
    const delaySeconds = Math.min(3600, 10 * (2 ** Math.max(0, Number(job.attempts) - 1)))
    const { error: retryError } = await admin.from('memory_jobs').update({
      status: terminal ? 'failed' : 'retry', locked_at: null, last_error: message,
      next_attempt_at: new Date(Date.now() + delaySeconds * 1000).toISOString(), updated_at: new Date().toISOString(),
    }).eq('id', job.id).eq('status', 'running').eq('locked_at', job.locked_at)
      .abortSignal(AbortSignal.timeout(5000))
    if (retryError) console.error('[memory.retry.failed]', { jobId: job.id, error: retryError.message })
    console.error('[memory.job.failed]', { jobId: job.id, attempt: job.attempts, phase, totalMs: Date.now() - jobStart, retryDelaySeconds: terminal ? null : delaySeconds, terminal, error: message })
    return false
  }
}

export async function POST(request: Request) {
  const expected = process.env.CRON_SECRET
  const authorization = request.headers.get('authorization')
  if (!expected || authorization !== `Bearer ${expected}`) return new Response('Unauthorized', { status: 401 })
  const startedAt = Date.now()
  const admin = getSupabaseAdmin()

  // Run credit reconciliation in parallel with the first job claim
  const reconcilePromise = reconcileCredits(admin)
  const { data: firstJobs, error: claimError } = await admin.rpc('claim_memory_job').abortSignal(AbortSignal.timeout(WORKER_RPC_TIMEOUT_MS))
  if (claimError) {
    console.error('[memory.claim.failed]', claimError.message)
    await reconcilePromise
    return Response.json({ error: 'CLAIM_FAILED' }, { status: 500 })
  }

  let job = firstJobs?.[0]
  if (!job) { await reconcilePromise; return Response.json({ processed: 0 }) }

  let processed = 0
  let failed = 0
  while (job) {
    const ok = await processOneJob(admin, job, startedAt)
    processed++
    if (!ok) failed++

    if (startedAt + EXTRACTION_DEADLINE_MS - Date.now() < MIN_NEXT_JOB_MS + WORKER_RPC_TIMEOUT_MS) break
    const { data: nextJobs, error: nextError } = await admin.rpc('claim_memory_job').abortSignal(AbortSignal.timeout(WORKER_RPC_TIMEOUT_MS))
    if (nextError) console.error('[memory.claim.failed]', nextError.message)
    job = nextJobs?.[0]
  }

  await Promise.all([reconcilePromise, wakeWorkerForNextJob(admin)])
  const status = failed > 0 && failed === processed ? 500 : 200
  return Response.json({ processed, failed: failed || undefined, totalMs: Date.now() - startedAt }, { status })
}

export const GET = POST
