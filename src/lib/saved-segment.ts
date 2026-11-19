export const savedSegmentErrorCodes = [
  'SOURCE_CHANGED', 'REVIEW_REQUIRED', 'CONTINUITY_CONTEXT_PENDING',
  'MEMORY_UPDATE_IN_PROGRESS', 'VERSION_ARCHIVE_UNAVAILABLE', 'SAVE_PERMISSION_DENIED', 'INVALID_SEGMENT', 'INVALID_SUGGESTION_PATCH', 'SAVE_WRITE_FAILED',
] as const

export type SavedSegmentErrorCode = typeof savedSegmentErrorCodes[number]

export function savedSegmentFailure(error: { code?: string; message?: string } | null): SavedSegmentErrorCode {
  const message = error?.message?.toLowerCase() || ''
  if (message === 'chapter changed') return 'SOURCE_CHANGED'
  if (message === 'review required') return 'REVIEW_REQUIRED'
  if (message === 'previous memory snapshot missing') return 'CONTINUITY_CONTEXT_PENDING'
  if (message === 'memory update in progress') return 'MEMORY_UPDATE_IN_PROGRESS'
  if (error?.code === '42501' || error?.code === '28000') return 'SAVE_PERMISSION_DENIED'
  if (error?.code === '22023') return 'INVALID_SEGMENT'
  return 'SAVE_WRITE_FAILED'
}
