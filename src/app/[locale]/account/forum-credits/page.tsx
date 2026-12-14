import { redirect } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'
import { ArrowLeft, Coins, Loader2 } from 'lucide-react'
import { createClient } from '@/utils/supabase/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import {
  fetchForumScore,
  forumApiConfig,
  forumConversionCooldownSeconds,
  forumConversionQuote,
  forumPointsPerCredit,
} from '@/lib/forum-credits'
import { convertForumPoints } from './actions'

export const dynamic = 'force-dynamic'

export default async function ForumCreditsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; message?: string }>
}) {
  const locale = await getLocale()
  const t = await getTranslations('ForumCredits')
  const query = await searchParams
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect(`/${locale}/login?next=${encodeURIComponent(`/${locale}/account/forum-credits`)}`)

  const admin = getSupabaseAdmin()
  const [mapping, balanceResult, lastConversion] = await Promise.all([
    admin.from('external_identities').select('external_id, username').eq('provider', 'discourse').eq('user_id', user.id).maybeSingle(),
    supabase.from('user_balances').select('credits').eq('user_id', user.id).maybeSingle(),
    admin.from('forum_point_conversions').select('created_at').eq('user_id', user.id)
      .eq('status', 'completed').order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ])

  const configured = Boolean(forumApiConfig())
  let score: number | null = null
  let scoreError = false
  if (configured && mapping.data?.username) {
    try {
      score = await fetchForumScore(String(mapping.data.username))
    } catch {
      scoreError = true
    }
  }
  const quote = score === null ? null : forumConversionQuote(score)
  const cooldownMs = forumConversionCooldownSeconds() * 1000
  const cooldownUntil = lastConversion.data?.created_at ? Date.parse(lastConversion.data.created_at) + cooldownMs : 0
  const coolingDown = Boolean(cooldownUntil > Date.now())

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6 sm:py-10">
      <Link href="/account" className="inline-flex items-center gap-2 text-sm text-stone-500 hover:text-stone-900">
        <ArrowLeft className="h-4 w-4" /> {t('back')}
      </Link>

      <div className="space-y-2">
        <div className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900">
          <Coins className="h-3.5 w-3.5" /> {t('badge')}
        </div>
        <h1 className="text-2xl font-bold text-stone-900">{t('title')}</h1>
        <p className="text-sm leading-relaxed text-stone-600">{t('description', { rate: forumPointsPerCredit() })}</p>
      </div>

      {(query.error || query.message) && (
        <div role={query.error ? 'alert' : 'status'}
          className={`rounded-2xl border p-4 text-sm ${query.error ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
          {query.error || query.message}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <p className="text-xs font-medium text-stone-500">{t('novelCredits')}</p>
          <p className="mt-1 text-2xl font-extrabold text-stone-900">{balanceResult.data?.credits ?? 0}</p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5">
          <p className="text-xs font-medium text-amber-800">{t('forumPoints')}</p>
          <p className="mt-1 text-2xl font-extrabold text-amber-950">{score === null ? '—' : score}</p>
        </div>
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white p-6">
        {!mapping.data?.username ? (
          <p className="text-sm text-stone-600">{t('notLinked')}</p>
        ) : !configured ? (
          <p className="text-sm text-stone-600">{t('notConfigured')}</p>
        ) : scoreError ? (
          <p className="text-sm text-stone-600">{t('scoreUnavailable')}</p>
        ) : !quote || quote.credits < 1 ? (
          <p className="text-sm text-stone-600">{t('noCredits')}</p>
        ) : coolingDown ? (
          <p className="text-sm text-stone-600">{t('cooldown')}</p>
        ) : (
          <form action={convertForumPoints} className="space-y-4">
            <input type="hidden" name="locale" value={locale} />
            <label className="block space-y-1.5 text-sm font-medium text-stone-700">
              {t('amountLabel')}
              <input
                name="credits"
                type="number"
                min={1}
                max={quote.credits}
                defaultValue={1}
                required
                className="block h-10 w-32 rounded-lg border border-stone-200 bg-stone-50 px-3 text-sm"
              />
            </label>
            <p className="text-sm text-stone-700">
              {t('quote', { points: quote.points, credits: quote.credits })}
            </p>
            <button type="submit"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-stone-900 px-5 text-sm font-semibold text-white hover:bg-stone-800">
              <Loader2 className="hidden h-4 w-4" />
              {t('convert')}
            </button>
          </form>
        )}
      </div>

      <p className="text-xs leading-relaxed text-stone-500">{t('note')}</p>
    </div>
  )
}
