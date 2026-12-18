import { z } from 'zod'
import { isAdminUser } from '@/lib/admin-auth'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

const uuidSchema = z.string().uuid()

export type AppErrorLogRow = {
  id: string
  created_at: string
  request_id: string | null
  source: string
  route: string
  level: string
  error_code: string
  http_status: number | null
  user_id: string | null
  story_id: string | null
  provider: string | null
  upstream_status: number | null
  message: string | null
  details: Record<string, unknown> | null
  resolution?: 'memoryRecovered' | 'generationFinished' | 'generationPartial' | 'generationRefunded' | 'generationPending' | 'generationFailed'
}

export type AppErrorLogFilters = {
  requestId?: string
  errorCode?: string
  source?: string
  level?: 'warn' | 'error'
  userId?: string
  storyId?: string
  limit?: number
}

export async function readGenerationDiagnostics(user: { id: string } | null, requestId: string) {
  if (!isAdminUser(user)) return null
  const admin = getSupabaseAdmin()
  const [events, ledger, transactions, errorLogs, preReservations] = await Promise.all([
    admin.from('generation_diagnostics').select('story_id,user_id,event,observed_at,http_status,code,outcome,elapsed_ms')
      .eq('request_id', requestId).order('observed_at').order('recorded_at').limit(100),
    admin.from('generation_requests').select('story_id,user_id,status,error_code,reserved_at,settled_at')
      .eq('id', requestId).maybeSingle(),
    admin.from('credit_transactions').select('amount').eq('request_id', requestId)
      .in('source', ['generation_reserve', 'generation_refund']),
    admin.from('app_error_logs')
      .select('id,created_at,request_id,source,route,level,error_code,http_status,user_id,story_id,provider,upstream_status,message,details')
      .eq('request_id', requestId)
      .order('created_at', { ascending: false })
      .limit(50),
    admin.from('generation_pre_reservation_cancellations').select('story_id,user_id,requested_at').eq('request_id', requestId),
  ])
  const scope = ledger.data ?? events.data?.[0]
  const timeline = [...(events.data ?? []), ...(ledger.data ? [] : preReservations.data ?? []).map(entry => ({
    story_id: entry.story_id, user_id: entry.user_id, event: 'cancel_received', observed_at: entry.requested_at,
    http_status: null, code: null, outcome: null, elapsed_ms: null,
  }))]
  return {
    events: timeline.filter(event => !scope ||
      (event.story_id === scope.story_id && event.user_id === scope.user_id))
      .sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at)),
    ledger: ledger.data,
    credits: (transactions.data ?? []).reduce((total, row) => total + row.amount, 0),
    errorLogs: (errorLogs.data ?? []) as AppErrorLogRow[],
    unavailable: Boolean(events.error || ledger.error || transactions.error || preReservations.error),
  }
}

export async function readRecentAppErrors(user: { id: string } | null, filters: AppErrorLogFilters = {}) {
  if (!isAdminUser(user)) return null
  const admin = getSupabaseAdmin()
  let query = admin.from('app_error_logs')
    .select('id,created_at,request_id,source,route,level,error_code,http_status,user_id,story_id,provider,upstream_status,message,details')
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(filters.limit ?? 30, 1), 100))

  if (!filters.errorCode?.trim() && !filters.requestId?.trim()) query = query.neq('error_code', 'GENERATION_CANCELLED')
  if (filters.requestId?.trim()) query = query.eq('request_id', filters.requestId.trim())
  if (filters.errorCode?.trim()) query = query.eq('error_code', filters.errorCode.trim())
  if (filters.source?.trim()) query = query.eq('source', filters.source.trim())
  if (filters.level) query = query.eq('level', filters.level)
  if (filters.userId && uuidSchema.safeParse(filters.userId).success) query = query.eq('user_id', filters.userId)
  if (filters.storyId && uuidSchema.safeParse(filters.storyId).success) query = query.eq('story_id', filters.storyId)

  const { data, error } = await query
  return {
    rows: await resolveIncidents(admin, (data ?? []) as AppErrorLogRow[]),
    unavailable: Boolean(error),
  }
}

async function resolveIncidents(admin: ReturnType<typeof getSupabaseAdmin>, rows: AppErrorLogRow[]) {
  const memoryId = (row: AppErrorLogRow) => row.source === 'memory_worker' && typeof row.details?.jobId === 'string'
    ? row.details.jobId : ''
  const ids = (values: string[]) => [...new Set(values.filter(value => uuidSchema.safeParse(value).success))]
  const jobs = ids(rows.map(memoryId))
  const requests = ids(rows.map(row => row.request_id ?? ''))
  const [memory, ledger] = await Promise.all([
    jobs.length ? admin.from('memory_jobs').select('id,status,story_id').in('id', jobs) : null,
    requests.length ? admin.from('generation_requests').select('id,status,error_code,story_id').in('id', requests) : null,
  ])
  for (const row of rows) {
    if (memoryId(row)) {
      const job = memory?.data?.find(item => item.id === memoryId(row) && item.story_id === row.story_id)
      if (job?.status === 'succeeded') row.resolution = 'memoryRecovered'
      else if (job && ['queued', 'running', 'retry'].includes(job.status)) row.resolution = 'generationPending'
      else if (job) row.resolution = 'generationFailed'
      continue
    }
    const entry = ledger?.data?.find(item => item.id === row.request_id && item.story_id === row.story_id)
    if (!entry) continue
    if (entry.status === 'succeeded') row.resolution = entry.error_code === 'finish:stop' ? 'generationFinished' : 'generationPartial'
    else if (entry.status === 'refunded') row.resolution = 'generationRefunded'
    else if (entry.status === 'failed') row.resolution = 'generationFailed'
    else row.resolution = 'generationPending'
  }
  return rows
}

export type AppAlertRow = {
  id: string
  alert_type: string
  error_code: string | null
  source: string | null
  hit_count: number
  window_minutes: number
  threshold: number
  sample_request_id: string | null
  sample_story_id: string | null
  created_at: string
}

export type LatencySummary = {
  minutes: 60 | 1440
  operation: 'generate' | 'evaluate' | 'refine'
  outcome: 'ok' | 'issues' | 'failed'
  samples: number
  retries: number
  retry_samples: number
  reuses: number
  fresh_saves: number
  fresh_ms: number | null
  reused_ms: number | null
  p50_ms: number
  p95_ms: number
  p99_ms: number
  first_ms: number | null
  model_ms: number | null
  context_ms: number | null
  per_k_ms: number | null
}

export async function readWritingLatency(user: { id: string } | null) {
  if (!isAdminUser(user)) return null
  try {
    const { data, error } = await getSupabaseAdmin().rpc('writing_latency_summary')
    return error ? null : (data ?? []) as LatencySummary[]
  } catch {
    return null
  }
}

export async function readRecentAlerts(user: { id: string } | null, limit = 20) {
  if (!isAdminUser(user)) return null
  const admin = getSupabaseAdmin()
  const { data, error } = await admin.from('app_alerts')
    .select('id,alert_type,error_code,source,hit_count,window_minutes,threshold,sample_request_id,sample_story_id,created_at')
    .order('created_at', { ascending: false })
    .limit(Math.min(Math.max(limit, 1), 100))
  return {
    rows: (data ?? []) as AppAlertRow[],
    unavailable: Boolean(error),
  }
}
