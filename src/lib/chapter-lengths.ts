import { MAX_CHAPTER_LENGTH } from './chapter-limits'

export const chapterLengths = {
  initial: { label: '长章', range: '4000–5000 字', min: 4000, max: 5000, tokens: 12288 },
  serial: { label: '连载章', range: '3000–4000 字', min: 3000, max: 4000, tokens: 10240 },
  standard: { label: '常规章', range: '1200–2000 字', min: 1200, max: 2000, tokens: 6144 },
  short: { label: '短段', range: '600–900 字', min: 600, max: 900, tokens: 2048 },
} as const
export type ChapterLength = keyof typeof chapterLengths

// OpenAI-compatible reasoning models share maxOutputTokens across thinking and visible text.
export const LOW_REASONING_TOKEN_RESERVE = 4096

/** Thinking and prose share this ceiling. Extra headroom does not guarantee visible text. */
export function outputTokenBudget(proseTokens: number, reasoning: 'off' | 'low' = 'off'): number {
  return reasoning === 'low' ? proseTokens + LOW_REASONING_TOKEN_RESERVE : proseTokens
}

export function stageLengthTarget(length: ChapterLength, remainingStages: number, existingLength: number, direction = '') {
  const tier = chapterLengths[length]
  const chapter = direction ? requestedLength(direction, tier) : tier
  const min = Math.max(80, Math.round((chapter.min - existingLength) / remainingStages))
  const max = Math.max(min, 120, Math.round((chapter.max - existingLength) / remainingStages))
  const tokens = Math.min(tier.tokens, Math.max(512, Math.ceil(max * 2.6)))
  return { range: min === max ? String(max) : `${min}–${max}`, tokens }
}

// Only infer an explicit writing target. Numbers in dialogue, dates and prior prose are not budgets.
export function requestedLength(direction: string, fallback: { min: number; max: number } = chapterLengths.initial) {
  const matches = [...direction.matchAll(/(?:^|[，。；、,;\s]|写|寫|新增|字数|字數|篇幅|控制在|约|約|write|about|length)\s*[:：]?\s*(\d{2,5})(?:\s*[-–~至到]\s*(\d{2,5}))?\s*(?:文字|字|characters?)/gi)]
  const last = matches.at(-1)
  if (!last) return fallback
  const min = Number(last[1]), max = Number(last[2] || last[1])
  return min > 0 && min <= max ? { min, max } : fallback
}

/** Compute a beat-driven prose target bounded within [0.8 * min, 0.9 * max] of the selected tier. */
export function effectiveProseTarget(
  length: ChapterLength,
  options?: { beatCount?: number; hasDisciplineSpec?: boolean },
): number {
  const tier = chapterLengths[length]
  const defaultTarget = Math.round(tier.max * 0.9)
  const beatCount = options?.beatCount ?? 0
  if (beatCount <= 0) return defaultTarget
  const beatDriven = beatCount * 850 + (options?.hasDisciplineSpec ? 1200 : 0)
  const floor = Math.round(tier.min * 0.8)
  return Math.max(floor, Math.min(defaultTarget, beatDriven))
}

export function generationTarget(direction: string, existing: number, locale: string, length: ChapterLength = 'initial') {
  const tier = chapterLengths[length]
  const target = requestedLength(direction, tier)
  const remaining = Math.max(0, MAX_CHAPTER_LENGTH - existing)
  // Keep space for a paragraph break and natural sentence completion near the hard limit.
  const max = Math.min(target.max, Math.max(1, Math.floor(remaining * 0.9)))
  const min = Math.min(target.min, max)
  const unit = locale === 'en' ? 'characters' : locale === 'ja' ? '文字' : '字'
  const range = (min === max ? String(max) : `${min}–${max}`) + ' ' + unit
  const explicit = target !== tier
  const tokens = explicit || max !== target.max
    ? Math.min(32768, Math.max(1024, Math.ceil(max * 2.6)))
    : tier.tokens
  return { range, tokens, useDefaultLength: !explicit && max === target.max, remaining, nearLimit: remaining < Math.ceil(chapterLengths.initial.max / 0.9) }
}
