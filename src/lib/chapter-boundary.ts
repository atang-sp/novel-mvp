import type { InstructionRange, InstructionSource, InstructionState } from './chapter-instructions'
import { MAX_CHAPTER_LENGTH } from './chapter-limits'
import { proseParagraphSpans } from './prose-paragraphs'

export function sameChapterContinuationTask(sequence: number, locale = 'zh'): string {
  if (locale === 'zh-TW') {
    return `嚴格遵循作者本次續寫要求（包括場景切換、時間推進或劇情轉向），從已有正文末尾自然銜接繼續撰寫；只輸出新增正文，不要輸出任何章節標題或「第X章」字樣，也不要擅自開啟下一章編號（如第${sequence + 1}章）。`
  }
  if (locale === 'en') {
    return `Continue chapter ${sequence} naturally from the end of the supplied prose, strictly following the author's latest continuation directions (including any scene changes, time jumps, or plot turns). Output only the newly written body text. Omit chapter titles and numbers, and do not start chapter ${sequence + 1}.`
  }
  if (locale === 'ja') {
    return `今回の作者の続筆指示（場面転換、時間経過、展開の変更を含む）を厳密に守り、既存の本文の末尾から自然に書き継いでください。新規の本文のみを出力し、章タイトルや章番号（第${sequence + 1}章など）は出力しないでください。`
  }
  return `严格遵循作者本次续写要求（包括场景切换、时间推进或剧情转向），从已有正文末尾自然衔接继续撰写；只输出新增正文，不要输出任何章节标题或“第X章”字样，也不要擅自开启下一章编号（如第${sequence + 1}章）。`
}

export function appendChapterProse(existing: string, addition: string, sequence: number) {
  const firstLine = addition.match(/^[^\r\n]*/)?.[0] ?? ''
  const separator = existing && existing.length + addition.length + 2 <= MAX_CHAPTER_LENGTH &&
    !/(?:\r|\n)$/.test(existing) && nextChapterHeadings(firstLine, sequence).length ? '\n\n' : ''
  return existing + separator + addition
}

function chapterNumber(text: string) {
  const normalized = text.normalize('NFKC')
  if (/^\d+$/.test(normalized)) return Number(normalized)
  const digits = '零一二三四五六七八九'
  if (/^[零〇一二三四五六七八九]+$/.test(normalized)) {
    return Number(Array.from(normalized, character => character === '〇' ? 0 : digits.indexOf(character)).join(''))
  }
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
  let total = 0
  let group = 0
  let digit = 0
  for (const character of normalized) {
    if (character === '万' || character === '萬') {
      total += (group + digit || 1) * 10000
      group = digit = 0
    } else if (units[character]) {
      group += (digit || 1) * units[character]
      digit = 0
    } else {
      digit = character === '两' || character === '兩' ? 2 : character === '〇' ? 0 : digits.indexOf(character)
    }
  }
  return total + group + digit
}

const numberedHeading = /^(?:\*\*)?(?:第[ \t]*([0-9０-９零〇一二两兩三四五六七八九十百千万萬]+)[ \t]*[章話话]|chapter[ \t]+([0-9０-９]+))/i

export function nextChapterHeadings(content: string, sequence: number) {
  const headings: { start: number; end: number }[] = []
  let fence = ''
  for (const line of content.matchAll(/[^\r\n]+(?:\r\n?|\n)?/g)) {
    const text = line[0].trim()
    const marker = /^(`{3,}|~{3,})/.exec(text)?.[0]
    if (marker) {
      if (!fence) fence = marker
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = ''
      continue
    }
    const markdown = /^#{1,6}[ \t]+/.exec(text)?.[0]
    const heading = markdown ? text.slice(markdown.length) : text
    const match = !fence && numberedHeading.exec(heading)
    const remainder = match ? heading.slice(match[0].length) : ''
    const separated = !remainder || /^[\s:：.．、·–—*【《「\-]/.test(remainder)
    if (match && !/^[.．][0-9０-９]/.test(remainder) && (markdown || separated) && chapterNumber(match[1] ?? match[2]) === sequence + 1) {
      headings.push({ start: line.index, end: line.index + line[0].length })
    }
  }
  return headings
}

function intersect(range: InstructionRange, start: number, end: number) {
  const first = Math.max(range.start, start)
  const last = Math.min(range.end, end)
  return first < last ? { start: first - start, end: last - start } : undefined
}

export function partitionChapter(content: string, sequence: number, offset: number, requestIds: string[], state?: InstructionState | null) {
  const heading = nextChapterHeadings(content, sequence).find(item => item.start === offset)
  if (!heading && !proseParagraphSpans(content).some(span => span.start === offset)) return null
  const first = content.slice(0, offset).trimEnd()
  const tail = content.slice(heading?.end ?? offset)
  const next = tail.trimStart()
  if (first.trim().length < 10 || !next.trim()) return null
  const nextStart = content.length - next.length
  const ranges: NonNullable<InstructionState['ranges']> = {}
  for (const [id, range] of Object.entries(state?.ranges ?? {})) {
    const prefix = range ? intersect(range, 0, first.length) : null
    if (prefix !== undefined) ranges[id] = prefix
  }
  const revisions = state?.revisions?.flatMap(revision => {
    const range = typeof revision.range === 'object' && revision.range
      ? intersect(revision.range, 0, first.length) : revision.range
    return range === undefined ? [] : [{ ...revision, range }]
  })
  return {
    first, next, nextStart, removedHeading: Boolean(heading),
    requestIds: requestIds.filter(id => !state?.ranges?.[id] || Object.hasOwn(ranges, id)),
    state: {
      ...(state?.splitFromChapterId && { splitFromChapterId: state.splitFromChapterId }),
      ...(state?.chapterGoalCleared && { chapterGoalCleared: true }),
      ...(state?.planRefreshPending && { planRefreshPending: true }),
      ...(state?.continuationThroughEnd?.some(id => Object.hasOwn(ranges, id)) && {
        continuationThroughEnd: state.continuationThroughEnd.filter(id => Object.hasOwn(ranges, id)),
      }),
      ...(Object.keys(ranges).length && { ranges }), ...(revisions?.length && { revisions }),
    } satisfies InstructionState,
  }
}

export function splitContinuationState(sources: InstructionSource[], start: number, end: number): InstructionState {
  const revisions = sources.flatMap(source => {
    if (source.kind !== 'continuation' && source.kind !== 'revision') return []
    const range = source.range === 'chapter' ? { start: 0, end: end - start }
      : source.range ? intersect(source.range, start, end) : null
    const id = source.key.startsWith('legacy:') ? crypto.randomUUID() : source.key
    return range === undefined ? [] : [{ id, text: source.text, range }]
  })
  return revisions.length ? { revisions } : {}
}
