import { findUniqueSelectedSpan, replaceSourceSpan, type SourceSpan } from '@/lib/selection-rewrite'
import { MAX_CHAPTER_LENGTH } from '@/lib/chapter-limits'
import { proseParagraphSpans } from '@/lib/prose-paragraphs'

export type RefinePatch = { old: string; replacement: string; start?: number; end?: number }
export type DraftPatch = SourceSpan & { ruleId: string; expected: string; replacement: string }
export type DraftPatchSource = { id: string; version: number; content: string }

export function polishPreview(source: DraftPatchSource | null, candidate?: { original: string; replacement: string }) {
  if (!source || !candidate || source.content !== candidate.original || !source.content.trim() ||
    !candidate.replacement.trim() || candidate.replacement === source.content || candidate.replacement.length > MAX_CHAPTER_LENGTH) return null
  return { source, patch: {
    ruleId: 'adopt-polish', start: 0, end: source.content.length, expected: source.content, replacement: candidate.replacement,
  } }
}

export function applyDraftPatches(current: DraftPatchSource, source: DraftPatchSource, patches: readonly DraftPatch[]): string {
  if (current.id !== source.id || current.version !== source.version || current.content !== source.content) throw new Error('STALE_DRAFT_PATCH')
  const ordered = [...patches].sort((a, b) => a.start - b.start)
  let previousEnd = 0
  for (const patch of ordered) {
    if (!patch.ruleId || typeof patch.replacement !== 'string' || !Number.isInteger(patch.start) || !Number.isInteger(patch.end) ||
      patch.start < 0 || patch.end <= patch.start || patch.end > source.content.length ||
      source.content.slice(patch.start, patch.end) !== patch.expected) throw new Error('STALE_DRAFT_PATCH')
    if (patch.start < previousEnd) throw new Error('OVERLAPPING_DRAFT_PATCH')
    previousEnd = patch.end
  }
  let content = current.content
  for (const patch of ordered.reverse()) content = replaceSourceSpan(content, patch, patch.replacement)
  return content
}

// Use the reviewer's blank-line paragraph numbering, preserving raw source offsets.
export function refineParagraphSpan(source: string, paragraph: number, last = paragraph): SourceSpan | null {
  if (!Number.isInteger(paragraph) || paragraph < 1) return null
  const spans = proseParagraphSpans(source)
  const first = spans[paragraph - 1]
  const final = spans[last - 1]
  if (!first || !final || last < paragraph) return null
  const span = { start: first.start, end: final.end }
  const chunk = source.slice(span.start, span.end)
  const start = span.start + chunk.length - chunk.trimStart().length
  return { start, end: span.start + chunk.trimEnd().length }
}

function uniqueSpan(source: string, old: string): SourceSpan | null {
  if (!old.trim()) return null
  const start = source.indexOf(old)
  if (start >= 0) {
    // Count overlapping occurrences too; split() does not.
    return source.indexOf(old, start + 1) < 0 ? { start, end: start + old.length } : null
  }
  // Whitespace can change when the model copies text. Never guess words or punctuation.
  return findUniqueSelectedSpan(source, old)
}

export function resolveRefinePatch(source: string, fix: RefinePatch, paragraph?: number, last?: number): RefinePatch | null {
  const scope = paragraph === undefined ? { start: 0, end: source.length } : refineParagraphSpan(source, paragraph, last)
  if (!scope) return null
  const span = uniqueSpan(source.slice(scope.start, scope.end), fix.old)
  if (!span) return null
  const start = scope.start + span.start
  const end = scope.start + span.end
  return { old: source.slice(start, end), replacement: fix.replacement, start, end }
}

export function refineChangeLength(fix: RefinePatch): number {
  let start = 0
  while (start < fix.old.length && start < fix.replacement.length && fix.old[start] === fix.replacement[start]) start++
  let end = fix.old.length
  let replacementEnd = fix.replacement.length
  while (end > start && replacementEnd > start && fix.old[end - 1] === fix.replacement[replacementEnd - 1]) { end--; replacementEnd-- }
  return end - start
}

export function applyRefinePatch(source: string, fix: RefinePatch): string {
  if (typeof fix.old !== 'string' || !fix.old || typeof fix.replacement !== 'string') throw new Error('TARGET_NOT_UNIQUE')
  let span: SourceSpan | null
  if (fix.start !== undefined || fix.end !== undefined) {
    if (!Number.isInteger(fix.start) || !Number.isInteger(fix.end) || fix.start! < 0 || fix.end! > source.length ||
      fix.start! >= fix.end! || source.slice(fix.start, fix.end) !== fix.old) throw new Error('TARGET_NOT_UNIQUE')
    span = { start: fix.start!, end: fix.end! }
  } else {
    // Compatibility with responses from an older deployment.
    span = uniqueSpan(source, fix.old)
    if (!span || source.slice(span.start, span.end) !== fix.old) throw new Error('TARGET_NOT_UNIQUE')
  }
  // String.replace interprets $&, $`, and $' inside model output as substitutions.
  return replaceSourceSpan(source, span, fix.replacement)
}
