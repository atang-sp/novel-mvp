export const browserGenerationEvents = ['browser_finished', 'browser_error', 'browser_disconnected', 'browser_stopped', 'browser_left'] as const
export type BrowserGenerationEvent = typeof browserGenerationEvents[number]

export type StoryGenerationStatus = {
  active: { id: string; kind: 'chapter' | 'batch'; status: 'reserved' | 'running' | 'refund_pending'; startedAt: string } | null
  attempt: { id: string; status: 'reserved' | 'running' | 'refund_pending' | 'succeeded' | 'failed' | 'refunded' } | null
}
