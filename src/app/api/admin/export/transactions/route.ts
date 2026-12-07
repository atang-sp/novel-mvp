import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'
import { NextRequest, NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const adminSupabase = getSupabaseAdmin()
  const sp = request.nextUrl.searchParams

  const source = sp.get('source')
  const userId = sp.get('userId')
  const dateFrom = sp.get('dateFrom')
  const dateTo = sp.get('dateTo')
  const errorCode = sp.get('errorCode')
  const hasError = sp.get('hasError')
  const generationStatus = sp.get('generationStatus')

  let filteredRequestIds: string[] | null = null
  if ((hasError && hasError !== 'all') || errorCode || (generationStatus && generationStatus !== 'all')) {
    let genQuery = adminSupabase.from('generation_requests').select('id').limit(5000)
    if (hasError === 'error') genQuery = genQuery.not('error_code', 'is', null)
    else if (hasError === 'no_error') genQuery = genQuery.is('error_code', null)
    if (errorCode) genQuery = genQuery.eq('error_code', errorCode)
    if (generationStatus && generationStatus !== 'all') genQuery = genQuery.eq('status', generationStatus)
    const { data: genData } = await genQuery
    filteredRequestIds = (genData ?? []).map((r: { id: string }) => r.id)
    if (filteredRequestIds.length === 0) {
      return new NextResponse('id,user_id,amount,source,request_id,error_code,generation_status,reference_key,created_at\n', {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="transactions_${new Date().toISOString().slice(0, 10)}.csv"`,
        },
      })
    }
  }

  let query = adminSupabase
    .from('credit_transactions')
    .select('id, user_id, amount, source, request_id, reference_key, created_at')
    .order('created_at', { ascending: false })
    .limit(10000)

  if (source && source !== 'all') {
    query = query.eq('source', source)
  }
  if (userId) {
    query = query.eq('user_id', userId)
  }
  if (dateFrom) {
    query = query.gte('created_at', dateFrom + 'T00:00:00.000Z')
  }
  if (dateTo) {
    query = query.lte('created_at', dateTo + 'T23:59:59.999Z')
  }
  if (filteredRequestIds !== null) {
    query = query.in('request_id', filteredRequestIds)
  }

  const { data, error } = await query

  if (error) {
    return NextResponse.json({ error: 'Failed to fetch transactions' }, { status: 500 })
  }

  const rows = data ?? []
  const requestIds = [...new Set(rows.map(tx => tx.request_id).filter(Boolean))]
  const genMap = new Map<string, { status: string; error_code: string | null }>()
  if (requestIds.length > 0) {
    const { data: genData } = await adminSupabase
      .from('generation_requests')
      .select('id, status, error_code')
      .in('id', requestIds)
    for (const row of genData ?? []) genMap.set(row.id, row)
  }

  const header = 'id,user_id,amount,source,request_id,error_code,generation_status,reference_key,created_at\n'
  const csvRows = rows.map(tx => {
    const gen = tx.request_id ? genMap.get(tx.request_id) : undefined
    return [
      tx.id,
      tx.user_id,
      tx.amount,
      tx.source,
      tx.request_id || '',
      csvEscape(gen?.error_code || ''),
      gen?.status || '',
      csvEscape(tx.reference_key || ''),
      tx.created_at,
    ].join(',')
  })

  const csv = header + csvRows.join('\n')

  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="transactions_${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  })
}

function csvEscape(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return '"' + value.replace(/"/g, '""') + '"'
  }
  return value
}
