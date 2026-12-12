import { MAX_CHAPTER_LENGTH } from './chapter-limits'

export const chapterLengths = {
  initial: { label: '长章', range: '4000–5000 字', min: 4000, max: 5000, tokens: 12288 },
} as const
export type ChapterLength = keyof typeof chapterLengths

// OpenAI-compatible reasoning models share maxOutputTokens across thinking and visible text.
export const LOW_REASONING_TOKEN_RESERVE = 4096

/** Reserves thinking headroom so low-effort reasoning cannot exhaust prose output tokens. */
export function outputTokenBudget(proseTokens: number, reasoning: 'off' | 'low' = 'off'): number {
  return reasoning === 'low' ? proseTokens + LOW_REASONING_TOKEN_RESERVE : proseTokens
}

export function stageLengthTarget(length: ChapterLength, remainingStages: number, existingLength: number, direction = '') {
  const chapter = direction ? requestedLength(direction) : chapterLengths[length]
  const min = Math.max(80, Math.round((chapter.min - existingLength) / remainingStages))
  const max = Math.max(min, 120, Math.round((chapter.max - existingLength) / remainingStages))
  const tokens = Math.min(chapterLengths[length].tokens, Math.max(512, Math.ceil(max * 2.6)))
  return { range: min === max ? String(max) : `${min}–${max}`, tokens }
}

// Only infer an explicit writing target. Numbers in dialogue, dates and prior prose are not budgets.
function requestedLength(direction: string) {
  const matches = [...direction.matchAll(/(?:^|[，。；、,;\s]|写|寫|新增|字数|字數|篇幅|控制在|约|約|write|about|length)\s*[:：]?\s*(\d{2,5})(?:\s*[-–~至到]\s*(\d{2,5}))?\s*(?:文字|字|characters?)/gi)]
  const last = matches.at(-1)
  if (!last) return chapterLengths.initial
  const min = Number(last[1]), max = Number(last[2] || last[1])
  return min > 0 && min <= max ? { min, max } : chapterLengths.initial
}

export function generationTarget(direction: string, existing: number, locale: string) {
  const target = requestedLength(direction)
  const remaining = Math.max(0, MAX_CHAPTER_LENGTH - existing)
  // Keep space for a paragraph break and natural sentence completion near the hard limit.
  const max = Math.min(target.max, Math.max(1, Math.floor(remaining * 0.9)))
  const min = Math.min(target.min, max)
  const unit = locale === 'en' ? 'characters' : locale === 'ja' ? '文字' : '字'
  const range = (min === max ? String(max) : `${min}–${max}`) + ' ' + unit
  const tokens = max === chapterLengths.initial.max ? chapterLengths.initial.tokens
    : Math.min(32768, Math.max(1024, Math.ceil(max * 2.6)))
  return { range, tokens, useDefaultLength: target === chapterLengths.initial && max === target.max, remaining, nearLimit: remaining < Math.ceil(chapterLengths.initial.max / 0.9) }
}
