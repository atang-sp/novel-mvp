import type { SupabaseClient } from '@supabase/supabase-js'
import { GenerationMessage } from './chapter-stream'

export const generationCancelled = 'GENERATION_CANCELLED'

export function watchGenerationCancellation(
  admin: SupabaseClient,
  requestId: string,
  baseSignal: AbortSignal,
  observed: (requestedAt: string, observedAt: number) => void,
) {
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, baseSignal])
  const closed = new AbortController()
  let checkInFlight: Promise<boolean> | undefined

  const cancel = (requestedAt: string) => {
    if (controller.signal.aborted) return
    const observedAt = Date.now()
    controller.abort(new GenerationMessage(generationCancelled))
    observed(requestedAt, observedAt)
  }

  const check = () => checkInFlight ??= (async () => {
    const timeout = AbortSignal.any([closed.signal, AbortSignal.timeout(900)])
    try {
      const { data, error } = await admin.rpc('read_generation_cancellation', { p_request_id: requestId }).abortSignal(timeout)
      if (error || timeout.aborted) return false
      if (typeof data === 'string') cancel(data)
      return true
    } catch {
      return false
    }
  })().finally(() => { checkInFlight = undefined })

  const timer = setInterval(() => {
    if (!signal.aborted) void check()
  }, 1000)
  timer.unref()

  return {
    signal,
    get cancelled() { return controller.signal.aborted },
    cancel,
    close() {
      clearInterval(timer)
      closed.abort()
    },
    async beforeModel() {
      signal.throwIfAborted()
      const checked = await check()
      signal.throwIfAborted()
      if (!checked) throw new GenerationMessage('GENERATION_STATUS_UNAVAILABLE')
    },
    async confirmProse(output: string) {
      signal.throwIfAborted()
      const { data, error } = await admin.rpc('confirm_generation_prose', { p_request_id: requestId, p_output: output })
        .abortSignal(AbortSignal.timeout(3000))
      if (error) throw new GenerationMessage('GENERATION_STATUS_UNAVAILABLE')
      if (typeof data?.cancelRequestedAt === 'string') {
        cancel(data.cancelRequestedAt)
        signal.throwIfAborted()
      }
      if (data?.confirmed !== true) throw new GenerationMessage('GENERATION_STATUS_UNAVAILABLE')
    },
  }
}
