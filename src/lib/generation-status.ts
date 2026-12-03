export const browserGenerationEvents = ['browser_finished', 'browser_error', 'browser_disconnected', 'browser_stopped', 'browser_left'] as const
export type BrowserGenerationEvent = typeof browserGenerationEvents[number]

export type GenerationLedgerStatus = 'reserved' | 'running' | 'refund_pending' | 'succeeded' | 'failed' | 'refunded'
export type CancellationResult = 'requested' | 'cancelled' | 'already_settled'
export type GenerationCancellation = { requestId: string; result: CancellationResult; ledgerStatus: GenerationLedgerStatus | null }

export type StoryGenerationStatus = {
  active: { id: string; kind: 'chapter' | 'batch'; status: 'reserved' | 'running' | 'refund_pending'; startedAt: string; canCancel: boolean; cancelRequested: boolean } | null
  attempt: { id: string; status: GenerationLedgerStatus | null; cancellation: CancellationResult | null } | null
}
