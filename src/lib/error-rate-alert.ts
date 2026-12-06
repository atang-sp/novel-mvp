import { getSupabaseAdmin } from '@/lib/supabase-admin'

const WINDOW_MINUTES = Number(process.env.ALERT_WINDOW_MINUTES) || 5
const CODE_THRESHOLD = Number(process.env.ALERT_CODE_THRESHOLD) || 10
const TOTAL_THRESHOLD = Number(process.env.ALERT_TOTAL_THRESHOLD) || 50
const DEDUP_MINUTES = Number(process.env.ALERT_DEDUP_MINUTES) || 15

export interface AlertRow {
  alert_type: string
  error_code: string | null
  source: string | null
  hit_count: number
  sample_request_id: string | null
  sample_story_id: string | null
}

/**
 * Checks error rate thresholds and persists any new alerts.
 * Designed to be called from the memory worker on each invocation (~1/min).
 * Never throws: failures are logged and swallowed.
 */
export async function checkAndRecordAlerts(): Promise<number> {
  try {
    const admin = getSupabaseAdmin()
    const { data, error } = await admin.rpc('check_error_rate_thresholds', {
      p_window_minutes: WINDOW_MINUTES,
      p_code_threshold: CODE_THRESHOLD,
      p_total_threshold: TOTAL_THRESHOLD,
      p_dedup_minutes: DEDUP_MINUTES,
    }).abortSignal(AbortSignal.timeout(5000))

    if (error || !Array.isArray(data) || data.length === 0) return 0

    const alerts = data as AlertRow[]
    for (const alert of alerts) {
      console.error('[app.alert]', {
        type: alert.alert_type,
        errorCode: alert.error_code,
        source: alert.source,
        hitCount: alert.hit_count,
        sampleRequestId: alert.sample_request_id,
      })
      await admin.from('app_alerts').insert({
        alert_type: alert.alert_type,
        error_code: alert.error_code,
        source: alert.source,
        hit_count: alert.hit_count,
        window_minutes: WINDOW_MINUTES,
        threshold: alert.alert_type === 'error_volume_spike' ? TOTAL_THRESHOLD : CODE_THRESHOLD,
        sample_request_id: alert.sample_request_id,
        sample_story_id: alert.sample_story_id,
      }).abortSignal(AbortSignal.timeout(2000))
    }
    return alerts.length
  } catch (err) {
    console.warn('[app.alert.check_failed]', err instanceof Error ? err.message : 'unknown')
    return 0
  }
}
