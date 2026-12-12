export const chapterLengths = {
  initial: { label: '长章', range: '4000–5000 字', min: 4000, max: 5000, tokens: 12288 },
} as const
export type ChapterLength = keyof typeof chapterLengths

export const continuationLengths = {
  short:    { label: '短续写', range: '200–400 字',  min: 200,  max: 400,  tokens: 1024 },
  standard: { label: '标准续写', range: '600–1000 字', min: 600,  max: 1000, tokens: 2560 },
  long:     { label: '长续写', range: '1500–2500 字', min: 1500, max: 2500, tokens: 6400 },
} as const
export type ContinuationLength = keyof typeof continuationLengths
export const DEFAULT_CONTINUATION_LENGTH: ContinuationLength = 'standard'

// OpenAI-compatible reasoning models share maxOutputTokens across thinking and visible text.
export const LOW_REASONING_TOKEN_RESERVE = 4096

/** Reserves thinking headroom so low-effort reasoning cannot exhaust prose output tokens. */
export function outputTokenBudget(proseTokens: number, reasoning: 'off' | 'low' = 'off'): number {
  return reasoning === 'low' ? proseTokens + LOW_REASONING_TOKEN_RESERVE : proseTokens
}

export function stageLengthTarget(length: ChapterLength, remainingStages: number, existingLength: number) {
  const chapter = chapterLengths[length]
  const min = Math.max(80, Math.round((chapter.min - existingLength) / remainingStages))
  const max = Math.max(min, 120, Math.round((chapter.max - existingLength) / remainingStages))
  const tokens = Math.min(chapter.tokens, Math.max(512, Math.ceil(max * 2.6)))
  return { range: min === max ? String(max) : `${min}–${max}`, tokens }
}

export function continuationLengthTarget(length: ContinuationLength) {
  const config = continuationLengths[length]
  return { range: `${config.min}–${config.max}`, tokens: config.tokens, min: config.min, max: config.max }
}
