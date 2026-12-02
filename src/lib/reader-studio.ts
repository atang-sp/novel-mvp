export type PrimaryStudioAction =
  | 'stop'
  | 'retrySave'
  | 'resumeStage'
  | 'continueChapter'
  | 'reviewChapter'
  | 'completeChapter'
  | 'startChapter'

export function selectPrimaryStudioAction(state: {
  isGenerating: boolean
  hasDraft: boolean
  hasDraftProse: boolean
  hasSaveError: boolean
  syncChoiceRequired: boolean
  isStaged: boolean
  hasContinuationInput: boolean
  needsRevision: boolean
  reviewComplete: boolean
  saveReviewReady: boolean
}): PrimaryStudioAction {
  if (state.isGenerating) return 'stop'
  if (state.hasDraft && (state.hasSaveError || state.syncChoiceRequired)) return 'retrySave'
  if (state.hasDraft && state.isStaged) return 'resumeStage'
  if (state.hasDraft && state.hasDraftProse) {
    if (state.hasContinuationInput) return 'continueChapter'
    if (state.reviewComplete && state.needsRevision && !state.saveReviewReady) return 'reviewChapter'
    return 'completeChapter'
  }
  if (state.hasDraft) return 'continueChapter'
  return 'startChapter'
}
