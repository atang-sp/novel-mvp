import { getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'
import { safePercent, type TopActiveUserRow } from '@/lib/admin-analytics-types'

export async function TopUsersTable({
  users,
  locale,
}: {
  users: TopActiveUserRow[]
  locale: string
}) {
  const t = await getTranslations('AdminAnalytics')
  const fmt = (n: number) => n.toLocaleString(locale)
  const pct = (part: number, total: number) => {
    const value = safePercent(part, total)
    return value === null ? '—' : `${value.toFixed(0)}%`
  }

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
      <div className="mb-3">
        <h2 className="text-base font-semibold text-stone-900">{t('topUsers.title')}</h2>
        <p className="mt-0.5 text-xs text-stone-500">{t('topUsers.subtitle')}</p>
      </div>
      {users.length === 0 ? (
        <p className="text-xs text-stone-500">{t('emptyPeriod')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
            <thead className="border-b border-stone-200 text-xs text-stone-500">
              <tr>
                <th scope="col" className="py-2 pr-3 text-left">{t('topUsers.user')}</th>
                <th scope="col" className="px-2 py-2 text-left">{t('topUsers.forum')}</th>
                <th scope="col" className="px-2 py-2">{t('topUsers.generations')}</th>
                <th scope="col" className="px-2 py-2">{t('topUsers.cancelled')}</th>
                <th scope="col" className="px-2 py-2">{t('topUsers.netCredits')}</th>
                <th scope="col" className="px-2 py-2">{t('topUsers.refundedCredits')}</th>
                <th scope="col" className="px-2 py-2">{t('topUsers.balance')}</th>
                <th scope="col" className="px-2 py-2">{t('topUsers.chapters')}</th>
                <th scope="col" className="px-2 py-2">{t('topUsers.chars')}</th>
                <th scope="col" className="py-2 pl-2">{t('topUsers.tokens')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {users.map(row => (
                <tr key={row.user_id} className="hover:bg-stone-50">
                  <td className="py-2 pr-3 text-left font-mono text-xs">
                    <Link href={`/admin/users/${row.user_id}`} className="text-blue-700 hover:underline">
                      {row.user_id.slice(0, 8)}…
                    </Link>
                  </td>
                  <td className="px-2 py-2 text-left text-xs">
                    {row.forum_bound ? (
                      <span className="inline-flex rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                        {t('topUsers.bound')}
                      </span>
                    ) : (
                      <span className="text-stone-400">—</span>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    {fmt(row.succeeded)} / {fmt(row.requests)}{' '}
                    <span className="text-xs text-stone-400">({pct(row.succeeded, row.requests)})</span>
                  </td>
                  <td className="px-2 py-2 text-stone-600">{fmt(row.cancelled)}</td>
                  <td className="px-2 py-2 font-semibold text-stone-900">{fmt(row.net_credits)}</td>
                  <td className="px-2 py-2 text-amber-700">{fmt(row.refunded_credits)}</td>
                  <td className="px-2 py-2">{fmt(row.balance)}</td>
                  <td className="px-2 py-2">{fmt(row.chapters_saved)}</td>
                  <td className="px-2 py-2 text-stone-600">{fmt(row.chars_saved)}</td>
                  <td className="py-2 pl-2 text-stone-700">{row.tokens > 0 ? fmt(row.tokens) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
