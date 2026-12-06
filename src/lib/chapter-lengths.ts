export const chapterLengths = {
  initial: { label: '首发/长章', range: '2500–3500 字', min: 2500, max: 3500, tokens: 8192 },
  standard: { label: '续写/标准', range: '1200–2000 字', min: 1200, max: 2000, tokens: 5120 },
  short: { label: '小步快走', range: '500–800 字', min: 500, max: 800, tokens: 2048 },
} as const
export type ChapterLength = keyof typeof chapterLengths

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
