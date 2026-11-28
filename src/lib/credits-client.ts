export type CreditPhase = 'reserved' | 'settled'

import { createClient } from '@/utils/supabase/client'

export function notifyCredits(phase: CreditPhase) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('credits-changed', { detail: { phase } }))
}

const watchedBatches = new Set<string>()

export function watchBatchCredits(batchId: string) {
  if (typeof window === 'undefined' || watchedBatches.has(batchId)) return
  const supabase = createClient()
  watchedBatches.add(batchId)
  let attempts = 0
  const check = async () => {
    attempts += 1
    let settled = false
    try {
      const { data } = await supabase.from('generation_requests').select('status').eq('batch_id', batchId)
        .abortSignal(AbortSignal.timeout(8000))
      settled = data?.length === 3 && data.every((item: { status: string }) => ['succeeded', 'failed', 'refunded'].includes(item.status))
    } catch { /* Keep watching after a temporary read failure. */ }
    if (settled || attempts >= 120) {
      watchedBatches.delete(batchId)
      if (settled) notifyCredits('settled')
    } else {
      window.setTimeout(() => void check(), 3000)
    }
  }
  void check()
}
