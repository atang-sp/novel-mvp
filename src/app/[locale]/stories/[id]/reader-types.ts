import type { DraftPatch, DraftPatchSource } from '@/lib/refine-patch'
import type { DraftVersion } from '@/lib/draft-sync'
import type { InstructionState } from '@/lib/chapter-instructions'
import type { SourceSpan } from '@/lib/selection-rewrite'
import type { ParagraphComparison } from './ParagraphRevisionPanel'
import type { ParagraphComment, EvalResult } from '@/lib/eval-judge'
import type { ParagraphAssessment } from '@/lib/paragraph-review'
import type { ConflictDraftInfo } from '@/lib/draft-conflict'
import type { CloudDraft, ChapterSplitInput } from './actions'
import type { partitionChapter } from '@/lib/chapter-boundary'
import type { WritingReference } from '@/lib/generation-writing-context'
import type { DisciplineBeat, DisciplineSpec } from '@/lib/serial-continuity-schema'

export interface Segment {
  id: string
  content: string
  sequence: number
  visibility_version?: number
  review_status?: 'passed' | 'skipped' | 'unverified'
  title?: string
}

export type Draft = DraftVersion & { cleanupPending?: boolean; syncChoiceRequired?: boolean }

export type SplitPreview = {
  source: DraftPatchSource
  input: ChapterSplitInput
  partition: NonNullable<ReturnType<typeof partitionChapter>>
  feedback?: string
  issues?: string[]
  confirmUnreviewed?: boolean
}

export type GachaReservation = { batchId: string; requests: Record<'psychology' | 'action' | 'plot', string> }
export type GachaRun = GachaReservation & { isDefaultInstruction: boolean }
export type RewriteMode = 'pressure' | 'sensory' | 'show' | 'custom'

export type EditSelection = { text: string; source: string; span: SourceSpan | null; segmentId: string | null; draftId: string | null; draftVersion: number; x: number; y: number }

export type RevisionCandidate = { trace?: string; replacement: string; instruction: string; revisionId?: string; restoreVersionId?: string; historicalScore?: number; reviewRepair?: boolean }

export type RewritePreview = RevisionCandidate & {
  selection: EditSelection
  wholeChapter: boolean
  parkedId?: string
  previous?: RevisionCandidate
  review?: EvalResult
  reviewStatus?: 'checking' | 'finished' | 'failed'
  reviewError?: string
}

export type ParkedRevision = RevisionCandidate & { version: 1; id: string; source: string; previous?: RevisionCandidate }

export type DraftPatchUndo = { after: DraftPatchSource; before: Pick<Draft, 'content' | 'prompt' | 'instruction_state'>; echo?: DraftPatch }

export type ParagraphTarget = { id: string; content: string; sequence: number; number: number; draft?: DraftPatchSource; draftContext?: { draftId?: string; chapterInstruction?: string; promptRequestIds?: string[]; instructionState?: InstructionState } }

export type ParagraphCandidate = ParagraphComparison & {
  target: ParagraphTarget
  patch: DraftPatch
  content: string
  instruction: string
  revisionId?: string
  comment?: ParagraphComment
  assessment?: ParagraphAssessment
}

export type DraftCandidate = Pick<Draft, 'content' | 'prompt' | 'instruction_state' | 'prompt_request_ids'> & {
  instruction: string
}

export type CandidateRound = {
  base: Draft
  choices: DraftCandidate[]
  index: number
}

export type ChapterPlanSummary = {
  chapter: number
  objective: string
  beats: string[]
  requiredPayoffs: string[]
  disciplineBeat?: DisciplineBeat
  disciplineSpec?: DisciplineSpec
}
export type ChapterCandidate = { source: DraftPatchSource; content: string; beforeScore?: number; score: number; review?: EvalResult; prompt?: string }

export type MemoryUpdate = {
  sequence: number
  status: 'pending' | 'complete' | 'failed'
  rebuilding?: boolean
  failedSequence?: number
  stuckSequence?: number
  pendingSequence?: number
  jobStatus?: 'queued' | 'retry' | 'running'
  failureCategory?: 'conflict' | 'transient'
  errorSummary?: string
}

export type PendingConflict = {
  local: ConflictDraftInfo
  server: CloudDraft
  pendingLocal: Draft
  restoreFromArchive?: boolean
}

export type ChapterReviewResponse = { result: EvalResult } | { error: string; requestId?: string; reviewPreferencesVersion?: number }

export type PendingChapterReview = { requestId: number; controller: AbortController | null; signal?: AbortSignal; response: Promise<ChapterReviewResponse | null> }

export { type WritingReference, type DraftPatchSource, type DraftPatch, type EvalResult, type ParagraphComment, type ConflictDraftInfo, type InstructionState }
