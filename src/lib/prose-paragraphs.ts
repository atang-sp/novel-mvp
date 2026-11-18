import type { SourceSpan } from './selection-rewrite'

export function normalizeProseNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

export function proseParagraphSpans(source: string): SourceSpan[] {
  const spans: SourceSpan[] = []
  let start = 0
  // Match CRLF as one newline and keep the offsets in the original source.
  for (const match of source.matchAll(/(?:\r\n|\r(?!\n)|\n)[ \t]*(?:\r\n|\r(?!\n)|\n)|$/g)) {
    if (source.slice(start, match.index).trim()) spans.push({ start, end: match.index })
    start = match.index + match[0].length
  }
  return spans
}

export function proseMarkdownParagraphs(source: string): string[] {
  return proseParagraphSpans(source).map(({ start, end }) => normalizeProseNewlines(source.slice(start, end)))
}
