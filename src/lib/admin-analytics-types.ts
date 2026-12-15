export type AnalyticsPeriod = 1 | 7 | 14 | 30

export type ForumCreditConversionRow = {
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
  recent: ForumCreditConversionRow[]
}

export type TokenSummary = {
  requests: number
  measured: number
  tokens: number | null
  input: number | null
  output: number | null
  cached: number | null
}

export type ModelTokenUsage = TokenSummary & {
  model: string | null
}

export type StoryTokenUsage = TokenSummary & {
  story_id: string
  is_public: boolean
  retained_chapters: number
  total_chars: number
  period_requests: number
  period_succeeded: number
}

export type DailyTokenUsage = {
  date: string
  requests: number
  measured: number
  tokens: number
  input: number
  output: number
  cached: number
}

export type CreditSourceBreakdown = {
  source: string
  count: number
  users: number
  amount: number
}

export type GenerationKindStats = {
  kind: string
  total: number
  succeeded: number
  refunded: number
  failed: number
  cancelled: number
  avgDurationMs: number | null
}

export type TopErrorEntry = {
  code: string
  generationCount: number
  appLogCount: number
  affectedUsers: number
  lastSeen: string | null
}

export type DrawComparisonRow = {
  on_demand: boolean
  rounds: number
  attempts: number
  measured: number
  average_tokens: number | null
  one: number
  two: number
  three: number
}

export type TrialFunnelStats = {
  opens: number
  ageConfirmed: number
  openedStarts: number
  openedCompletions: number
  completions: number
  continues: number
  starts: number
  thirds: number
  readEnds: number
  writes: number
}

export type TrialDailyPoint = {
  date: string
  opens: number
  starts: number
  completions: number
  writes: number
}

export type TrialStoryRow = {
  story_id: string
  is_public: boolean
  opens: number
  starts: number
  completions: number
  thirds: number
  read_ends: number
  writes: number
}

export type LatencyOperationStats = {
  operation: 'generate' | 'evaluate' | 'refine' | string
  samples: number
  ok: number
  issues: number
  failed: number
  retrySamples: number
  retries: number
  reuses: number
  p50Ms: number | null
  p95Ms: number | null
  p50FirstTextMs: number | null
  p50ModelMs: number | null
  p50ContextMs: number | null
  p50PerKMs: number | null
}

export type DailyTrend30dPoint = {
  date: string
  registrations: number
  activeWriters: number
  chaptersSaved: number
  netCredits: number
  grossReserved: number
  refundedCredits: number
  genSucceeded: number
  genRefunded: number
  genFailed: number
}

export type DailyGenerationPeriodPoint = {
  date: string
  succeeded: number
  refunded: number
  failed: number
  cancelled: number
  netCredits: number
  activeWriters: number
  chaptersSaved: number
}

export type TopActiveUserRow = {
  user_id: string
  forum_bound: boolean
  requests: number
  succeeded: number
  refunded: number
  cancelled: number
  net_credits: number
  refunded_credits: number
  balance: number
  chapters_saved: number
  chars_saved: number
  tokens: number
}

