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

  let query = adminSupabase
    .from('credit_transactions')
    .select('id, user_id, amount, source, reference_key, created_at')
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

  const { data, error } = await query

  if (error) {
    return NextResponse.json({ error: 'Failed to fetch transactions' }, { status: 500 })
  }

  const header = 'id,user_id,amount,source,reference_key,created_at\n'
  const rows = (data ?? []).map(tx => [
    tx.id,
    tx.user_id,
    tx.amount,
    tx.source,
    csvEscape(tx.reference_key || ''),
    tx.created_at,
  ].join(','))

  const csv = header + rows.join('\n')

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
