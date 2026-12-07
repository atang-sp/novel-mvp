'use server'

import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'

export type AuditFilters = {
  source?: string
  userId?: string
  dateFrom?: string
  dateTo?: string
  errorCode?: string
  hasError?: 'all' | 'error' | 'no_error'
  generationStatus?: string
  page: number
  perPage: number
}

export type AuditEntry = {
  id: string
  user_id: string
  amount: number
  source: string
  request_id: string | null
  reference_key: string | null
  created_at: string
  generation_status?: string | null
  error_code?: string | null
}

type GenerationInfo = {
  id: string
  status: string
  error_code: string | null
}

async function fetchGenerationInfo(
  adminSupabase: ReturnType<typeof getSupabaseAdmin>,
  requestIds: string[],
): Promise<Map<string, GenerationInfo>> {
  if (requestIds.length === 0) return new Map()
  const { data } = await adminSupabase
    .from('generation_requests')
    .select('id, status, error_code')
    .in('id', requestIds)
  const map = new Map<string, GenerationInfo>()
  for (const row of data ?? []) map.set(row.id, row as GenerationInfo)
  return map
}

async function requestIdsForErrorFilter(
  adminSupabase: ReturnType<typeof getSupabaseAdmin>,
  filters: AuditFilters,
): Promise<string[] | null> {
  const needFilter =
    (filters.hasError && filters.hasError !== 'all') ||
    filters.errorCode?.trim() ||
    (filters.generationStatus && filters.generationStatus !== 'all')

  if (!needFilter) return null

  let query = adminSupabase
    .from('generation_requests')
    .select('id')
    .limit(5000)

  if (filters.hasError === 'error') {
    query = query.not('error_code', 'is', null)
  } else if (filters.hasError === 'no_error') {
    query = query.is('error_code', null)
  }
  if (filters.errorCode?.trim()) {
    query = query.eq('error_code', filters.errorCode.trim())
  }
  if (filters.generationStatus && filters.generationStatus !== 'all') {
    query = query.eq('status', filters.generationStatus)
  }

  const { data } = await query
  return (data ?? []).map((r: { id: string }) => r.id)
}

export async function getAuditLogs(filters: AuditFilters) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error('Permission denied')
  }

  const adminSupabase = getSupabaseAdmin()
  const { page, perPage } = filters

  const filteredIds = await requestIdsForErrorFilter(adminSupabase, filters)

  if (filteredIds !== null && filteredIds.length === 0) {
    return { entries: [] as AuditEntry[], total: 0, totalPages: 1 }
  }

  let query = adminSupabase
    .from('credit_transactions')
    .select('id, user_id, amount, source, request_id, reference_key, created_at', { count: 'exact' })

  if (filters.source && filters.source !== 'all') {
    query = query.eq('source', filters.source)
  }
  if (filters.userId) {
    query = query.eq('user_id', filters.userId)
  }
  if (filters.dateFrom) {
    query = query.gte('created_at', filters.dateFrom)
  }
  if (filters.dateTo) {
    query = query.lte('created_at', filters.dateTo + 'T23:59:59.999Z')
  }
  if (filteredIds !== null) {
    query = query.in('request_id', filteredIds)
  }

  const { data, count, error } = await query
    .order('created_at', { ascending: false })
    .range((page - 1) * perPage, page * perPage - 1)

  if (error) {
    console.error('Failed to fetch audit logs', error)
    throw new Error('Failed to fetch audit logs')
  }

  const rows = (data ?? []) as Array<{
    id: string; user_id: string; amount: number; source: string;
    request_id: string | null; reference_key: string | null; created_at: string
  }>

  const reqIds = rows.map(r => r.request_id).filter((id): id is string => id !== null)
  const genMap = await fetchGenerationInfo(adminSupabase, [...new Set(reqIds)])

  const entries: AuditEntry[] = rows.map(row => {
    const gen = row.request_id ? genMap.get(row.request_id) : undefined
    return {
      ...row,
      generation_status: gen?.status ?? null,
      error_code: gen?.error_code ?? null,
    }
  })

  return {
    entries,
    total: count ?? 0,
    totalPages: Math.max(1, Math.ceil((count ?? 0) / perPage)),
  }
}
