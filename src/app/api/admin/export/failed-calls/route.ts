import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'
import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

const MAX_LIMIT = 2000
const DEFAULT_LIMIT = 500

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const adminSupabase = getSupabaseAdmin()
  const sp = request.nextUrl.searchParams

  const dateFrom = sp.get('dateFrom')
  const dateTo = sp.get('dateTo')
  const errorCode = sp.get('errorCode')
  const limitRaw = parseInt(sp.get('limit') || '', 10)
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), MAX_LIMIT) : DEFAULT_LIMIT

  // 1. Fetch failed generation_requests
  let reqQuery = adminSupabase
    .from('generation_requests')
    .select('id, user_id, story_id, batch_id, kind, cost, status, output_started, error_code, reserved_at, started_at, settled_at, updated_at')
    .eq('status', 'failed')
    .order('reserved_at', { ascending: false })
    .limit(limit)

  if (dateFrom) {
    reqQuery = reqQuery.gte('reserved_at', dateFrom + 'T00:00:00.000Z')
  }
  if (dateTo) {
    reqQuery = reqQuery.lte('reserved_at', dateTo + 'T23:59:59.999Z')
  }
  if (errorCode) {
    reqQuery = reqQuery.eq('error_code', errorCode.trim())
  }

  const { data: failedRequests, error: reqError } = await reqQuery

  if (reqError) {
    return NextResponse.json({ error: 'Failed to fetch generation requests' }, { status: 500 })
  }

  const requests = failedRequests ?? []
  if (requests.length === 0) {
    const report = {
      exported_at: new Date().toISOString(),
      filters: { dateFrom, dateTo, errorCode },
      summary: { total_failed: 0, error_code_breakdown: {} },
      requests: [],
    }
    return jsonDownload(report)
  }

  const requestIds = requests.map(r => r.id)

  // 2-4. Batch fetch associated data in parallel
  const [errorLogsResult, diagnosticsResult, transactionsResult] = await Promise.all([
    adminSupabase
      .from('app_error_logs')
      .select('id, created_at, request_id, source, route, level, error_code, http_status, user_id, story_id, provider, upstream_status, message, details')
      .in('request_id', requestIds)
      .order('created_at', { ascending: false })
      .limit(5000),
    adminSupabase
      .from('generation_diagnostics')
      .select('request_id, story_id, user_id, event, observed_at, http_status, code, outcome, elapsed_ms')
      .in('request_id', requestIds)
      .order('observed_at')
      .limit(5000),
    adminSupabase
      .from('credit_transactions')
      .select('id, user_id, amount, source, request_id, reference_key, created_at')
      .in('request_id', requestIds)
      .order('created_at')
      .limit(5000),
  ])

  // Build lookup maps: request_id -> rows[]
  const errorLogsMap = groupBy(errorLogsResult.data ?? [], r => r.request_id)
  const diagnosticsMap = groupBy(diagnosticsResult.data ?? [], r => r.request_id)
  const transactionsMap = groupBy(transactionsResult.data ?? [], r => r.request_id)

  // 5. Assemble per-request report
  const enrichedRequests = requests.map(req => ({
    request_id: req.id,
    user_id: req.user_id,
    story_id: req.story_id,
    batch_id: req.batch_id,
    kind: req.kind,
    status: req.status,
    error_code: req.error_code,
    output_started: req.output_started,
    cost: req.cost,
    reserved_at: req.reserved_at,
    started_at: req.started_at,
    settled_at: req.settled_at,
    updated_at: req.updated_at,
    credit_transactions: (transactionsMap.get(req.id) ?? []).map(tx => ({
      id: tx.id,
      amount: tx.amount,
      source: tx.source,
      reference_key: tx.reference_key,
      created_at: tx.created_at,
    })),
    error_logs: (errorLogsMap.get(req.id) ?? []).map(log => ({
      id: log.id,
      level: log.level,
      source: log.source,
      route: log.route,
      error_code: log.error_code,
      http_status: log.http_status,
      provider: log.provider,
      upstream_status: log.upstream_status,
      message: log.message,
      details: log.details,
      created_at: log.created_at,
    })),
    diagnostics_timeline: (diagnosticsMap.get(req.id) ?? []).map(d => ({
      event: d.event,
      observed_at: d.observed_at,
      http_status: d.http_status,
      code: d.code,
      outcome: d.outcome,
      elapsed_ms: d.elapsed_ms,
    })),
  }))

  // 6. Summary with error_code breakdown
  const errorCodeBreakdown: Record<string, number> = {}
  for (const req of requests) {
    const code = req.error_code || 'unknown'
    errorCodeBreakdown[code] = (errorCodeBreakdown[code] || 0) + 1
  }

  const report = {
    exported_at: new Date().toISOString(),
    filters: { dateFrom, dateTo, errorCode, limit },
    summary: {
      total_failed: requests.length,
      error_code_breakdown: errorCodeBreakdown,
    },
    requests: enrichedRequests,
  }

  return jsonDownload(report)
}

function jsonDownload(data: unknown) {
  const json = JSON.stringify(data, null, 2)
  return new NextResponse(json, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="failed-calls-report_${new Date().toISOString().slice(0, 10)}.json"`,
    },
  })
}

function groupBy<T>(rows: T[], keyFn: (row: T) => string | null): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const row of rows) {
    const key = keyFn(row)
    if (key == null) continue
    const arr = map.get(key)
    if (arr) arr.push(row)
    else map.set(key, [row])
  }
  return map
}