export type DetailedAnalyticsData = {
  period: {
    days: AnalyticsPeriod
    lo: string
    hi: string
  }
  users: {
    total: number
    newInPeriod: number
    activated: number
    forumBound: number
    signedInToday: number
    signedIn7d: number
    signedIn30d: number
    activeWritersInPeriod: number
  }
  lifecycleFunnel: {
    registered: number
    forumBound: number
    activated: number
    createdStory: number
    startedGeneration: number
    savedChapter: number
    publishedStory: number
  }
  credits: {
    walletCount: number
    totalBalance: number
    zeroBalanceUsers: number
    lowBalanceUsers: number
    periodGranted: number
    periodReserved: number
    periodRefunded: number
    periodNetGeneration: number
    periodAdminDeducted: number
    lifetimeNetGeneration: number
    bySource: CreditSourceBreakdown[]
  }
  generation: {
    total: number
    succeeded: number
    refunded: number
    failed: number
    cancelled: number
    inProgress: number
    byKind: GenerationKindStats[]
    topErrors: TopErrorEntry[]
  }
  content: {
    totalStories: number
    publicStories: number
    newStoriesInPeriod: number
    activeStoriesInPeriod: number
    totalRetainedChapters: number
    savedChaptersInPeriod: number
    withdrawnChaptersInPeriod: number
    charsSavedInPeriod: number
    avgCharsPerChapter: number | null
    reviewStatus: {
      passed: number
      skipped: number
      unverified: number
    }
    memoryJobs: {
      periodTotal: number
      periodSucceeded: number
      currentPending: number
      currentFailed: number
      currentDeadLetter: number
    }
    feedbacks: {
      thumbsUp: number
      thumbsDown: number
      text: number
    }
  }
  tokens: {
    summary: TokenSummary
    models: ModelTokenUsage[]
    stories: StoryTokenUsage[]
    daily: DailyTokenUsage[]
  }
  draws: DrawComparisonRow[]
  trial: {
    funnel: TrialFunnelStats
    daily: TrialDailyPoint[]
    stories: TrialStoryRow[]
  }
  latency: LatencyOperationStats[]
  dailyTrends30d: DailyTrend30dPoint[]
  dailyGenerationPeriod: DailyGenerationPeriodPoint[]
  topUsers: TopActiveUserRow[]
  forum: {
    uniqueUsers: number
  }
}

export function parseAnalyticsPeriod(raw?: string | null): AnalyticsPeriod {
  if (raw === '1') return 1
  if (raw === '14') return 14
  if (raw === '30') return 30
  return 7
}

export function safePercent(part: number, total: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return null
  return (part / total) * 100
}

export function cacheHitRate(cached: number | null, input: number | null): number | null {
  if (cached === null || input === null || input <= 0) return null
  return (cached / input) * 100
}

export function avgTokensPerRequest(tokens: number | null, measured: number): number | null {
  if (tokens === null || !Number.isFinite(measured) || measured <= 0) return null
  return Math.round(tokens / measured)
}

export function inputOutputRatio(input: number | null, output: number | null): number | null {
  if (input === null || output === null || output <= 0) return null
  return input / output
}

export function formatDurationMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—'
  if (ms < 1000) return `${Math.round(ms)} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

export function csvEscape(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return ''
  let str = String(value)
  if (typeof value === 'string' && /^[=+\-@]/.test(str)) {
    str = `'${str}`
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function csvRow(cells: Array<string | number | boolean | null | undefined>): string {
  return cells.map(csvEscape).join(',')
}

