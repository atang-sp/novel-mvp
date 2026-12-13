import { createClient } from '@/utils/supabase/server'
import { apiJsonError, resolveRequestId, withRequestId } from '@/lib/api-error'
import { logAppError } from '@/lib/app-error-log'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  const requestId = resolveRequestId(request)
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return apiJsonError('UNAUTHORIZED', 401, requestId, { includeRequestIdInBody: false })

  const [stories, segments, lore, drafts, transactions, balance, terms] = await Promise.all([
    supabase.from('stories').select('*').eq('user_id', user.id).order('created_at'),
    supabase.from('story_segments').select('*').order('sequence'),
    supabase.from('lore_cards').select('*').order('created_at'),
    supabase.from('story_drafts').select('*'),
    supabase.from('credit_transactions').select('*').eq('user_id', user.id).order('created_at'),
    supabase.from('user_balances').select('*').eq('user_id', user.id).maybeSingle(),
    supabase.from('adult_terms_acceptances').select('*').eq('user_id', user.id),
  ])
  const failure = [stories, segments, lore, drafts, transactions, balance, terms].find(result => result.error)?.error
  if (failure) {
    await logAppError({
      requestId,
      source: 'account_export',
      route: '/api/account/export',
      errorCode: 'ACCOUNT_EXPORT_FAILED',
      httpStatus: 503,
      userId: user.id,
      error: failure,
    })
    return apiJsonError('ACCOUNT_EXPORT_FAILED', 503, requestId, { includeRequestIdInBody: false })
  }

  const payload = {
    exportedAt: new Date().toISOString(),
    user: { id: user.id, email: user.email ?? null, created_at: user.created_at ?? null },
    balance: balance.data,
    adultTerms: terms.data ?? [],
    stories: stories.data ?? [],
    chapters: segments.data ?? [],
    loreCards: lore.data ?? [],
    drafts: drafts.data ?? [],
    creditTransactions: transactions.data ?? [],
  }
  const date = new Date().toISOString().slice(0, 10)
  return withRequestId(new Response(JSON.stringify(payload, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="novel-mvp-export-${date}.json"`,
      'Cache-Control': 'private, no-store',
    },
  }), requestId)
}
