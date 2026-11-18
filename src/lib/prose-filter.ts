import { PROSE_RULES, type ProseRuleCategory } from './prose-rules'
import { inspectProseDates } from './prose-dates'
import { normalizeProseNewlines, proseParagraphSpans } from './prose-paragraphs'
import type { DraftPatch } from './refine-patch'

export type ProseLocale = 'zh' | 'zh-TW' | 'en' | 'ja'

export interface ProseMatch {
  patch: DraftPatch
  kind: ProseRuleCategory | 'duplicate' | 'date'
  paragraph: number
  description: string
}

export function filterProse(text: string, locale: ProseLocale = 'zh', priorContent = '') {
  const spans = proseParagraphSpans(text)
  const matches: ProseMatch[] = []
  const priorParagraphs = new Set(proseParagraphSpans(priorContent).map(span =>
    normalizeProseNewlines(priorContent.slice(span.start, span.end)).trim()))
  const seen = new Set<string>()
  const activeRules = PROSE_RULES.filter(rule => rule.locales.includes(locale))
  for (const [index, span] of spans.entries()) {
    const paragraph = index + 1
    const raw = text.slice(span.start, span.end)
    const trimmed = raw.trim()
    const normalized = normalizeProseNewlines(trimmed)
    if (seen.has(normalized) || (normalized.length >= 45 && priorParagraphs.has(normalized))) {
      const start = span.start + raw.indexOf(trimmed)
      matches.push({ kind: 'duplicate', paragraph, description: '检查这处重复是否符合叙事意图。',
        patch: { ruleId: 'duplicate-paragraph', start, end: start + trimmed.length, expected: trimmed, replacement: trimmed } })
    }
    seen.add(normalized)
    let previousLine = ''
    for (const line of raw.matchAll(/[^\r\n]+/g)) {
      const expected = line[0].trim()
      if (expected && expected === previousLine) {
        const start = span.start + line.index + line[0].indexOf(expected)
        matches.push({ kind: 'duplicate', paragraph, description: '检查同一段内重复的文字。',
          patch: { ruleId: 'duplicate-line', start, end: start + expected.length, expected, replacement: expected } })
      }
      previousLine = expected
    }
    for (const rule of activeRules) {
      for (const match of raw.matchAll(rule.pattern)) {
        const expected = match[0]
        const start = span.start + match.index
        const replacement = rule.replacement == null || rule.replacement === '' ? expected
          : rule.replacement === '$1' ? match[1] : rule.replacement
        matches.push({ kind: rule.category, paragraph, description: rule.description,
          patch: { ruleId: rule.id, start, end: start + expected.length, expected, replacement } })
      }
    }
  }
  for (const { code, detail, evidence, start, end } of inspectProseDates(text, priorContent)) {
    const index = spans.findIndex(span => start >= span.start && end <= span.end)
    if (index >= 0) matches.push({ kind: 'date', paragraph: index + 1, description: detail,
      patch: { ruleId: code, start, end, expected: evidence, replacement: evidence } })
  }
  return {
    filtered: text,
    matches: matches.sort((a, b) => a.patch.start - b.patch.start),
    stats: { errors: 0, warnings: matches.length, autoFixed: 0 },
  }
}

const DEDUP_PREFIX_MIN = 200
const paragraphBreak = /(?:\r\n|\r(?!\n)|\n)[ \t]*(?:\r\n|\r(?!\n)|\n)/
const trailingParagraphBreak = new RegExp(paragraphBreak.source + '[ \t]*$')
const leadingParagraphBreak = new RegExp('^[ \t]*' + paragraphBreak.source)

export function continuationEchoPatch(source: string, generatedStart: number, existing: string): DraftPatch | null {
  if (existing.length < DEDUP_PREFIX_MIN || !source.startsWith(existing, generatedStart)) return null
  const end = generatedStart + existing.length
  const tail = source.slice(end)
  if (!tail.trim() || tail.startsWith(existing) || tail.trimStart().startsWith(existing) ||
    (!leadingParagraphBreak.test(tail) && !trailingParagraphBreak.test(existing))) return null
  return { ruleId: 'continuation-exact-echo', start: generatedStart, end, expected: existing, replacement: '' }
}

export function deduplicateContinuation(existing: string, generated: string): string {
  const echo = continuationEchoPatch(existing + generated, existing.length, existing)
  return echo ? generated.slice(echo.expected.length) : generated
}
