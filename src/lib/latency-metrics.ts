import { getSupabaseAdmin } from '@/lib/supabase-admin'

type LatencyRecord = {
  requestId: string
  userId: string
  storyId?: string | null
  operation: 'generate' | 'evaluate' | 'refine'
  totalMs: number
  firstTextMs?: number | null
  modelMs?: number | null
  contextMs?: number | null
  characters?: number
  retried?: boolean
  reused?: boolean
  resultCode: string
  httpStatus: number
}

/**
 * Record a latency metric. Fire-and-forget — never throws.
 */
export async function recordLatencyMetric(record: LatencyRecord): Promise<void> {
  try {
    const admin = getSupabaseAdmin()
    const base = {
      p_request_id: record.requestId,
      p_user_id: record.userId,
      p_story_id: record.storyId ?? null,
      p_operation: record.operation,
      p_total_ms: Math.round(record.totalMs),
      p_first_text_ms: record.firstTextMs != null ? Math.round(record.firstTextMs) : null,
      p_model_ms: record.modelMs != null ? Math.round(record.modelMs) : null,
      p_context_ms: record.contextMs != null ? Math.round(record.contextMs) : null,
      p_result_code: record.resultCode.slice(0, 64),
      p_http_status: record.httpStatus,
    }
    let { error } = await admin.rpc('record_latency_metric', {
      ...base,
      p_characters: record.characters ?? null,
      p_retried: record.retried ?? null,
      p_reused: record.reused ?? null,
    })
    // Older schema during rollout. Never repeat a write on ambiguous network errors.
    if (error?.code === 'PGRST202' || error?.code === '42883') {
      const fallback = await admin.rpc('record_latency_metric', base)
      error = fallback.error
    }
    if (error) console.error('[latency.metric.write_failed]', { op: record.operation, code: error.code })
  } catch (err) {
    console.error('[latency.metric.write_failed]', { op: record.operation, err })
  }
}

export type LatencyPercentiles = {
  operation: string
  sample_count: number
  p50_total_ms: number | null
  p95_total_ms: number | null
  p99_total_ms: number | null
  p50_first_text_ms: number | null
  p95_first_text_ms: number | null
  p50_model_ms: number | null
  p95_model_ms: number | null
}

/**
 * Query latency percentiles for a given operation.
 * Returns null on error.
 */
export async function queryLatencyPercentiles(
  operation: 'generate' | 'evaluate' | 'refine',
  windowMinutes = 60,
): Promise<LatencyPercentiles | null> {
  try {
    const { data, error } = await getSupabaseAdmin().rpc('latency_percentiles', {
      p_operation: operation,
      p_window_minutes: windowMinutes,
    })
    if (error || !data || (Array.isArray(data) && data.length === 0)) return null
    return Array.isArray(data) ? data[0] : data
  } catch {
    return null
  }
}
