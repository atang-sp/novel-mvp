const CHAPTER_END_LIMIT = 4000
const DEFAULT_TAIL_CHARS = 3500
const DEFAULT_PREFIX_SUMMARY_CHARS = 1500
const SPLIT_TOLERANCE = 300

export function chapterEnding(content: string | undefined): string {
  return content?.trimEnd().slice(-CHAPTER_END_LIMIT).trimStart() || ''
}

export function chapterHandoffPrompt(ending: string): string {
  if (!ending) return ''
  return `\n\n[Previous chapter ending — canonical story text]\n${ending}\n\nIn the current timeline, carry forward the last established locations, possessions, character conditions, and scene state. If a state changes, establish the transition before relying on the new state. A clearly signaled flashback or a later scene with an explained change can use a different state. Do not replay the ending.\n`
}

function closestCandidate(candidates: number[], ideal: number): number | null {
  if (candidates.length === 0) return null
  let best = candidates[0]
  let bestDist = Math.abs(best - ideal)
  for (let i = 1; i < candidates.length; i++) {
    const dist = Math.abs(candidates[i] - ideal)
    if (dist < bestDist) {
      best = candidates[i]
      bestDist = dist
    }
  }
  return best
}

function adjustSurrogateBoundary(text: string, idx: number, minSplit: number, maxSplit: number): number {
  if (idx <= 0 || idx >= text.length) return idx
  const code = text.charCodeAt(idx)
  if (code >= 0xdc00 && code <= 0xdfff) {
    if (idx + 1 <= maxSplit) return idx + 1
    if (idx - 1 >= minSplit) return idx - 1
  }
  return idx
}

