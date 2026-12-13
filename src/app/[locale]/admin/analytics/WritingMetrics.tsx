import { getTranslations } from 'next-intl/server'
import { Link } from '@/i18n/routing'

type Usage = {
  story_id: string | null
  model: string | null
  requests: number
  measured: number
  tokens: number | null
  input: number | null
  output: number | null
  cached: number | null
}

type Metrics = {
  summary: Usage
  stories: Usage[]
  models: Usage[]
  funnel: Record<'opens' | 'opened_starts' | 'opened_completions' | 'completions' | 'continues' | 'starts' | 'thirds' | 'writes', number>
  draws: {
    on_demand: boolean
    rounds: number
    attempts: number
    measured: number
    average_tokens: number | null
    one: number
    two: number
    three: number
  }[]
}

export async function WritingMetrics({ data, period, locale }: { data: Metrics | null, period: number, locale: string }) {
  const t = await getTranslations('WritingMetrics')
  const number = (value: number | null) => value === null ? '—' : value.toLocaleString(locale)
  const coverage = (part: number, total: number) => number(part) + ' / ' + number(total)
  const card = 'rounded-2xl border border-stone-200 bg-white p-5 shadow-sm'
  const heading = 'font-semibold text-stone-900'
  const note = 'text-xs leading-5 text-stone-500'
  if (!data) return <p role="alert" className={card}>{t('error')}</p>

  const { funnel: f, summary } = data
  const steps: [string, number, number][] = [
    ['start', f.opened_starts, f.opens], ['finish', f.opened_completions, f.opens],
    ['continue', f.continues, f.completions], ['third', f.thirds, f.starts], ['write', f.writes, f.starts],
  ]

  function table(labels: string[], rows: string[][]) {
    if (!rows.length) return <p className={note}>{t('empty')}</p>
    return <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-right text-sm tabular-nums">
        <thead className="text-xs text-stone-500"><tr>{labels.map(label =>
          <th key={label} scope="col" className="p-2 first:text-left">{t(label)}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row[0]} className="border-t border-stone-100">
          {row.map((value, i) => <td key={i} className="p-2 first:text-left">{value}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  }

  function usageTable(key: 'model' | 'story', rows: Usage[]) {
    return table([key, 'tokens', 'input', 'output', 'cached', 'coverage'], rows.map(row => [
      row.story_id ?? row.model ?? t('unknown'), number(row.tokens), number(row.input), number(row.output),
      number(row.cached), coverage(row.measured, row.requests),
    ]))
  }

  return <section className="space-y-4" id="writing">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold">{t('title')} <span className={note}>UTC</span></h2>
      <div className="flex rounded-lg border bg-white p-1 text-sm">
        {[1, 7, 14].map(days => <Link key={days} href={`/admin/analytics?days=${days}#writing`}
          aria-current={period === days ? 'page' : undefined}
          className={`rounded-md px-3 py-1.5 ${period === days ? 'bg-stone-900 text-white' : 'hover:bg-stone-100'}`}>
          {days === 1 ? t('yesterday') : t('days', { days })}
        </Link>)}
      </div>
    </div>
    <div className="grid gap-4 md:grid-cols-2">
      <div className={card}>
        <h3 className={heading}>{t('tokens')}</h3>
        <p className="my-3 text-3xl font-semibold tabular-nums">{number(summary.tokens)}</p>
        {(['input', 'output', 'cached', 'coverage'] as const).map(key =>
          <div key={key} className="flex justify-between py-1 text-sm">
            <span>{t(key)}</span><span>{key === 'coverage' ? coverage(summary.measured, summary.requests) : number(summary[key])}</span>
          </div>)}
        <p className={note + ' mt-3'}>{t('usageNote')}</p>
      </div>
      <div className={card}>
        <h3 className={heading}>{t('trial')}</h3>
        {steps.map(([key, value, total]) => <div key={key} className="mt-3">
          <div className="mb-1 flex items-center justify-between gap-2 text-sm">
            <span>{t(key)}</span>
            <span className="whitespace-nowrap tabular-nums"><span className={note}>{coverage(value, total)}</span>{' · '}
              {total ? (value / total).toLocaleString(locale, { style: 'percent', maximumFractionDigits: 1 }) : '—'}</span>
          </div>
          <div className="h-1 rounded bg-stone-100"><div className="h-full rounded bg-emerald-600" style={{ width: total ? value / total * 100 + '%' : 0 }} /></div>
        </div>)}
        <p className={note + ' mt-3'}>{t('trialNote')}</p>
      </div>
    </div>
    <div className={card + ' space-y-3'}>
      <h3 className={heading}>{t('draws')}</h3>
      {table(['mode', 'rounds', 'distribution', 'average', 'perRound', 'coverage'], data.draws.map(row => [
        t(row.on_demand ? 'new' : 'legacy'), number(row.rounds), [row.one, row.two, row.three].map(number).join(' / '),
        (row.attempts / row.rounds).toFixed(2), number(row.average_tokens), coverage(row.measured, row.rounds),
      ]))}
      <p className={note}>{t('drawNote')}</p>
    </div>
    <div className={card + ' space-y-3'}>
      <h3 className={heading}>{t('top')}</h3>
      {usageTable('story', data.stories)}
      <h3 className={heading}>{t('models')}</h3>
      {usageTable('model', data.models)}
    </div>
  </section>
}