export function buildAnalyticsCsv(
  detailed: DetailedAnalyticsData,
  forum: ForumCreditMetricsData | null
): string {
  const lines: string[] = []

  lines.push(csvRow(['# Summary KPIs', `period_days=${detailed.period.days}`, `lo=${detailed.period.lo}`, `hi=${detailed.period.hi}`]))
  lines.push(csvRow(['metric', 'value']))
  const summaryRows: Array<[string, string | number | null]> = [
    ['total_users', detailed.users.total],
    ['new_users_in_period', detailed.users.newInPeriod],
    ['activated_users', detailed.users.activated],
    ['forum_bound_users', detailed.users.forumBound],
    ['signed_in_today', detailed.users.signedInToday],
    ['signed_in_7d', detailed.users.signedIn7d],
    ['signed_in_30d', detailed.users.signedIn30d],
    ['active_writers_in_period', detailed.users.activeWritersInPeriod],
    ['wallet_count', detailed.credits.walletCount],
    ['total_balance', detailed.credits.totalBalance],
    ['zero_balance_users', detailed.credits.zeroBalanceUsers],
    ['low_balance_users', detailed.credits.lowBalanceUsers],
    ['period_granted_credits', detailed.credits.periodGranted],
    ['period_reserved_credits', detailed.credits.periodReserved],
    ['period_refunded_credits', detailed.credits.periodRefunded],
    ['period_net_generation_credits', detailed.credits.periodNetGeneration],
    ['period_admin_deducted_credits', detailed.credits.periodAdminDeducted],
    ['lifetime_net_generation_credits', detailed.credits.lifetimeNetGeneration],
    ['generation_total', detailed.generation.total],
    ['generation_succeeded', detailed.generation.succeeded],
    ['generation_refunded', detailed.generation.refunded],
    ['generation_failed', detailed.generation.failed],
    ['generation_cancelled', detailed.generation.cancelled],
    ['generation_in_progress', detailed.generation.inProgress],
    ['total_stories', detailed.content.totalStories],
    ['public_stories', detailed.content.publicStories],
    ['new_stories_in_period', detailed.content.newStoriesInPeriod],
    ['active_stories_in_period', detailed.content.activeStoriesInPeriod],
    ['total_retained_chapters', detailed.content.totalRetainedChapters],
    ['saved_chapters_in_period', detailed.content.savedChaptersInPeriod],
    ['withdrawn_chapters_in_period', detailed.content.withdrawnChaptersInPeriod],
    ['chars_saved_in_period', detailed.content.charsSavedInPeriod],
    ['avg_chars_per_chapter', detailed.content.avgCharsPerChapter],
    ['tokens_total', detailed.tokens.summary.tokens],
    ['tokens_input', detailed.tokens.summary.input],
    ['tokens_output', detailed.tokens.summary.output],
    ['tokens_cached', detailed.tokens.summary.cached],
    ['tokens_measured_requests', detailed.tokens.summary.measured],
    ['tokens_total_requests', detailed.tokens.summary.requests],
    ['forum_unique_converting_users', detailed.forum.uniqueUsers],
  ]
  for (const [metric, value] of summaryRows) {
    lines.push(csvRow([metric, value]))
  }

  lines.push('')
  lines.push(csvRow(['# User Lifecycle Funnel']))
  lines.push(csvRow(['stage', 'users']))
  const lifecycleStages: Array<[string, number]> = [
    ['registered', detailed.lifecycleFunnel.registered],
    ['forum_bound', detailed.lifecycleFunnel.forumBound],
    ['activated', detailed.lifecycleFunnel.activated],
    ['created_story', detailed.lifecycleFunnel.createdStory],
    ['started_generation', detailed.lifecycleFunnel.startedGeneration],
    ['saved_chapter', detailed.lifecycleFunnel.savedChapter],
    ['published_story', detailed.lifecycleFunnel.publishedStory],
  ]
  for (const [stage, count] of lifecycleStages) {
    lines.push(csvRow([stage, count]))
  }

  lines.push('')
  lines.push(csvRow(['# Credit Sources (Period)']))
  lines.push(csvRow(['source', 'transactions', 'unique_users', 'net_amount']))
  for (const row of detailed.credits.bySource) {
    lines.push(csvRow([row.source, row.count, row.users, row.amount]))
  }

  lines.push('')
  lines.push(csvRow(['# Generation by Kind (Period)']))
  lines.push(csvRow(['kind', 'total', 'succeeded', 'refunded', 'failed', 'cancelled', 'avg_duration_ms']))
  for (const row of detailed.generation.byKind) {
    lines.push(csvRow([row.kind, row.total, row.succeeded, row.refunded, row.failed, row.cancelled, row.avgDurationMs]))
  }

  lines.push('')
  lines.push(csvRow(['# Top Errors (Period)']))
  lines.push(csvRow(['error_code', 'generation_count', 'app_log_count', 'affected_users', 'last_seen']))
  for (const row of detailed.generation.topErrors) {
    lines.push(csvRow([row.code, row.generationCount, row.appLogCount, row.affectedUsers, row.lastSeen]))
  }

  lines.push('')
  lines.push(csvRow(['# Token Usage by Model (Period)']))
  lines.push(csvRow(['model', 'requests', 'measured', 'tokens', 'input', 'output', 'cached']))
  for (const row of detailed.tokens.models) {
    lines.push(csvRow([row.model ?? 'unreported', row.requests, row.measured, row.tokens, row.input, row.output, row.cached]))
  }

  lines.push('')
  lines.push(csvRow(['# Top 10 Stories by Tokens (Period)']))
  lines.push(csvRow(['story_id', 'is_public', 'retained_chapters', 'total_chars', 'period_requests', 'period_succeeded', 'requests', 'measured', 'tokens', 'input', 'output', 'cached']))
  for (const row of detailed.tokens.stories) {
    lines.push(csvRow([
      row.story_id,
      row.is_public,
      row.retained_chapters,
      row.total_chars,
      row.period_requests,
      row.period_succeeded,
      row.requests,
      row.measured,
      row.tokens,
      row.input,
      row.output,
      row.cached,
    ]))
  }

  lines.push('')
  lines.push(csvRow(['# Anonymous Trial Funnel (Period)']))
  lines.push(csvRow(['step', 'count']))
  const trialSteps: Array<[string, number]> = [
    ['opens', detailed.trial.funnel.opens],
    ['age_confirmed', detailed.trial.funnel.ageConfirmed],
    ['opened_starts', detailed.trial.funnel.openedStarts],
    ['opened_completions', detailed.trial.funnel.openedCompletions],
    ['completions', detailed.trial.funnel.completions],
    ['continues', detailed.trial.funnel.continues],
    ['starts', detailed.trial.funnel.starts],
    ['thirds', detailed.trial.funnel.thirds],
    ['read_ends', detailed.trial.funnel.readEnds],
    ['writes', detailed.trial.funnel.writes],
  ]
  for (const [step, count] of trialSteps) {
    lines.push(csvRow([step, count]))
  }

  lines.push('')
  lines.push(csvRow(['# 30-Day Daily Trends (UTC)']))
  lines.push(csvRow(['date', 'registrations', 'active_writers', 'chapters_saved', 'net_credits', 'gross_reserved', 'refunded_credits', 'gen_succeeded', 'gen_refunded', 'gen_failed']))
  for (const row of detailed.dailyTrends30d) {
    lines.push(csvRow([
      row.date,
      row.registrations,
      row.activeWriters,
      row.chaptersSaved,
      row.netCredits,
      row.grossReserved,
      row.refundedCredits,
      row.genSucceeded,
      row.genRefunded,
      row.genFailed,
    ]))
  }

  lines.push('')
  lines.push(csvRow(['# Period Daily Token Usage (UTC)']))
  lines.push(csvRow(['date', 'requests', 'measured', 'tokens', 'input', 'output', 'cached']))
  for (const row of detailed.tokens.daily) {
    lines.push(csvRow([row.date, row.requests, row.measured, row.tokens, row.input, row.output, row.cached]))
  }

  lines.push('')
  lines.push(csvRow(['# Top Active Users (Period)']))
  lines.push(csvRow(['user_id', 'forum_bound', 'requests', 'succeeded', 'refunded', 'cancelled', 'net_credits', 'refunded_credits', 'balance', 'chapters_saved', 'chars_saved', 'tokens']))
  for (const row of detailed.topUsers) {
    lines.push(csvRow([
      row.user_id,
      row.forum_bound,
      row.requests,
      row.succeeded,
      row.refunded,
      row.cancelled,
      row.net_credits,
      row.refunded_credits,
      row.balance,
      row.chapters_saved,
      row.chars_saved,
      row.tokens,
    ]))
  }

  lines.push('')
  lines.push(csvRow(['# Forum Point Conversions (Period)']))
  if (forum) {
    lines.push(csvRow(['completed', forum.completed]))
    lines.push(csvRow(['points_used', forum.points]))
    lines.push(csvRow(['credits_issued', forum.credits]))
    lines.push(csvRow(['failed', forum.failed]))
    lines.push(csvRow(['pending', forum.pending]))
    lines.push(csvRow(['date', 'conversions', 'points', 'credits']))
    for (const day of forum.daily) {
      lines.push(csvRow([day.date, day.conversions, day.points, day.credits]))
    }
  } else {
    lines.push(csvRow(['status', 'unavailable']))
  }

  return `\uFEFF${lines.join('\n')}`
}
