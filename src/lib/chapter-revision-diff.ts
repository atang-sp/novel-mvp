import { diffArrays } from 'diff'
import { normalizeProseNewlines, proseMarkdownParagraphs, proseParagraphSpans } from '@/lib/prose-paragraphs'
import { refineParagraphSpan, resolveRefinePatch } from '@/lib/refine-patch'

export type RevisionChange = {
  before: string[]
  after: string[]
  beforeStart: number
  afterStart: number
  previous?: string
  next?: string
}

function uniqueParagraphPositions(paragraphs: string[]) {
  const positions = new Map<string, number>()
  paragraphs.forEach((paragraph, index) => positions.set(paragraph, positions.has(paragraph) ? -1 : index))
  return positions
}

function changesAroundSharedParagraphs(before: string[], after: string[]): RevisionChange[] {
  const oldPositions = uniqueParagraphPositions(before)
  const newPositions = uniqueParagraphPositions(after)
  const shared: { before: number; after: number; previous: number }[] = []
  const tails: number[] = []
  // Keep the longest set of unique matches in order when the exact diff exceeds its budget.
  for (const [paragraph, old] of oldPositions) {
    const next = newPositions.get(paragraph)
    if (old < 0 || next === undefined || next < 0) continue
    let low = 0
    let high = tails.length
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if (shared[tails[middle]].after < next) low = middle + 1
      else high = middle
    }
    shared.push({ before: old, after: next, previous: low > 0 ? tails[low - 1] : -1 })
    tails[low] = shared.length - 1
  }
  const anchors = [{ before: before.length, after: after.length }]
  for (let match = tails.at(-1) ?? -1; match >= 0; match = shared[match].previous) anchors.push(shared[match])
  let oldStart = 0
  let newStart = 0
  const changes: RevisionChange[] = []
  for (const match of anchors.reverse()) {
    const old = before.slice(oldStart, match.before)
    const next = after.slice(newStart, match.after)
    if (old.length !== next.length || old.some((paragraph, index) => paragraph !== next[index])) {
      changes.push({
        before: old, after: next, beforeStart: oldStart + 1, afterStart: newStart + 1,
        previous: after[newStart - 1], next: after[match.after],
      })
    }
    oldStart = match.before + 1
    newStart = match.after + 1
  }
  return changes
}

export function chapterRevisionChanges(original: string, revised: string): RevisionChange[] {
  // The reader and reviewer agree on paragraphs separated by blank lines.
  const before = proseMarkdownParagraphs(original)
  const after = proseMarkdownParagraphs(revised)
  const changes = diffArrays(before, after, { maxEditLength: 1000, timeout: 50 })
  if (!changes) return changesAroundSharedParagraphs(before, after)
  const result: RevisionChange[] = []
  let beforeIndex = 0
  let afterIndex = 0
  let current: RevisionChange | undefined
  for (const part of changes) {
    if (!part.removed && !part.added) {
      if (current) current.next = part.value[0]
      current = undefined
    } else {
      if (!current) {
        current = { before: [], after: [], beforeStart: beforeIndex + 1, afterStart: afterIndex + 1, previous: after[afterIndex - 1] }
        result.push(current)
      }
      if (part.removed) current.before.push(...part.value)
      else current.after.push(...part.value)
    }
    if (!part.added) beforeIndex += part.value.length
    if (!part.removed) afterIndex += part.value.length
  }
  return result
}

export function revisionEvidenceParagraph(content: string, quote?: string, paragraph?: number): number | undefined {
  if (!quote?.trim()) return undefined
  if (paragraph !== undefined) {
    const span = refineParagraphSpan(content, paragraph)
    if (!span) return undefined
    const text = normalizeProseNewlines(content.slice(span.start, span.end))
    return text.includes(normalizeProseNewlines(quote)) ||
      resolveRefinePatch(content, { old: quote, replacement: '' }, paragraph) ? paragraph : undefined
  }
  const anchor = resolveRefinePatch(content, { old: quote, replacement: '' })
  if (anchor?.start === undefined || anchor.end === undefined) return undefined
  const { start, end } = anchor
  const index = proseParagraphSpans(content).findIndex(span => span.start <= start && span.end >= end)
  return index < 0 ? undefined : index + 1
}

export function continuityRepairParagraph(content: string, issue: { issueCode?: string; evidence?: string }): number | undefined {
  if (['OVERDUE_PROMISE', 'LOCAL_ARC_OPEN', 'REPEATED_PARAGRAPH'].includes(issue.issueCode ?? '')) return
  return revisionEvidenceParagraph(content, issue.evidence)
}
