export type SourceSpan = { start: number; end: number }

function compactWithOffsets(value: string) {
  let text = ''
  const starts: number[] = []
  const ends: number[] = []
  for (let index = 0; index < value.length; index++) {
    const character = value[index]
    if (/\s/.test(character)) {
      if (text.endsWith(' ')) ends[ends.length - 1] = index + 1
      else { text += ' '; starts.push(index); ends.push(index + 1) }
    } else {
      text += character
      starts.push(index)
      ends.push(index + 1)
    }
  }
  return { text, starts, ends }
}

// Only replace a selection when it maps to exactly one span in the raw chapter.
// Markdown rendering may change spacing; punctuation and formatting are never guessed.
export function findUniqueSelectedSpan(source: string, selected: string): SourceSpan | null {
  const target = compactWithOffsets(selected.trim()).text.trim()
  if (target.length < 2 || target.length > 2000) return null
  const compact = compactWithOffsets(source)
  const first = compact.text.indexOf(target)
  if (first < 0 || compact.text.indexOf(target, first + 1) >= 0) return null
  return { start: compact.starts[first], end: compact.ends[first + target.length - 1] }
}

export function replaceSourceSpan(source: string, span: SourceSpan, replacement: string) {
  if (span.start < 0 || span.end > source.length || span.start >= span.end) throw new Error('Invalid selection span')
  return source.slice(0, span.start) + replacement + source.slice(span.end)
}
