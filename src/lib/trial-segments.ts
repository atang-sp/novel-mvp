import { fromMarkdown } from 'mdast-util-from-markdown'

// Source offsets preserve whitespace. Only cut inside plain paragraph text,
// keeping inline markup, code fences, lists and block quotes together.
export function trialSegments(source: string): string[] {
  const blocks = fromMarkdown(source).children
  if (!blocks.length) return []
  // Reference definitions can affect rendering anywhere in the chapter.
  if (blocks.some(block => block.type === 'definition')) return [source]
  const parts: string[] = []
  let start = 0
  let paragraph = 0
  let sentence = 0
  let fallback = 0
  function cut(end: number) {
    parts.push(source.slice(start, end))
    start = end
    paragraph = sentence = fallback = 0
  }
  function candidate(offset: number, priority: 'paragraph' | 'sentence' | 'text') {
    if (offset - start > 600) {
      const end = paragraph || sentence || fallback
      if (end > start) cut(end)
    }
    if (offset - start < 400) return
    if (priority === 'paragraph') paragraph = offset
    if (priority === 'sentence') sentence = offset
    fallback = offset
  }
  for (const block of blocks) {
    const begin = block.position!.start.offset!
    if (begin) candidate(begin, 'paragraph')
    if (block.type !== 'paragraph') continue
    for (const node of block.children) {
      if (node.type !== 'text') continue
      let offset = node.position!.start.offset!
      if (source.slice(offset, node.position!.end.offset) !== node.value) continue
      for (const char of node.value) {
        offset += char.length
        candidate(offset, char === '\n' ? 'paragraph' : /[。！？.!?]/.test(char) ? 'sentence' : 'text')
      }
    }
  }
  if (source.length - start > 600 && (paragraph || sentence || fallback)) cut(paragraph || sentence || fallback)
  if (start < source.length) parts.push(source.slice(start))
  return parts
}
