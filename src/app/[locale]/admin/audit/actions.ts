'use server'

import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'

export type AuditFilters = {
  source?: string
  userId?: string
  dateFrom?: string
  dateTo?: string
  page: number
  perPage: number
}

export type AuditEntry = {
  id: string
  user_id: string
  amount: number
  source: string
  reference_key: string | null
  created_at: string
}

export async function getAuditLogs(filters: AuditFilters) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    throw new Error('Permission denied')
  }

  const adminSupabase = getSupabaseAdmin()
  const { page, perPage } = filters

  let query = adminSupabase
    .from('credit_transactions')
    .select('id, user_id, amount, source, reference_key, created_at', { count: 'exact' })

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

  const { data, count, error } = await query
    .order('created_at', { ascending: false })
    .range((page - 1) * perPage, page * perPage - 1)

  if (error) {
    console.error('Failed to fetch audit logs', error)
    throw new Error('Failed to fetch audit logs')
  }

  return {
    entries: (data ?? []) as AuditEntry[],
    total: count ?? 0,
    totalPages: Math.max(1, Math.ceil((count ?? 0) / perPage)),
  }
}
