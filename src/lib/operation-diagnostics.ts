import { recordGenerationDiagnostic } from '@/lib/generation-diagnostics'

export type OperationScope = {
  requestId: string
  storyId: string
  userId: string
}

type EventMeta = {
  code?: string
  outcome?: string
  httpStatus?: number
  elapsedMs?: number
}

/**
 * Lightweight diagnostic timeline for evaluate and refine operations.
 * Reuses the generation_diagnostics table and RPC with new event names.
 */
export function operationDiagnostics(
  scope: OperationScope,
  operation: 'eval' | 'refine',
  startedAt: number,
  input?: { kind: string; characters: number; trace?: string },
) {
  const pending: Promise<unknown>[] = []
  const prefix = operation

  const record = (event: string, meta: EventMeta = {}, observedAt = Date.now()) => {
    pending.push(
      recordGenerationDiagnostic(scope, event, new Date(observedAt).toISOString(), {
        httpStatus: meta.httpStatus,
        code: meta.code,
        outcome: meta.outcome,
        elapsedMs: meta.elapsedMs,
      }),
    )
  }

  record(`${prefix}_started`, { outcome: input ? `${input.kind}:${input.characters}${input.trace ? ':' + input.trace : ''}` : operation }, startedAt)

  return {
    contextLoaded: (elapsed?: number) =>
      record(`${prefix}_context_loaded`, { elapsedMs: elapsed ?? Date.now() - startedAt }),

    requirementsExtracted: () =>
      record(`${prefix}_requirements_extracted`, { elapsedMs: Date.now() - startedAt }),

    modelStarted: () =>
      record(`${prefix}_model_started`, { elapsedMs: Date.now() - startedAt }),

    modelCompleted: (outcome: string) =>
      record(`${prefix}_model_completed`, {
        outcome,
        elapsedMs: Date.now() - startedAt,
      }),

    validated: (outcome: string) =>
      record(`${prefix}_validated`, {
        outcome,
        elapsedMs: Date.now() - startedAt,
      }),

    reviewQuality: (metrics: {
      jsonValid: boolean
      evidenceValid: boolean
      rubricIncomplete: boolean
      scorePending: boolean
      paragraphCommentsTotal: number
      paragraphCommentsKept: number
      paragraphCommentsDropped: number
      highScoreUnverified: number
    }) =>
      record(`${prefix}_review_quality`, {
        // RPC permits 64 characters, alphanumeric plus colon, hyphen and underscore.
        outcome: [
          `j${+metrics.jsonValid}`, `e${+metrics.evidenceValid}`, `r${+metrics.rubricIncomplete}`, `s${+metrics.scorePending}`,
          `k${metrics.paragraphCommentsKept}`, `t${metrics.paragraphCommentsTotal}`,
          `d${metrics.paragraphCommentsDropped}`, `h${metrics.highScoreUnverified}`,
        ].join(':'),
        elapsedMs: Date.now() - startedAt,
      }),

    progress: (first: number | null, last: number | null, queue: number | null, code?: string) =>
      record(`${prefix}_progress`, {
        outcome: `q${queue ?? '-'}:f${first ?? '-'}:l${last ?? '-'}`, code, elapsedMs: Date.now() - startedAt,
      }),

    completed: (code: string, httpStatus?: number) =>
      record(`${prefix}_completed`, {
        code,
        httpStatus,
        elapsedMs: Date.now() - startedAt,
      }),

    flush: async () => { await Promise.all(pending) },
  }
}
