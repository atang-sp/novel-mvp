import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { isAdminUser } from '@/lib/admin-auth'
import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!isAdminUser(user)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const adminSupabase = getSupabaseAdmin()

  const [usersResult, balancesResult] = await Promise.all([
    adminSupabase.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    adminSupabase.from('user_balances').select('user_id, credits, total_consumed'),
  ])

  const allUsers = usersResult.data?.users ?? []
  const balanceMap = new Map((balancesResult.data ?? []).map(b => [b.user_id, b]))

  const header = 'user_id,email,display_name,provider,registered_at,last_sign_in,email_verified,banned_until,credits,total_consumed\n'

  const rows = allUsers.map(u => {
    const b = balanceMap.get(u.id)
    const name = u.user_metadata?.full_name || u.user_metadata?.name || ''
    const provider = u.app_metadata?.provider || u.identities?.[0]?.provider || 'email'
    return [
      u.id,
      csvEscape(u.email || ''),
      csvEscape(String(name)),
      provider,
      u.created_at || '',
      u.last_sign_in_at || '',
      u.email_confirmed_at ? 'yes' : 'no',
      u.banned_until || '',
      b?.credits ?? 0,
      b?.total_consumed ?? 0,
    ].join(',')
  })

  const csv = header + rows.join('\n')

  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="users_${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  })
}

function csvEscape(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return '"' + value.replace(/"/g, '""') + '"'
  }
  return value
}
