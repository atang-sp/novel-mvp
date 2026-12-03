import { isAdminUser } from '@/lib/admin-auth'
import { getSupabaseAdmin } from '@/lib/supabase-admin'

export async function readGenerationDiagnostics(user: { id: string } | null, requestId: string) {
  if (!isAdminUser(user)) return null
  const admin = getSupabaseAdmin()
  const [events, ledger, transactions, preReservations] = await Promise.all([
    admin.from('generation_diagnostics').select('story_id,user_id,event,observed_at,http_status,code,outcome,elapsed_ms')
      .eq('request_id', requestId).order('observed_at').order('recorded_at').limit(100),
    admin.from('generation_requests').select('story_id,user_id,status,error_code,reserved_at,settled_at')
      .eq('id', requestId).maybeSingle(),
    admin.from('credit_transactions').select('amount').eq('request_id', requestId)
      .in('source', ['generation_reserve', 'generation_refund']),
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
    unavailable: Boolean(events.error || ledger.error || transactions.error || preReservations.error),
  }
}
