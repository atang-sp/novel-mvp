export const MAX_CHAPTER_LENGTH = 50_000
export const chapterLengthLimit = 'CHAPTER_LENGTH_LIMIT'

export function chapterTextWithinLimit(text: string, remaining: number) {
  if (remaining <= 0) return ''
  if (text.length < remaining) return text
  const last = text.charCodeAt(remaining - 1)
  const splitsSurrogate = last >= 0xd800 && last <= 0xdbff
  return text.slice(0, splitsSurrogate ? remaining - 1 : remaining)
}
