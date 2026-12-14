import { getTranslations } from 'next-intl/server'
import { Coins, TriangleAlert } from 'lucide-react'

type Conversion = {
  id: string
  user_id: string
  points: number
  credits: number
  status: string
  discourse_event_id: number | null
  error: string | null
  created_at: string
}

export type ForumCreditMetricsData = {
  completed: number
  points: number
  credits: number
  failed: number
  pending: number
  daily: { date: string; conversions: number; points: number; credits: number }[]
  recent: Conversion[]
}

export async function ForumCreditMetrics({ data, locale }: { data: ForumCreditMetricsData | null; locale: string }) {
  const t = await getTranslations('AdminForumCredits')
  if (!data) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700">
        {t('unavailable')}
      </div>
    )
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' })
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Coins className="h-5 w-5 text-amber-600" />
        <h2 className="text-lg font-medium text-stone-900">{t('title')}</h2>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['completed', data.completed.toLocaleString(locale)],
          ['points', data.points.toLocaleString(locale)],
          ['credits', data.credits.toLocaleString(locale)],
          ['failedPending', `${data.failed.toLocaleString(locale)} / ${data.pending.toLocaleString(locale)}`],
        ].map(([key, value]) => (
          <div key={key} className="rounded-xl border border-stone-200 bg-white p-4">
            <p className="text-xs font-medium text-stone-500">{t(key)}</p>
            <p className="mt-1 text-xl font-bold text-stone-900">{value}</p>
          </div>
        ))}
      </div>
      {data.recent.length === 0 ? (
        <p className="text-sm text-stone-500">{t('empty')}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="border-b bg-stone-50 text-stone-500">
              <tr>
                <th className="px-3 py-2">{t('time')}</th>
                <th className="px-3 py-2">{t('user')}</th>
                <th className="px-3 py-2">{t('points')}</th>
                <th className="px-3 py-2">{t('credits')}</th>
                <th className="px-3 py-2">{t('status')}</th>
                <th className="px-3 py-2">{t('event')}</th>
              </tr>
            </thead>
            <tbody>
              {data.recent.map(row => (
                <tr key={row.id} className="border-b last:border-0">
                  <td className="whitespace-nowrap px-3 py-2">{date.format(new Date(row.created_at))}</td>
                  <td className="px-3 py-2 font-mono text-[11px]">{row.user_id.slice(0, 8)}…</td>
                  <td className="px-3 py-2">{row.points}</td>
                  <td className="px-3 py-2">{row.credits}</td>
                  <td className="px-3 py-2">
                    {row.status === 'failed'
                      ? <span className="inline-flex items-center gap-1 text-rose-700"><TriangleAlert className="h-3 w-3" />{t('failed')}</span>
                      : t(row.status === 'completed' ? 'completedStatus' : 'pendingStatus')}
                  </td>
                  <td className="px-3 py-2 font-mono">{row.discourse_event_id ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
