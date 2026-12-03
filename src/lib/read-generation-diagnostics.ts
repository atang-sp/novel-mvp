import { isAdminUser } from '@/lib/admin-auth'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export async function readGenerationDiagnostics(user: { id: string } | null, requestId: string) {
  if (!isAdminUser(user)) return null
  const admin = getSupabaseAdmin()
  const [events, ledger, transactions] = await Promise.all([
    admin.from('generation_diagnostics').select('story_id,user_id,event,observed_at,http_status,code,outcome,elapsed_ms')
      .eq('request_id', requestId).order('observed_at').order('recorded_at').limit(100),
    admin.from('generation_requests').select('story_id,user_id,status,error_code,reserved_at,settled_at')
      .eq('id', requestId).maybeSingle(),
    admin.from('credit_transactions').select('amount').eq('request_id', requestId)
      .in('source', ['generation_reserve', 'generation_refund']),
  ])
  return {
    events: (events.data ?? []).filter(event => !ledger.data ||
      (event.story_id === ledger.data.story_id && event.user_id === ledger.data.user_id)),
    ledger: ledger.data,
    credits: (transactions.data ?? []).reduce((total, row) => total + row.amount, 0),
    unavailable: Boolean(events.error || ledger.error || transactions.error),
  }
}
