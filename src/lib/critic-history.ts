import { CRITIC_RUBRIC_VERSION, type EvalResult } from './eval-judge'
import { proseParagraphSpans } from './prose-paragraphs'

type ScoredText = { text: string; score: number }
type ParagraphVersions = { current: ScoredText; best: ScoredText }
export type ChapterBest = { content: string; score: number; prompt?: string }
export type CriticHistory = {
  rubricVersion: typeof CRITIC_RUBRIC_VERSION
  chapter?: ChapterBest
  paragraphSource?: string
  paragraphs: Record<number, ParagraphVersions>
}

export function newCriticHistory(): CriticHistory {
  return { rubricVersion: CRITIC_RUBRIC_VERSION, paragraphs: {} }
}

export function parseCriticHistory(cached: string | null): CriticHistory | null {
  if (!cached) return null
  const value = JSON.parse(cached) as CriticHistory | null
  if (value?.rubricVersion !== CRITIC_RUBRIC_VERSION || !value.paragraphs || typeof value.paragraphs !== 'object') return null
  const validScore = (score: number) => Number.isInteger(score) && score >= 0 && score <= 100
  const validText = (row: ScoredText) => typeof row?.text === 'string' && validScore(row.score)
  const validChapter = typeof value.chapter?.content === 'string' && validScore(value.chapter.score)
  return {
    rubricVersion: CRITIC_RUBRIC_VERSION,
    chapter: validChapter ? value.chapter : undefined,
    paragraphSource: typeof value.paragraphSource === 'string' ? value.paragraphSource : undefined,
    paragraphs: Object.fromEntries(Object.entries(value.paragraphs).filter(([number, entry]) =>
      /^[1-9]\d*$/.test(number) && validText(entry?.current) && validText(entry?.best))),
  }
}

function paragraphs(content: string) {
  return proseParagraphSpans(content).map(({ start, end }) => content.slice(start, end).trim())
}

function uniqueParagraphNumbers(texts: string[]) {
  const numbers = new Map<string, number>()
  texts.forEach((text, index) => numbers.set(text, numbers.has(text) ? 0 : index + 1))
  return numbers
}

export function paragraphVersionsFor(history: CriticHistory, content: string): CriticHistory['paragraphs'] {
  if (history.paragraphSource === content) return history.paragraphs
  if (!history.paragraphSource) return {}
  const previous = uniqueParagraphNumbers(paragraphs(history.paragraphSource))
  const current = uniqueParagraphNumbers(paragraphs(content))
  const relocated: CriticHistory['paragraphs'] = {}
  for (const [number, entry] of Object.entries(history.paragraphs)) {
    const currentNumber = current.get(entry.current.text)
    if (currentNumber && previous.get(entry.current.text) === Number(number)) relocated[currentNumber] = entry
  }
  return relocated
}

export function recordParagraphVersion(history: CriticHistory, source: string, number: number,
  beforeScore: number, applied?: { content: string; score: number }): CriticHistory {
  const entries = { ...paragraphVersionsFor(history, source) }
  const before = paragraphs(source)[number - 1]
  if (before === undefined) return history
  const previous = entries[number]
  const original = { text: before, score: Math.max(beforeScore, previous?.current.score ?? 0) }
  const current = applied ? { text: paragraphs(applied.content)[number - 1], score: applied.score } : original
  if (current.text === undefined) return history
  let best = previous?.best ?? original
  if (original.score > best.score) best = original
  if (current.score > best.score) best = current
  entries[number] = { current, best }
  // A verified single-paragraph replacement preserves every paragraph number.
  return { ...history, paragraphSource: applied?.content ?? source, paragraphs: entries }
}

export function recordChapterReview(history: CriticHistory, content: string, review: EvalResult, prompt?: string): CriticHistory {
  if (review.reviewStatus !== 'complete' || review.rubricVersion !== CRITIC_RUBRIC_VERSION) return history
  const chapter = !review.scorePending && (!history.chapter || review.final_score > history.chapter.score) ? { content, score: review.final_score, prompt } : history.chapter
  if (!review.paragraphScores?.length) return chapter === history.chapter ? history : { ...history, chapter }
  const entries = { ...paragraphVersionsFor(history, content) }
  const texts = paragraphs(content)
  for (const row of review.paragraphScores) {
    const text = texts[row.paragraph - 1]
    if (text === undefined) continue
    const previous = entries[row.paragraph]
    const current = { text, score: Math.max(row.score, previous?.current.score ?? 0) }
    entries[row.paragraph] = { current, best: previous && previous.best.score >= current.score ? previous.best : current }
  }
  return { ...history, chapter, paragraphSource: content, paragraphs: entries }
}