function findCleanSplit(text: string, idealSplit: number, minSplit: number, maxSplit: number): number {
  const paragraphBreaks: number[] = []
  for (const match of text.matchAll(/\r?\n[ \t]*\r?\n+/g)) {
    const end = (match.index ?? 0) + match[0].length
    if (end >= minSplit && end <= maxSplit) paragraphBreaks.push(end)
  }
  const bestParagraph = closestCandidate(paragraphBreaks, idealSplit)
  if (bestParagraph !== null) return bestParagraph

  const lineBreaks: number[] = []
  for (const match of text.matchAll(/\r?\n+/g)) {
    const end = (match.index ?? 0) + match[0].length
    if (end >= minSplit && end <= maxSplit) lineBreaks.push(end)
  }
  const bestLine = closestCandidate(lineBreaks, idealSplit)
  if (bestLine !== null) return bestLine

  const sentenceEnds: number[] = []
  for (const match of text.matchAll(/[。！？!?；;][”’」"']*|[.!?][”’"']*(?=\s|$)/g)) {
    let end = (match.index ?? 0) + match[0].length
    while (end < maxSplit && text[end] === ' ') end++
    if (end >= minSplit && end <= maxSplit) sentenceEnds.push(end)
  }
  const bestSentence = closestCandidate(sentenceEnds, idealSplit)
  if (bestSentence !== null) return bestSentence

  return adjustSurrogateBoundary(text, Math.min(maxSplit, Math.max(minSplit, idealSplit)), minSplit, maxSplit)
}

function splitParagraphSentences(paragraph: string): string[] {
  const sentences: string[] = []
  let start = 0
  const len = paragraph.length

  for (let i = 0; i < len; i++) {
    const ch = paragraph[i]
    if (ch === '。' || ch === '！' || ch === '？' || ch === '!' || ch === '?') {
      let end = i + 1
      if (ch === '!' || ch === '?') {
        while (end < len && (paragraph[end] === '!' || paragraph[end] === '?')) end++
      }
      while (end < len && '”’」"\''.includes(paragraph[end])) end++
      const s = paragraph.slice(start, end).trim()
      if (s) sentences.push(s)
      start = end
      i = end - 1
    } else if (ch === '.') {
      let end = i + 1
      while (end < len && '”’"\''.includes(paragraph[end])) end++
      if (end === len || /\s/.test(paragraph[end])) {
        const s = paragraph.slice(start, end).trim()
        if (s) sentences.push(s)
        start = end
        i = end - 1
      }
    }
  }

  if (start < len) {
    const tail = paragraph.slice(start).trim()
    if (tail) sentences.push(tail)
  }
  return sentences
}

const TURNING_POINT_PATTERN = /(?:但是|然而|却|突然|忽然|原来|竟然|决定|答应|发现|终于|卻|終於|發現|原來|しかし|だが|ところが|実は|気づ|\b(?:but|however|suddenly|realized|decided|discovered|instead|until)\b)/i
const DIALOGUE_PATTERN = /[“”「」"]/

function clipToBudget(text: string, budget: number): string {
  if (text.length <= budget) return text
  if (budget <= 1) return ''
  let end = budget - 1
  const code = text.charCodeAt(end)
  if (code >= 0xdc00 && code <= 0xdfff && end > 0) end--
  return `${text.slice(0, end).trimEnd()}…`
}

function summarizePrefix(prefix: string, maxChars: number, focusWords: string[]): string {
  if (maxChars <= 0 || !prefix) return ''
  if (prefix.length <= maxChars) return prefix

  const paragraphs = prefix.split(/\r?\n+/).map(p => p.trim()).filter(Boolean)
  if (paragraphs.length === 0) return ''

  const targetSamples = Math.min(paragraphs.length, Math.max(4, Math.floor(maxChars / 90)))
  const relevance = (text: string) => {
    const normalized = text.toLocaleLowerCase()
    return focusWords.reduce((score, word) => score + (normalized.includes(word) ? word.length : 0), 0)
  }
  const relevant = focusWords.length ? paragraphs.map((text, index) => ({ index, score: relevance(text) }))
    .filter(item => item.score > 0).sort((left, right) => right.score - left.score || right.index - left.index)
    .slice(0, 2).map(item => item.index) : []
  const indexSet = new Set<number>([0, ...relevant])
  if (paragraphs.length > 1) {
    for (let k = 0; k < targetSamples && indexSet.size < targetSamples; k++) {
      indexSet.add(Math.round((k * (paragraphs.length - 1)) / Math.max(1, targetSamples - 1)))
    }
  }
  const sampledIndices = [...indexSet].sort((a, b) => a - b)

  const seenSentences = new Set<string>()
  const outputParagraphs: string[] = []
  let totalChars = 0

  for (let slot = 0; slot < sampledIndices.length; slot++) {
    const remainingSlots = sampledIndices.length - 1 - slot
    const reservedForLater = remainingSlots * 40
    const remainingGlobal = maxChars - totalChars - (outputParagraphs.length > 0 ? 1 : 0)
    const available = remainingGlobal - reservedForLater
    if (available < 12) continue

    const baseSlot = Math.floor(maxChars / sampledIndices.length)
    const slotCap = slot === 0
      ? Math.min(available, Math.max(180, Math.floor(maxChars * 0.35)))
      : Math.min(available, Math.max(80, baseSlot + 30))

    const pIdx = sampledIndices[slot]
    const sentences = splitParagraphSentences(paragraphs[pIdx])
    if (sentences.length === 0) continue

    const focusedSentence = relevant.includes(pIdx)
      ? sentences.reduce((best, sentence) => relevance(sentence) > relevance(best) ? sentence : best, '')
      : ''
    const candidates: string[] = focusedSentence ? [focusedSentence] : [sentences[0]]
    if (!focusedSentence) {
      if (pIdx === 0 && sentences[1]) candidates.push(sentences[1])
      const keySecond = sentences.slice(1).find(s => DIALOGUE_PATTERN.test(s) || TURNING_POINT_PATTERN.test(s))
      if (keySecond && !candidates.includes(keySecond)) candidates.push(keySecond)
    }

    let paragraphOut = ''
    for (const sentence of candidates) {
      if (seenSentences.has(sentence)) continue
      const candidateJoined = paragraphOut ? `${paragraphOut} ${sentence}` : sentence
      if (candidateJoined.length <= slotCap) {
        seenSentences.add(sentence)
        paragraphOut = candidateJoined
      } else if (!paragraphOut) {
        const clipped = clipToBudget(sentence, slotCap)
        if (clipped) {
          seenSentences.add(sentence)
          paragraphOut = clipped
        }
        break
      }
    }

    if (paragraphOut) {
      outputParagraphs.push(paragraphOut)
      totalChars += paragraphOut.length + (outputParagraphs.length > 1 ? 1 : 0)
    }
  }

  return outputParagraphs.join('\n').slice(0, maxChars)
}

const CONTEXT_LABELS: Record<string, { summary: string; tail: string }> = {
  zh: { summary: '[前段脉络摘要]', tail: '[末段原文]' },
  'zh-TW': { summary: '[前段脈絡摘要]', tail: '[末段原文]' },
  en: { summary: '[Earlier Context Summary]', tail: '[Recent Prose Verbatim]' },
  ja: { summary: '[前半の展開要約]', tail: '[直近の原文]' },
}

export function chapterContextWindow(
  content: string | undefined,
  options?: { tailChars?: number; prefixSummaryChars?: number; locale?: string; focusText?: string },
): string {
  if (!content?.trim()) return ''
  const trimmed = content.trim()
  if (trimmed.length <= CHAPTER_END_LIMIT) return trimmed

  const tailChars = Math.max(100, options?.tailChars ?? DEFAULT_TAIL_CHARS)
  const prefixSummaryChars = Math.max(0, options?.prefixSummaryChars ?? DEFAULT_PREFIX_SUMMARY_CHARS)
  const locale = options?.locale && Object.hasOwn(CONTEXT_LABELS, options.locale) ? options.locale : 'zh'

  const boundedDefaults = tailChars >= 3000 && tailChars <= 4000
  const minTail = boundedDefaults ? Math.max(3000, tailChars - SPLIT_TOLERANCE) : Math.max(1, tailChars - SPLIT_TOLERANCE)
  const maxTail = boundedDefaults ? Math.min(4000, tailChars + SPLIT_TOLERANCE) : tailChars + SPLIT_TOLERANCE

  const minSplit = Math.max(1, trimmed.length - maxTail)
  const maxSplit = Math.min(trimmed.length - 1, trimmed.length - minTail)
  const idealSplit = Math.max(minSplit, Math.min(maxSplit, trimmed.length - tailChars))
  const splitIdx = minSplit <= maxSplit
    ? findCleanSplit(trimmed, idealSplit, minSplit, maxSplit)
    : Math.max(1, trimmed.length - tailChars)

  const prefix = trimmed.slice(0, splitIdx).trim()
  const tail = trimmed.slice(splitIdx).trim()
  const focusWords = options?.focusText?.trim()
    ? [...new Set(Array.from(new Intl.Segmenter(locale, { granularity: 'word' }).segment(options.focusText.slice(0, 8000)),
      part => part.isWordLike ? part.segment.toLocaleLowerCase() : '').filter(word => word.length >= 2))]
      .sort((left, right) => right.length - left.length).slice(0, 24)
    : []
  const prefixSummary = summarizePrefix(prefix, prefixSummaryChars, focusWords)
  if (!prefixSummary) return tail

  const labels = CONTEXT_LABELS[locale] || CONTEXT_LABELS.zh
  return `${labels.summary}\n${prefixSummary}\n\n${labels.tail}\n${tail}`
}
