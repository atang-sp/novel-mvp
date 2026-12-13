import { proseParagraphSpans } from './prose-paragraphs'

// Raw offsets let us reassemble untouched whitespace, including CRLF, exactly.
export function chapterParts(source: string) {
  const spans = proseParagraphSpans(source)
  const parts: { start: number; end: number }[] = []
  let start = 0
  while (start < source.length) {
    const limit = start + 3000
    let end = source.length
    if (end > limit + 600) {
      const paragraph = spans.findLast(span => span.end > start + 1500 && span.end <= limit)
      const sentence = source.slice(start + 1500, limit).search(/[。！？.!?\n](?=[^。！？.!?\n]*$)/)
      end = paragraph?.end ?? (sentence < 0 ? limit : start + 1501 + sentence)
      if (/[\uD800-\uDBFF]/.test(source[end - 1])) end--
    }
    const chunk = source.slice(start, end)
    if (chunk.trim()) parts.push({ start: end - chunk.trimStart().length, end: start + chunk.trimEnd().length })
    start = end
  }
  return parts
}
