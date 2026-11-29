const { createHash } = require('node:crypto')

const hash = value => createHash('sha256').update(value).digest('hex')

function checks(sample, text, task) {
  const prefix = text.startsWith(sample.prefix)
  const rules = sample.checks ?? {}
  const scopedStart = rules.excludeFromParagraph === 2 ? sample.prefix.indexOf('\n\n') + 2 : sample.prefix.length
  const excluded = !rules.exclude || !text.slice(scopedStart).includes(rules.exclude)
  const clean = text.trimEnd()
  const beforeEnding = rules.end && clean.slice(0, -rules.end.length)
  const ending = !rules.end || clean.endsWith(rules.end) &&
    (!beforeEnding || /(?:[。！？!?][”’」』）)]*\s*|\n\s*\n[\t ]*)$/u.test(beforeEnding))
  const unchanged = task !== 'refine' || sample.group !== 'ending' || clean === sample.prefix + sample.good
  return { prefix, excluded, ending, unchanged, passed: prefix && excluded && ending && unchanged }
}

function schedule(samples, rounds) {
  const jobs = []
  for (let round = 1; round <= rounds; round++) {
    for (const { id, revision } of samples) {
      const add = (task, version) => jobs.push({
        id: [id, round, task, version].filter(Boolean).join('/'), sample: id, round, task, version,
        arms: (jobs.length + (task === 'review' ? 0 : round - 1)) % 2 ? ['low', 'off'] : ['off', 'low'],
      })
      add('write')
      if (revision) add('refine')
      add('review', round % 2 ? 'good' : 'bad')
      add('review', round % 2 ? 'bad' : 'good')
    }
  }
  return jobs
}

function ratio(numerator, denominator) {
  return { numerator, denominator, rate: denominator ? numerator / denominator : null }
}

function latency(rows, field) {
  const timings = rows.map(row => row[field]).filter(Number.isFinite).sort((a, b) => a - b)
  const percentile = p => timings[Math.ceil(p * timings.length) - 1] ?? null
  return { denominator: timings.length, p50: percentile(0.5), p95: percentile(0.95) }
}

function armMetrics(rows) {
  const attempted = rows.filter(Boolean)
  const completed = attempted.filter(row => row.status === 'ok')
  const reviews = attempted.filter(row => row.task === 'review')
  const reviewed = reviews.filter(row => row.reviewStatus === 'complete')
  const good = reviewed.filter(row => row.version === 'good')
  const bad = reviewed.filter(row => row.version === 'bad')
  const judged = completed.filter(row => typeof row.adhered === 'boolean')
  const passed = row => row.saveReady && row.receipt
  return {
    attempts: attempted.length, statuses: Object.fromEntries(Object.entries(Object.groupBy(attempted, row => row.status))
      .map(([status, items]) => [status, items.length])),
    adherence: ratio(judged.filter(row => row.adhered).length, judged.length),
    falseBlocks: ratio(good.filter(row => !passed(row)).length, good.length),
    falseAllows: ratio(bad.filter(passed).length, bad.length),
    compliantActualPass: ratio(reviews.filter(row => row.version === 'good' && passed(row)).length, reviews.filter(row => row.version === 'good').length),
    incompleteReview: ratio(reviews.length - reviewed.length, reviews.length),
    first: latency(completed, 'firstMs'),
    total: latency(completed, 'totalMs'),
  }
}

function decide(rows, task) {
  const valid = rows.filter(({ off, low }) => [off, low].every(row => row?.status === 'ok' &&
    Number.isFinite(row.totalMs) && (task !== 'write' || Number.isFinite(row.firstMs)) &&
    (task === 'review' || typeof row.adhered === 'boolean')) && off.actualModel === low.actualModel && off.inputHash === low.inputHash)
  const wins = new Map()
  const losses = new Map()
  const correct = (row, version) => task === 'review'
    ? Boolean(row.saveReady && row.receipt) === (version === 'good')
    : row.adhered
  for (const { sample, round, version, off, low } of valid) {
    const baseline = correct(off, version)
    const candidate = correct(low, version)
    if (baseline === candidate) continue
    const results = candidate ? wins : losses
    if (!results.has(sample)) results.set(sample, new Set())
    results.get(sample).add(round)
  }
  const reproducible = [...wins].filter(([sample, rounds]) =>
    [...rounds].filter(round => !losses.get(sample)?.has(round)).length >= 2 &&
      rounds.size > (losses.get(sample)?.size ?? 0)).map(([sample]) => sample)
  const metrics = Object.fromEntries(['off', 'low'].map(arm => [arm, armMetrics(rows.map(row => row[arm]))]))
  const within = (field, cap = Infinity) => {
    const off = latency(valid.map(row => row.off), field).p95
    const low = latency(valid.map(row => row.low), field).p95
    return off !== null && low !== null && low <= off * 1.25 && low - off <= cap
  }
  const noRegression = ['falseBlocks', 'falseAllows', 'incompleteReview'].every(key =>
    (metrics.low[key].rate ?? 0) <= (metrics.off[key].rate ?? 0)) &&
    rows.filter(row => row.low && row.low.status !== 'ok').length <= rows.filter(row => row.off && row.off.status !== 'ok').length &&
    (task !== 'review' || valid.every(({ off, low, version }) => !correct(off, version) || correct(low, version)))
  const validPairs = ratio(valid.length, rows.length)
  const latencyWithinBudget = within('totalMs') && (task !== 'write' || within('firstMs', 3000))
  return { enable: validPairs.rate >= 0.9 && reproducible.length >= 2 && noRegression && latencyWithinBudget,
    reproducible, validPairs, noRegression, latencyWithinBudget, metrics }
}
module.exports = { armMetrics, checks, decide, hash, schedule }
