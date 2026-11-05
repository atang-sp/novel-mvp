export type CreditPhase = 'reserved' | 'settled'

import { createClient } from '@/utils/supabase/client'

export function notifyCredits(phase: CreditPhase) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('credits-changed', { detail: { phase } }))
}

export function watchBatchCredits(batchId: string) {
  if (typeof window === 'undefined') return
  const supabase = createClient()
  let attempts = 0
  const check = async () => {
    attempts += 1
    try {
      const { data } = await supabase.from('generation_requests').select('status').eq('batch_id', batchId)
      if (data?.length === 3 && data.every((item: { status: string }) => ['succeeded', 'failed', 'refunded'].includes(item.status))) {
        window.clearInterval(timer)
        notifyCredits('settled')
      } else if (attempts >= 120) window.clearInterval(timer)
    } catch {
      if (attempts >= 120) window.clearInterval(timer)
    }
  }
  const timer = window.setInterval(() => { void check() }, 3000)
  void check()
}
