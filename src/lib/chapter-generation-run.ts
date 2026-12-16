import type { SupabaseClient } from '@supabase/supabase-js'
import { chapterTextWithinLimit, MAX_CHAPTER_LENGTH } from './chapter-limits'
import { GenerationMessage } from './chapter-stream'
import { generationCancelled, watchGenerationCancellation } from './generation-cancellation'
import type { generationDiagnostics } from './generation-diagnostics'
import { finalizeGenerationPromptScope } from './record-generation-prompt'
import { recordCircuitSuccess, recordCircuitFailure, isProviderFailure } from './ai-throttle'

function databaseProse(text: string) {
  return text.replaceAll('\0', '\ufffd').toWellFormed()
}

const checkpointInterval = 2000

export function chapterGenerationRun({
  admin, requestId, baseSignal, diagnostics, cancellable, existingLength, supplementalInstruction,
}: {
  admin: SupabaseClient
  requestId: string
  baseSignal: AbortSignal
  diagnostics: ReturnType<typeof generationDiagnostics>
  cancellable: boolean
  existingLength: number
  supplementalInstruction?: string
}) {
  const watcher = cancellable ? watchGenerationCancellation(admin, requestId, baseSignal, diagnostics.cancelObserved) : null
  const signal = watcher?.signal ?? baseSignal
  let hasProse = false
  let whitespace = ''
  let output = ''
  let characters = 0
  let releaseSlot: (() => void) | undefined
  let settlement: Promise<boolean> | undefined
  let circuitRecorded = false
  let checkpointLength = 0
  let checkpointTimer: ReturnType<typeof setTimeout> | undefined
  let checkpointWrite: Promise<void> | undefined
  let settling = false

  const queueCheckpoint = () => {
    if (!watcher || settling || checkpointWrite || checkpointTimer || output.length <= checkpointLength) return
    checkpointTimer = setTimeout(() => {
      checkpointTimer = undefined
      const snapshot = output
      checkpointWrite = Promise.resolve().then(() => admin.rpc('checkpoint_generation_output', {
        p_request_id: requestId, p_output: databaseProse(snapshot),
      }).abortSignal(AbortSignal.timeout(3000))).then(({ error }) => {
        if (error) throw error
        checkpointLength = snapshot.length
      }).catch(() => {
        console.warn('[generation.output.checkpoint_failed]', { requestId })
      }).finally(() => {
        checkpointWrite = undefined
        queueCheckpoint()
      })
    }, checkpointInterval)
  }

  const settle = (reason: string) => settlement ??= (async () => {
    settling = true
    clearTimeout(checkpointTimer)
    releaseSlot?.()
    try {
      await checkpointWrite
      if (hasProse && supplementalInstruction) {
        await finalizeGenerationPromptScope(admin, requestId, existingLength + characters)
      }
      if (watcher) {
        const requestedAt = await diagnostics.settleCancellable(admin, reason, output ? databaseProse(output) : undefined)
        if (requestedAt) watcher.cancel(requestedAt)
      } else {
        await diagnostics.settle(admin, hasProse, reason)
      }
      return Boolean(watcher?.cancelled)
    } finally {
      watcher?.close()
      await diagnostics.flush()
    }
  })()

  return {
    signal,
    get characters() { return characters },
    get hasProse() { return hasProse },
    get cancelled() { return Boolean(watcher?.cancelled) },
    setSlot(release: () => void) { releaseSlot = release },
    async beforeModel() {
      signal.throwIfAborted()
      await watcher?.beforeModel()
    },
    async acceptProse(delta: string) {
      signal.throwIfAborted()
      const accepted = chapterTextWithinLimit(delta, MAX_CHAPTER_LENGTH - existingLength - characters)
      const truncated = accepted.length < delta.length
      let text = accepted
      if (!hasProse && accepted.trim()) {
        text = whitespace + accepted
        if (watcher) {
          await watcher.confirmProse(databaseProse(text))
          checkpointLength = text.length
        } else {
          void Promise.resolve(admin.rpc('mark_generation_output', { p_request_id: requestId }))
            .then(({ error }) => { if (error) throw error })
            .catch(() => console.error('[credits.output-marker.failed]', { requestId }))
        }
        hasProse = true
        diagnostics.firstProse()
        whitespace = ''
      } else if (!hasProse) {
        whitespace += accepted
        text = ''
      }
      if (watcher) {
        output += text
        queueCheckpoint()
      }
      characters += accepted.length
      return { text, truncated }
    },
    replaceProse(nextText: string) {
      signal.throwIfAborted()
      const accepted = chapterTextWithinLimit(nextText, MAX_CHAPTER_LENGTH - existingLength)
      if (!accepted.trim()) return
      hasProse = true
      whitespace = ''
      characters = accepted.length
      if (watcher) {
        output = accepted
        checkpointLength = 0
        queueCheckpoint()
      }
    },
    recordStreamSuccess() {
      if (circuitRecorded) return
      circuitRecorded = true
      recordCircuitSuccess()
    },
    recordStreamFailure(error: unknown) {
      if (circuitRecorded) return
      circuitRecorded = true
      if (isProviderFailure(error)) recordCircuitFailure()
    },
    settle,
    async reject(reason: string, status: number, extra?: Parameters<typeof diagnostics.reject>[2]) {
      if (await settle(reason)) return diagnostics.reject(generationCancelled, 409)
      return diagnostics.reject(reason, status, extra)
    },
  }
}

export function generationInterruption(error: unknown, request: Request, deadline: AbortSignal): [string, number] {
  if (error instanceof GenerationMessage) return [error.message, error.message === generationCancelled ? 409 : 503]
  if (request.signal.aborted) return ['GENERATION_CONNECTION_INTERRUPTED', 408]
  if (deadline.aborted) return ['GENERATION_TIMEOUT', 408]
  return ['GENERATION_CONNECTION_INTERRUPTED', 500]
}
